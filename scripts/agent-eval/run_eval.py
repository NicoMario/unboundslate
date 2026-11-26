#!/usr/bin/env python3
"""Agent evaluation harness for the UnboundSlate MCP server.

Runs the headless server over stdio on a *copy* of a vault, executes scripted
agent tasks (sequences of tool calls, with values taken from earlier
responses), checks assertions and records per task: success, number of calls
and response size (bytes of the text content; tokens ~ bytes / 4).

    python3 scripts/agent-eval/run_eval.py --bin <unboundslate-mcp> \
        --vault scripts/agent-eval/fixture-vault --tasks scripts/agent-eval/tasks.json \
        --plan after --out /tmp/after.json
    python3 scripts/agent-eval/run_eval.py --compare /tmp/before.json /tmp/after.json

Only the standard library is used. Nothing leaves the machine: the server
runs locally, the vault is copied into a temporary folder first, and the
original vault is never written.
"""

import argparse
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
import unicodedata


def nfc(s):
    return unicodedata.normalize("NFC", s)


class Server:
    def __init__(self, binary, vault, config_dir, extra=()):
        env = dict(os.environ, UNBOUNDSLATE_CONFIG_DIR=config_dir, UNBOUNDSLATE_LOG="warn")
        self.p = subprocess.Popen(
            [binary, "--vault", vault, "--no-watch", *extra],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=open(os.path.join(config_dir, "server.log"), "a"),
            text=True, bufsize=1, env=env,
        )
        self.i = 0
        t = time.time()
        r = self.rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "agent-eval", "version": "1"}})
        self.init_s = time.time() - t
        self.instructions = r.get("result", {}).get("instructions", "")
        self.notify("notifications/initialized")
        lst = self.rpc("tools/list", {})
        self.tools_bytes = len(json.dumps(lst, ensure_ascii=False).encode())
        self.tool_names = [t["name"] for t in lst.get("result", {}).get("tools", [])]

    def notify(self, method):
        self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "method": method}) + "\n")
        self.p.stdin.flush()

    def rpc(self, method, params):
        self.i += 1
        self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.i, "method": method, "params": params}, ensure_ascii=False) + "\n")
        self.p.stdin.flush()
        line = self.p.stdout.readline()
        if not line:
            raise RuntimeError("server closed stdout (see server.log)")
        return json.loads(line)

    def call(self, name, args):
        t = time.time()
        r = self.rpc("tools/call", {"name": name, "arguments": args})
        ms = (time.time() - t) * 1000
        if "error" in r:
            text = r["error"].get("message", "")
            return {"error": True, "text": text, "data": None, "bytes": len(text.encode()), "ms": ms}
        res = r.get("result", {})
        text = "".join(c.get("text", "") for c in res.get("content", []))
        data = res.get("structuredContent")
        if data is None:
            try:
                data = json.loads(text)
            except Exception:
                data = None
        return {"error": bool(res.get("isError")), "text": text, "data": data, "bytes": len(text.encode()), "ms": ms}

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=30)
        except Exception:
            self.p.kill()


TEMPLATE = re.compile(r"\$\{([^}]+)\}")


def lookup(data, path):
    cur = data
    for part in path.split("."):
        if part == "":
            continue
        if isinstance(cur, list):
            if part == "length":
                return len(cur)
            cur = cur[int(part)]
        elif isinstance(cur, dict):
            cur = cur[part]
        else:
            raise KeyError(path)
    return cur


def render(value, results, ctx):
    if isinstance(value, str):
        whole = TEMPLATE.fullmatch(value)

        def one(expr):
            if expr in ctx:
                return ctx[expr]
            step, _, path = expr.partition(".")
            data = results[int(step) - 1]["data"]
            return lookup(data, path)

        if whole:
            return one(whole.group(1))
        return TEMPLATE.sub(lambda m: str(one(m.group(1))), value)
    if isinstance(value, list):
        return [render(v, results, ctx) for v in value]
    if isinstance(value, dict):
        return {k: render(v, results, ctx) for k, v in value.items()}
    return value


