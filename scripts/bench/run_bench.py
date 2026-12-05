#!/usr/bin/env python3
"""Benchmark the headless server against one vault and print a JSON report.

    python3 scripts/bench/run_bench.py --bin <unboundslate-mcp> --vault <dir> [--cold] [--port 4471]

Phases (all over the REST API of `unboundslate-mcp --http`, like the app and agents use it):

1. start (cold: the index is deleted first) — time until the API answers and
   until the initial scan is done; API latency *while* the scan runs;
2. note switch (`/api/nodes/<id>`, the note view without the semantic "related"
   list), full-text / semantic / hybrid search, a natural-language question,
   a 120 KB query, work plan, database, paging through all nodes, a watcher
   round trip (edit a file → found by search), RSS;
3. restart (warm start) — time until the scan is done and RSS when idle;
4. `unboundslate-mcp check` — work plan / knowledge graph / database counts.

Expected counts come from `<vault>/.bench-manifest.json` (written by gen_vault.py).
Only numbers are printed, never note content, so the script can also run on
copies of real vaults. Nothing is sent anywhere but 127.0.0.1.
"""
import argparse
import json
import os
import random
import signal
import sqlite3
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ap = argparse.ArgumentParser()
ap.add_argument("--bin", required=True)
ap.add_argument("--vault", required=True)
ap.add_argument("--port", type=int, default=4593)
ap.add_argument("--cold", action="store_true", help="delete the index before the first start")
ap.add_argument("--label", default="")
ap.add_argument("--config-dir", default=None, help="UNBOUNDSLATE_CONFIG_DIR for the server (default: a temp dir)")
ap.add_argument("--no-check", action="store_true")
ap.add_argument("--timeout", type=float, default=7200, help="seconds to wait for the initial scan")
a = ap.parse_args()

BASE = f"http://127.0.0.1:{a.port}"
R = random.Random(7)
QUERIES = ["Kunde", "Workshop", "Datenschutz", "Automatisierung", "Rechnung", "KI Agent", "Prozess Analyse", "Sicherheit",
           "Angebot", "Vertrag", "Übergabe", "Pilot Messung", "Nutzen", "Schnittstelle", "Rollen", "Entscheidung",
           "Wissen", "Projekt Roadmap", "Betrieb", "Datenqualität"]
QUESTION = "Wie haben wir beim Kunden die Datenqualität im Workshop zur Automatisierung verbessert?"
manifest_path = os.path.join(a.vault, ".bench-manifest.json")
manifest = json.load(open(manifest_path)) if os.path.exists(manifest_path) else {}
env = dict(os.environ)
env["UNBOUNDSLATE_LOG"] = "warn"
env["UNBOUNDSLATE_CONFIG_DIR"] = a.config_dir or os.path.join(os.path.dirname(os.path.abspath(a.vault)), ".bench-config")
os.makedirs(env["UNBOUNDSLATE_CONFIG_DIR"], exist_ok=True)


def current_index_path():
    info = subprocess.check_output([a.bin, "storage", "--vault", a.vault], env=env)
    return json.loads(info)["index"]


def req(path, data=None, timeout=120):
    t = time.perf_counter()
    r = urllib.request.Request(BASE + path, data=None if data is None else json.dumps(data).encode(),
                               headers={"Content-Type": "application/json"} if data is not None else {})
    with urllib.request.urlopen(r, timeout=timeout) as resp:
        body = resp.read()
    return (time.perf_counter() - t) * 1000, body


