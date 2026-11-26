// --- history ---
// Browser-preview mocks of version history, inline comments and extensions
// (src-tauri/src/app_history.rs). Synthetic data only; writes change memory.
//   ?bignote=1   the open note's history holds two 5,000-line versions (diff timing)
import { locate, makeAnchor } from "../comments/anchor";
import wordCountCode from "../../src-tauri/resources/extensions/word-count/main.js?raw";
import wordCountManifest from "../../src-tauri/resources/extensions/word-count/manifest.json";
import sortCode from "../../src-tauri/resources/extensions/sort-lines/main.js?raw";
import sortManifest from "../../src-tauri/resources/extensions/sort-lines/manifest.json";

type Any = Record<string, any>;
const params = new URLSearchParams(location.search);
const MIN = 60_000;

function bigText(lines: number, seed: number): string {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const words = ["Acme", "Globex", "budget", "approved", "rollout", "SSO", "decision", "review", "the", "and", "for", "Nordlicht", "pilot", "contract", "timeline"];
  const out: string[] = [];
  for (let i = 0; i < lines; i++) {
    if (i % 40 === 0) out.push(`## Section ${i / 40}`);
    else if (i % 7 === 0) out.push("");
    else out.push(`- ${Array.from({ length: 14 }, () => words[Math.floor(rnd() * words.length)]).join(" ")} (${i})`);
  }
  return out.join("\n");
}

/** Plausible older states of a note: a few words and lines different. */
function older(raw: string, step: number): string {
  const lines = raw.split("\n");
  const body = lines.findIndex((l, i) => i > 0 && l === "---") + 1;
  const edits: [RegExp, string][] = [
    [/within 3 seconds/, "within 5 seconds"],
    [/Hard SLA, drives the queue design/, "SLA, check the queue design"],
    [/must run in an EU data center/, "should run in the EU"],
    [/The original file stays untouched\./, "The original file is not changed."],
  ];
  const out = lines.map((l, i) => {
    if (i < body) return l;
    let t = l;
    edits.slice(0, step + 1).forEach(([re, to]) => (t = t.replace(re, to)));
    return t;
  });
  if (step >= 1) {
    const drop = out.findIndex((l, i) => i > body && /CDC instead of polling|webhook/.test(l));
    if (drop > 0) out.splice(drop, 1);
  }
  if (step >= 2) out.splice(body + 2, 0, "Draft: first pass over the client RFP.", "");
  return out.join("\n");
}

const state: Any = { versions: {} as Record<string, Any[]>, texts: {} as Record<string, string>, comments: {} as Record<string, Any>, ext: null as Any[] | null };

function versionsFor(fx: Any, path: string): Any[] {
  if (state.versions[path]) return state.versions[path];
  const n = (fx.nodes as Any[]).find((x) => x.path === path);
  const now = Date.now();
  const list: Any[] = [];
  const add = (id: string, at: number, author: Any, reason: string, text: string, extra: Any = {}) => {
    state.texts[`${path}|${id}`] = text;
    list.push({ id, at: new Date(at).toISOString(), at_ms: at, source: extra.source ?? "local", author, reason, size: new Blob([text]).size, hash: id, path, current: false, ...extra });
  };
  if (n?.kind === "canvas") {
    const cur = JSON.stringify(fx.boards?.[n.id]?.canvas ?? fx.canvases?.[n.id] ?? { nodes: [], edges: [] }, null, 2);
    const c = JSON.parse(cur);
    const v1 = structuredClone(c);
    if (v1.nodes?.[0]) v1.nodes[0].x -= 120;
    if (v1.nodes?.[1]?.text) v1.nodes[1].text = String(v1.nodes[1].text).replace(/\w+$/, "draft");
    const v2 = structuredClone(v1);
    v2.nodes = v2.nodes?.slice(0, Math.max(1, v2.nodes.length - 2));
    const keep = new Set((v2.nodes ?? []).map((x: Any) => x.id));
    v2.edges = (v2.edges ?? []).filter((e: Any) => keep.has(e.fromNode) && keep.has(e.toNode));
    add("s-b3", now - 4 * MIN, { kind: "you" }, "save", cur, { current: true });
    add("s-b2", now - 38 * MIN, { kind: "agent", name: "claude-code" }, "agent", JSON.stringify(v1, null, 2));
    add("s-b1", now - 26 * 60 * MIN, { kind: "you" }, "close", JSON.stringify(v2, null, 2));
    add("git-4f2a9c1", now - 2 * 24 * 60 * MIN, { kind: "git", name: "Alex Morgan" }, "commit", JSON.stringify(v2, null, 2), { source: "git", message: "UnboundSlate: 3 files from MacBook-Pro" });
  } else {
    const raw = String(fx.docs[n?.id]?.raw ?? "");
    if (params.get("bignote")) {
      const a = bigText(5000, 3);
      const lines = a.split("\n");
      for (let i = 13; i < lines.length; i += 125) lines[i] = lines[i].replace("budget", "revised budget");
      add("s-big2", now - 3 * MIN, { kind: "you" }, "save", lines.join("\n"));
      add("s-big1", now - 40 * MIN, { kind: "agent", name: "claude-code" }, "agent", a);
    } else {
      add("s-5", now - 2 * MIN, { kind: "you" }, "save", raw, { current: true });
      add("s-4", now - 9 * MIN, { kind: "agent", name: "claude-code" }, "agent", older(raw, 0));
      add("s-3", now - 11 * MIN, { kind: "you" }, "before_agent", older(raw, 1));
      add("s-2", now - 54 * MIN, { kind: "you" }, "save", older(raw, 1));
      add("s-1", now - 23 * 60 * MIN, { kind: "extension", name: "sort-lines" }, "agent", older(raw, 2));
      add("s-0", now - 26 * 60 * MIN, { kind: "external" }, "found", older(raw, 3));
      add("git-9c0e7d2", now - 3 * 24 * 60 * MIN, { kind: "git", name: "Alex Morgan" }, "commit", older(raw, 3), { source: "git", message: "UnboundSlate: 12 files from MacBook-Pro" });
    }
  }
  state.versions[path] = list;
  return list;
}