def check(expect, results, vault_copy, vault_src):
    """Returns a list of failed checks (empty = success)."""
    failed = []
    text = nfc("\n".join(r["text"] for r in results)).lower()
    for s in expect.get("contains", []):
        if nfc(s).lower() not in text:
            failed.append(f"missing: {s}")
    any_of = expect.get("contains_any", [])
    if any_of and not any(nfc(s).lower() in text for s in any_of):
        failed.append(f"none of: {any_of}")
    for s in expect.get("not_contains", []):
        if nfc(s).lower() in text:
            failed.append(f"unexpected: {s}")
    if expect.get("last_ok") and (not results or results[-1]["error"]):
        failed.append("last call failed: " + (results[-1]["text"][:200] if results else "no calls"))
    for i in expect.get("ok_steps", []):
        if i > len(results) or results[i - 1]["error"]:
            failed.append(f"step {i} failed")
    for i in expect.get("error_steps", []):
        if i > len(results) or not results[i - 1]["error"]:
            failed.append(f"step {i} should have failed")
    for rel in expect.get("files_exist", []):
        if not os.path.exists(os.path.join(vault_copy, rel)):
            failed.append(f"file missing: {rel}")
    for rel in expect.get("files_absent", []):
        if os.path.exists(os.path.join(vault_copy, rel)):
            failed.append(f"file should not exist: {rel}")
    for rel in expect.get("unchanged", []):
        a, b = os.path.join(vault_copy, rel), os.path.join(vault_src, rel)
        if not os.path.exists(a) or open(a, "rb").read() != open(b, "rb").read():
            failed.append(f"file changed: {rel}")
    for j in expect.get("json", []):
        try:
            v = lookup(results[j["step"] - 1]["data"], j["path"])
        except Exception:
            failed.append(f"json {j['step']}:{j['path']} absent")
            continue
        if "equals" in j and v != j["equals"]:
            failed.append(f"json {j['step']}:{j['path']} = {v!r}, want {j['equals']!r}")
        if "min" in j and not (isinstance(v, (int, float)) and v >= j["min"]):
            failed.append(f"json {j['step']}:{j['path']} = {v!r} < {j['min']}")
        if "max" in j and not (isinstance(v, (int, float)) and v <= j["max"]):
            failed.append(f"json {j['step']}:{j['path']} = {v!r} > {j['max']}")
        if "contains" in j and nfc(j["contains"]).lower() not in nfc(json.dumps(v, ensure_ascii=False)).lower():
            failed.append(f"json {j['step']}:{j['path']} lacks {j['contains']}")
    for t in expect.get("top", []):
        try:
            items = lookup(results[t["step"] - 1]["data"], t["list"])[: t.get("k", 3)]
        except Exception:
            items = []
        if not any(nfc(str(x.get(t["key"], ""))) == nfc(t["value"]) for x in items):
            failed.append(f"not in top {t.get('k', 3)}: {t['value']}")
    for t in expect.get("top_any", []):
        try:
            items = lookup(results[t["step"] - 1]["data"], t["list"])[: t.get("k", 3)]
        except Exception:
            items = []
        if not any(nfc(str(x.get(t["key"], ""))) in {nfc(v) for v in t["values"]} for x in items):
            failed.append(f"none of {t['values']} in top {t.get('k', 3)}")
    for t in expect.get("not_top", []):
        try:
            items = lookup(results[t["step"] - 1]["data"], t["list"])[: t.get("k", 3)]
        except Exception:
            items = []
        bad = [x.get(t["key"]) for x in items if nfc(str(x.get(t["key"], ""))).startswith(nfc(t["prefix"]))]
        if bad:
            failed.append(f"top {t.get('k', 3)} has {bad}")
    return failed