def stats(xs):
    if not xs:
        return None
    xs = sorted(xs)
    return {"n": len(xs), "p50": round(xs[len(xs) // 2], 1), "p95": round(xs[min(len(xs) - 1, int(len(xs) * 0.95))], 1),
            "max": round(xs[-1], 1)}


def rss_mb(pid):
    out = subprocess.run(["ps", "-o", "rss=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    return round(int(out) / 1024, 1) if out else None


def footprint_mb(pid):
    try:
        out = subprocess.run(["footprint", "-p", str(pid)], capture_output=True, text=True, timeout=30).stdout
    except Exception:
        return None
    for line in out.splitlines():
        if "phys_footprint:" in line:
            v = line.split("phys_footprint:")[1].strip().split()
            num, unit = float(v[0]), (v[1] if len(v) > 1 else "B")
            return round(num * {"KB": 1 / 1024, "MB": 1, "GB": 1024}.get(unit, 1 / 1024 / 1024), 1)
    return None


def start():
    try:
        req("/api/health", timeout=1)
        raise SystemExit(f"port {a.port} is already in use: pass another --port")
    except (urllib.error.URLError, ConnectionError, TimeoutError):
        pass
    t0 = time.perf_counter()
    p = subprocess.Popen([a.bin, "--vault", a.vault, "--http", "--port", str(a.port), "--no-auth"],
                         env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    while True:
        try:
            _, b = req("/api/health", timeout=2)
            return p, (time.perf_counter() - t0) * 1000, t0, json.loads(b)
        except Exception:
            if p.poll() is not None:
                raise SystemExit("server exited: " + p.stderr.read().decode(errors="replace")[-2000:])
            if time.perf_counter() - t0 > a.timeout:
                raise SystemExit("server did not start")
            time.sleep(0.02)


def wait_indexed(t0, probe=True):
    """Poll until the scan is done; meanwhile measure API latency (search + overview)."""
    during = []
    progress = []
    while True:
        ms, b = req("/api/health")
        h = json.loads(b)
        ix = h.get("indexing")
        if ix is None or not ix.get("running"):
            return (time.perf_counter() - t0) * 1000, during, progress, ix
        progress.append((round((time.perf_counter() - t0), 1), ix.get("done"), ix.get("total")))
        if probe:
            q = R.choice(QUERIES)
            ms1, _ = req("/api/search?" + urllib.parse.urlencode({"q": q, "mode": "fulltext", "limit": 20}))
            ms2, _ = req("/api/overview")
            during += [ms1, ms2]
        if time.perf_counter() - t0 > a.timeout:
            raise SystemExit("scan did not finish")
        time.sleep(0.2)


def stop(p):
    p.send_signal(signal.SIGTERM)
    try:
        p.wait(timeout=20)
    except subprocess.TimeoutExpired:
        p.kill()
        p.wait()


out = {"label": a.label, "vault_files": manifest.get("files")}
index_path = current_index_path()
if a.cold:
    for suffix in ["", "-wal", "-shm"]:
        if os.path.exists(index_path + suffix):
            os.remove(index_path + suffix)

index_path = current_index_path()

# 1. (cold) start
p, ready_ms, t0, health = start()
indexed_ms, during, progress, ix = wait_indexed(t0)
out["start"] = {"api_ready_ms": round(ready_ms), "scan_done_ms": round(indexed_ms), "api_during_scan": stats(during),
                "scan": ix}
out["rss_after_scan_mb"] = rss_mb(p.pid)

db = sqlite3.connect(f"file:{index_path}?mode=ro", uri=True)
ids = [r[0] for r in db.execute("SELECT id FROM nodes WHERE kind='markdown' ORDER BY random() LIMIT 200")]
total_nodes = db.execute("SELECT COUNT(*) FROM nodes").fetchone()[0]
db.close()

# 2. latencies
lat, sizes = [], []
for i in ids:
    ms, b = req("/api/nodes/" + urllib.parse.quote(i))
    lat.append(ms)
    sizes.append(len(b))
out["note_switch"] = stats(lat)
out["note_switch_bytes_p50"] = sorted(sizes)[len(sizes) // 2] if sizes else None
for mode in ["fulltext", "semantic", "hybrid"]:
    lat = []
    for _ in range(3):
        for q in QUERIES:
            ms, _ = req("/api/search?" + urllib.parse.urlencode({"q": q, "mode": mode, "limit": 20}))
            lat.append(ms)
    out["search_" + mode] = stats(lat)
ms, b = req("/api/search?" + urllib.parse.urlencode({"q": QUESTION, "mode": "fulltext", "limit": 20}))
out["question_fulltext"] = {"ms": round(ms, 1), "hits": json.loads(b).get("count")}
huge = " ".join(R.choice(QUERIES + ["lorem", "ipsum", "dolor"]) for _ in range(12000))[:120_000]
t = time.perf_counter()
try:
    ms, b = req("/api/tools/search_nodes", {"query": huge, "mode": "hybrid", "limit": 10}, timeout=60)
    out["query_120kb"] = {"ms": round(ms, 1), "answer": "results"}
except urllib.error.HTTPError as e:
    # A clear refusal ("query too long") is an answer too; hanging is not.
    out["query_120kb"] = {"ms": round((time.perf_counter() - t) * 1000, 1), "answer": f"HTTP {e.code}"}
except Exception as e:
    out["query_120kb"] = {"ms": None, "answer": "error: " + str(e)[:200]}

lat = []
for _ in range(5):
    ms, b = req("/api/tools/get_work_plan", {"include_done": True})
    lat.append(ms)
out["work_plan"] = stats(lat)
out["work_plan_items"] = json.loads(b).get("count")
out["work_plan_expected"] = manifest.get("tasks")
if manifest.get("database"):
    lat = []
    for _ in range(5):
        ms, b = req("/api/tools/query_database", {"database": manifest["database"], "limit": 1000})
        lat.append(ms)
    r = json.loads(b)
    out["query_database"] = stats(lat)
    out["query_database_rows_returned"] = len(r.get("rows", []))
    out["query_database_rows_expected"] = min(1000, manifest.get("rows", 0))
lat = []
for _ in range(5):
    ms, _ = req("/api/overview")
    lat.append(ms)
out["overview"] = stats(lat)
seen, offset, t = 0, 0, time.perf_counter()
while True:
    _, b = req(f"/api/nodes?limit=100000&offset={offset}")
    n = json.loads(b)["count"]
    seen += n
    offset += 100000
    if n < 100000:
        break
out["list_all_nodes"] = {"ms": round((time.perf_counter() - t) * 1000), "nodes": seen, "expected": total_nodes}

# Watcher round trip: append a unique word to a note, wait until search finds it.
md = None
for root, dirs, files in os.walk(a.vault):
    dirs[:] = [d for d in dirs if not d.startswith(".")]
    for f in files:
        if f.endswith(".md"):
            md = os.path.join(root, f)
            break
    if md:
        break
if md:
    word = "zqxbench%d" % R.randint(10 ** 6, 10 ** 7)
    original = open(md, "rb").read()
    t = time.perf_counter()
    with open(md, "ab") as f:
        f.write(("\n" + word + "\n").encode())
    found = None
    while time.perf_counter() - t < 120:
        _, b = req("/api/search?" + urllib.parse.urlencode({"q": word, "mode": "fulltext", "limit": 5}))
        if json.loads(b).get("count"):
            found = round((time.perf_counter() - t) * 1000)
            break
        time.sleep(0.05)
    out["watch_edit_to_searchable_ms"] = found
    with open(md, "wb") as f:
        f.write(original)
    time.sleep(1.0)
out["rss_after_queries_mb"] = rss_mb(p.pid)
out["footprint_after_queries_mb"] = footprint_mb(p.pid)
stop(p)

# 3. warm start
time.sleep(0.5)
p, ready_ms, t0, _ = start()
indexed_ms, during, _, ix = wait_indexed(t0, probe=False)
out["warm_start"] = {"api_ready_ms": round(ready_ms), "scan_done_ms": round(indexed_ms), "scan": ix}
time.sleep(3)
out["rss_idle_mb"] = rss_mb(p.pid)
out["footprint_idle_mb"] = footprint_mb(p.pid)
# The same latencies once more in the state an app is in most of the time: started warm.
lat = []
for i in ids:
    ms, _ = req("/api/nodes/" + urllib.parse.quote(i))
    lat.append(ms)
out["warm_note_switch"] = stats(lat)
for mode in ["fulltext", "semantic", "hybrid"]:
    lat = []
    for _ in range(3):
        for q in QUERIES:
            ms, _ = req("/api/search?" + urllib.parse.urlencode({"q": q, "mode": mode, "limit": 20}))
            lat.append(ms)
    out["warm_search_" + mode] = stats(lat)
out["rss_after_warm_queries_mb"] = rss_mb(p.pid)
out["footprint_after_warm_queries_mb"] = footprint_mb(p.pid)
stop(p)

# 4. correctness counts computed in-process
if not a.no_check:
    r = subprocess.run([a.bin, "check", "--vault", a.vault], env=env, capture_output=True, text=True)
    if r.returncode == 0:
        out["check"] = json.loads(r.stdout)
    else:
        out["check"] = {"error": r.stderr[-500:]}
out["index_mb"] = round(sum(os.path.getsize(index_path + s) for s in ["", "-wal"] if os.path.exists(index_path + s)) / 2 ** 20)
print(json.dumps(out))