/** Roughly what the editor shows: the body without markup. */
function plain(raw: string): string {
  const body = raw.replace(/^---\n[\s\S]*?\n---\n/, "");
  return body
    .split("\n")
    .map((l) =>
      l
        .replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|>\s?|\d+[.)]\s+)/, "")
        .replace(/\s\^[\w-]+\s*$/, "")
        .replace(/!\[\[[^\]]*\]\]/g, "")
        .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
        .replace(/\*\*|`|\*/g, ""),
    )
    .join("\n");
}

function seedComments(fx: Any, noteId: string): Any {
  if (state.comments[noteId]) return state.comments[noteId];
  const raw = String(fx.docs[noteId]?.raw ?? "");
  const text = plain(raw);
  const threads: Any[] = [];
  const at = (q: string) => {
    const i = text.indexOf(q);
    return i >= 0 ? makeAnchor(text, i, i + q.length) : null;
  };
  const t = (id: string, anchor: Any | null, comments: Any[], extra: Any = {}) => anchor && threads.push({ id, anchor, status: "open", created_at: comments[0].at, comments, ...extra });
  if (noteId === "acme-rfp-review" || params.get("comments")) {
    t("th-1", at("Hard SLA, drives the queue design"), [
      { id: "c1", author: { kind: "you", name: "Alex Morgan" }, at: "2026-11-25T09:14:00", text: "Is 3 seconds end to end or only to the queue? Dana said the warehouse load runs every minute." },
      { id: "c2", author: { kind: "agent", name: "claude-code" }, at: "2026-11-25T09:31:00", text: "Section 4.2 of the RFP says end to end, measured at the warehouse. I added it to the requirements list for the offer." },
    ]);
    t("th-2", at("All integrations must authenticate via SSO (Azure AD)."), [{ id: "c3", author: { kind: "agent", name: "claude-code" }, at: "2026-11-25T09:33:00", text: "Globex uses the same tenant pattern; the SSO decision note covers SCIM provisioning too." }]);
    t("th-3", { quote: "Budget approved by Dana on Monday", prefix: "### Page 2\n\n", suffix: "\n- Order events", hint: 400 }, [{ id: "c4", author: { kind: "you", name: "Alex Morgan" }, at: "2026-11-24T16:02:00", text: "Which budget line is this?" }], { orphaned: true });
    t("th-4", at("The platform must run in an EU data center."), [{ id: "c5", author: { kind: "you", name: "Alex Morgan" }, at: "2026-11-24T15:40:00", text: "Frankfurt or Dublin?" }], { status: "resolved", resolved_at: "2026-11-24T17:00:00", resolved_by: { kind: "you", name: "Alex Morgan" } });
  }
  state.comments[noteId] = { version: 1, note_id: noteId, path: (fx.nodes as Any[]).find((n) => n.id === noteId)?.path ?? "", threads };
  return state.comments[noteId];
}

function view(fx: Any, noteId: string) {
  const file = seedComments(fx, noteId);
  const text = plain(String(fx.docs[noteId]?.raw ?? ""));
  const located = file.threads.map((thread: Any) => {
    const m = locate(text, thread.anchor);
    return m
      ? { thread, state: m.exact ? "exact" : "fuzzy", start: m.start, end: m.end, line: text.slice(0, m.start).split("\n").length + 11, found: text.slice(m.start, m.end) }
      : { thread, state: "orphaned" };
  });
  return { file: structuredClone(file), located };
}

const ids = () => Math.random().toString(36).slice(2, 10);

function extensions(): Any[] {
  if (state.ext) return state.ext;
  const mk = (manifest: Any, code: string, hash: string) => ({ id: manifest.id, manifest, hash, state: "enabled", problems: [], granted: manifest.capabilities, requested_new: [], bundled: true, frame_url: null, code });
  state.ext = [mk(sortManifest, sortCode, "9f1c2e7a5b3d4c6e"), mk(wordCountManifest, wordCountCode, "3b7d0a9e1f2c4d5a")];
  if (params.get("extnew")) {
    state.ext.push({ id: "pomodoro", manifest: { id: "pomodoro", name: "Focus summary", version: "0.3.0", api: 1, description: "Summarises focus blocks of the open note.", main: "main.js", capabilities: ["note.read", "note.write"], contributes: { commands: [{ id: "sum", title: "Summarise" }] } }, hash: "aa01bb02cc03dd04", state: "changed", problems: [], granted: ["note.read"], requested_new: ["note.write"], bundled: false, frame_url: null });
  }
  return state.ext;
}

export function historyMock(cmd: string, a: Any, fx: Any): unknown {
  switch (cmd) {
    case "history_list":
      return versionsFor(fx, a.path);
    case "history_get":
      return state.texts[`${a.path}|${a.version}`] ?? "";
    case "history_restore": {
      const list = versionsFor(fx, a.path);
      const n = (fx.nodes as Any[]).find((x) => x.path === a.path);
      const raw = state.texts[`${a.path}|${a.version}`] ?? "";
      const previous = n ? String(fx.docs[n.id]?.raw ?? "") : "";
      if (n && fx.docs[n.id]) fx.docs[n.id].raw = raw;
      list.forEach((v) => (v.current = false));
      const id = `s-r${ids()}`;
      state.texts[`${a.path}|${id}`] = raw;
      list.unshift({ id, at: new Date().toISOString(), at_ms: Date.now(), source: "local", author: { kind: "you" }, reason: "restore", size: raw.length, hash: id, path: a.path, current: true });
      return { path: a.path, version: a.version, previous, raw };
    }
    case "history_undo_restore": {
      const n = (fx.nodes as Any[]).find((x) => x.path === a.path);
      if (n && fx.docs[n.id]) fx.docs[n.id].raw = a.previous;
      return null;
    }
    case "history_close":
      return null;
    case "comments_get":
      return view(fx, a.note);
    case "comments_add": {
      const f = seedComments(fx, a.note);
      const t = { id: `th-${ids()}`, anchor: a.anchor, status: "open", created_at: new Date().toISOString().slice(0, 19), comments: [{ id: `c-${ids()}`, author: { kind: "you", name: "Alex Morgan" }, at: new Date().toISOString().slice(0, 19), text: a.text }] };
      f.threads.push(t);
      return t;
    }
    case "comments_reply": {
      const t = seedComments(fx, a.note).threads.find((x: Any) => x.id === a.thread);
      t.comments.push({ id: `c-${ids()}`, author: { kind: "you", name: "Alex Morgan" }, at: new Date().toISOString().slice(0, 19), text: a.text });
      return t;
    }
    case "comments_resolve": {
      const t = seedComments(fx, a.note).threads.find((x: Any) => x.id === a.thread);
      t.status = a.resolved ? "resolved" : "open";
      t.resolved_by = a.resolved ? { kind: "you", name: "Alex Morgan" } : null;
      return t;
    }
    case "comments_edit":
      return seedComments(fx, a.note).threads.find((x: Any) => x.id === a.thread);
    case "comments_delete": {
      const f = seedComments(fx, a.note);
      const before = structuredClone(f);
      const ti = f.threads.findIndex((x: Any) => x.id === a.thread);
      if (a.comment && f.threads[ti].comments[0].id !== a.comment) f.threads[ti].comments = f.threads[ti].comments.filter((c: Any) => c.id !== a.comment);
      else f.threads.splice(ti, 1);
      return before;
    }
    case "comments_restore":
      state.comments[a.file.note_id] = a.file;
      return null;
    case "extensions_list":
      return extensions();
    case "extension_approve":
    case "extension_set_enabled": {
      const e = extensions().find((x) => x.id === a.id)!;
      if (cmd === "extension_approve") Object.assign(e, { state: "enabled", granted: e.manifest.capabilities, requested_new: [] });
      else e.state = a.enabled ? "enabled" : "disabled";
      return e;
    }
    case "extension_apply_edit": {
      const e = extensions().find((x) => x.id === a.id);
      if (!e?.granted.includes("note.write")) throw `extension \`${a.id}\` does not have the \`note.write\` capability; nothing was done`;
      const n = (fx.nodes as Any[]).find((x) => x.path === a.path);
      const fm = /^(---\n[\s\S]*?\n---\n)/.exec(a.base)?.[1] ?? "";
      const raw = fm + a.body;
      if (a.dryRun) return { dry_run: true, raw, would_change: [{ path: a.path, change: "modified", diff: "" }] };
      if (n) fx.docs[n.id].raw = raw;
      return { dry_run: false, outcome: { id: n?.id, raw, merged: false }, logged: { id: `act-${ids()}`, summary: `${e.manifest.name}: edited ${a.path}` } };
    }
  }
  return undefined;
}