def copy_regular(src, dst):
    # Pipes, sockets and devices in a vault are skipped (the server skips them too).
    import stat
    if stat.S_ISREG(os.lstat(src).st_mode):
        shutil.copy2(src, dst)


def copy_vault(src, nfd_names, age_days, work_dir=None):
    tmp = tempfile.mkdtemp(prefix="agent-eval-", dir=work_dir)
    dst = os.path.join(tmp, "vault")
    shutil.copytree(src, dst, symlinks=True, ignore=shutil.ignore_patterns(".unboundslate"), copy_function=copy_regular)
    # macOS keeps many names decomposed (NFD); git checkouts compose them, so
    # the fixture restores the decomposed form here.
    for dirpath, dirnames, filenames in os.walk(dst, topdown=False):
        for name in filenames + dirnames:
            if nfc(name) in nfd_names:
                os.rename(os.path.join(dirpath, name), os.path.join(dirpath, unicodedata.normalize("NFD", name)))
    if age_days:
        old = time.time() - age_days * 86400
        for dirpath, _, filenames in os.walk(dst):
            for f in filenames:
                os.utime(os.path.join(dirpath, f), (old, old))
    return tmp, dst


def touch(vault, rels):
    now = time.time()
    for rel in rels:
        for dirpath, _, filenames in os.walk(vault):
            for f in filenames:
                p = os.path.join(dirpath, f)
                if nfc(os.path.relpath(p, vault)) == nfc(rel):
                    os.utime(p, (now, now))


def run(args):
    spec = json.load(open(args.tasks, encoding="utf-8"))
    setup = spec.get("setup", {})
    tmp, vault = copy_vault(args.vault, set(setup.get("nfd_names", [])), setup.get("age_days", 0), args.work_dir)
    touch(vault, setup.get("touch", []))
    cfg = os.path.join(tmp, "config")
    os.makedirs(cfg)
    server = Server(args.bin, vault, cfg)
    ctx = {"vault": vault}
    out = {"plan": args.plan, "bin": args.bin, "init_s": round(server.init_s, 2), "tools_list_bytes": server.tools_bytes, "tools": len(server.tool_names), "tasks": []}
    only = set(args.only.split(",")) if args.only else None
    for task in spec["tasks"]:
        if only and task["id"] not in only:
            continue
        steps = task.get(args.plan, task.get("steps"))
        if steps is None:
            continue
        results = []
        for step in steps:
            try:
                call_args = render(step.get("args", {}), results, ctx)
            except Exception as e:
                results.append({"error": True, "text": f"(could not build arguments: {e})", "data": None, "bytes": 0, "ms": 0, "tool": step["tool"], "skipped": True})
                continue
            r = server.call(step["tool"], call_args)
            r["tool"] = step["tool"]
            results.append(r)
        expect = task.get(f"expect_{args.plan}", task.get("expect", {}))
        failed = check(expect, results, vault, args.vault)
        calls = sum(1 for r in results if not r.get("skipped"))
        total = sum(r["bytes"] for r in results)
        rec = {
            "id": task["id"], "title": task["title"], "success": not failed, "failed": failed, "calls": calls,
            "bytes": total, "tokens": round(total / 4), "ms": round(sum(r["ms"] for r in results)),
            "steps": [{"tool": r["tool"], "error": r["error"], "bytes": r["bytes"], "ms": round(r["ms"]), **({"text": r["text"][:300]} if r["error"] else {})} for r in results],
        }
        out["tasks"].append(rec)
        mark = "PASS" if rec["success"] else "FAIL"
        print(f"{mark} {task['id']:>3} {rec['calls']} calls {rec['tokens']:>6} tok  {task['title'][:70]}" + ("" if rec["success"] else f"  <- {'; '.join(failed)[:160]}"), flush=True)
    server.close()
    t = out["tasks"]
    out["summary"] = summarize(t)
    s = out["summary"]
    print(f"\n{args.plan}: {s['passed']}/{s['tasks']} tasks ({s['success_rate']}%), median {s['median_calls']} calls, median {s['median_tokens']} tokens per task, total {s['total_tokens']} tokens")
    if args.out:
        json.dump(out, open(args.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    if not args.keep:
        shutil.rmtree(tmp, ignore_errors=True)
    else:
        print("vault copy kept at", vault)
    return 0 if s["passed"] == s["tasks"] or args.no_fail else 1


def summarize(tasks):
    if not tasks:
        return {"tasks": 0, "passed": 0, "success_rate": 0, "median_calls": 0, "median_tokens": 0, "total_tokens": 0}
    passed = sum(1 for x in tasks if x["success"])
    return {
        "tasks": len(tasks), "passed": passed, "success_rate": round(100 * passed / len(tasks), 1),
        "median_calls": statistics.median(x["calls"] for x in tasks),
        "mean_calls": round(statistics.mean(x["calls"] for x in tasks), 2),
        "median_tokens": statistics.median(x["tokens"] for x in tasks),
        "total_tokens": sum(x["tokens"] for x in tasks),
    }


def compare(before_path, after_path, md_out):
    b = json.load(open(before_path, encoding="utf-8"))
    a = json.load(open(after_path, encoding="utf-8"))
    bt = {t["id"]: t for t in b["tasks"]}
    rows = ["| # | Task | Before: ok / calls / tokens | After: ok / calls / tokens |", "|---|---|---|---|"]
    for t in a["tasks"]:
        o = bt.get(t["id"])
        fmt = lambda x: f"{'✓' if x['success'] else '✗'} / {x['calls']} / {x['tokens']}" if x else "–"
        rows.append(f"| {t['id']} | {t['title']} | {fmt(o)} | {fmt(t)} |")
    sb, sa = b["summary"], a["summary"]
    ratio = (sa["median_tokens"] / sb["median_tokens"]) if sb["median_tokens"] else 0
    lines = rows + [
        "",
        f"| | Before | After |",
        f"|---|---|---|",
        f"| Tasks passed | {sb['passed']}/{sb['tasks']} ({sb['success_rate']} %) | {sa['passed']}/{sa['tasks']} ({sa['success_rate']} %) |",
        f"| Median calls per task | {sb['median_calls']} | {sa['median_calls']} |",
        f"| Mean calls per task | {sb.get('mean_calls')} | {sa.get('mean_calls')} |",
        f"| Median response tokens per task | {sb['median_tokens']} | {sa['median_tokens']} ({ratio:.2f}×) |",
        f"| Total response tokens | {sb['total_tokens']} | {sa['total_tokens']} |",
        f"| tools/list size (bytes) | {b.get('tools_list_bytes')} | {a.get('tools_list_bytes')} |",
    ]
    text = "\n".join(lines)
    print(text)
    if md_out:
        open(md_out, "w", encoding="utf-8").write(text + "\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bin", help="unboundslate-mcp binary")
    ap.add_argument("--vault", help="vault folder (copied, never written)")
    ap.add_argument("--tasks", help="tasks JSON")
    ap.add_argument("--plan", default="after", help="which step list of each task to run (before / after)")
    ap.add_argument("--out", help="write results JSON here")
    ap.add_argument("--only", help="comma-separated task ids")
    ap.add_argument("--keep", action="store_true", help="keep the vault copy")
    ap.add_argument("--work-dir", help="where the vault copy goes (default: the system temp folder)")
    ap.add_argument("--no-fail", action="store_true", help="exit 0 even when tasks fail")
    ap.add_argument("--compare", nargs=2, metavar=("BEFORE", "AFTER"))
    ap.add_argument("--md", help="with --compare: write the Markdown table here")
    args = ap.parse_args()
    if args.compare:
        compare(*args.compare, args.md)
        return 0
    if not (args.bin and args.vault and args.tasks):
        ap.error("--bin, --vault and --tasks are required")
    return run(args)


if __name__ == "__main__":
    sys.exit(main())
