// --- editor --- browser-preview mocks of the editor commands
// (src-tauri/src/app_editor.rs): attachments and daily notes. In memory only.
import { invoke } from "@tauri-apps/api/core";

type Any = Record<string, any>;

let daily: Any = { folder: "daily", format: "YYYY-MM-DD", template: "", source: "default" };

const KINDS: [RegExp, string][] = [
  [/\.(png|jpe?g|gif|webp|svg|heic|avif|bmp)$/i, "image"],
  [/\.pdf$/i, "pdf"],
  [/\.(mp3|m4a|wav|ogg|flac)$/i, "audio"],
  [/\.(mp4|mov|mkv|ogv|webm)$/i, "video"],
];

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function pathFor(date: string) {
  const [y, m, d] = date.split("-");
  const name = String(daily.format).replace("YYYY", y).replace("MM", m).replace("DD", d);
  return daily.folder ? `${daily.folder}/${name}.md` : `${name}.md`;
}

export function editorMock(cmd: string, a: Any, fx: Any): unknown {
  const nodes = fx.nodes as Any[];
  switch (cmd) {
    case "save_attachment": {
      // Stored like a pasted canvas image (preview.ts keeps the data URL for assetUrl).
      const name = String(a.name).replace(/[^\w.-]+/g, "-").toLowerCase();
      let file = name;
      for (let n = 1; nodes.some((x) => x.path === `assets/${file}`); n++) file = name.replace(/(\.[^.]+)?$/, `-${n}$1`);
      const kind = KINDS.find(([re]) => re.test(file))?.[1] ?? "file";
      return invoke<string>("save_asset_bytes", { name: file, data: a.data }).then((rel) => {
        if (kind !== "file") nodes.push({ id: `asset-${rel}`, path: rel, kind: "asset", title: rel.split("/").pop(), node_type: kind, client: null, project: null, status: null, priority_score: null, due_date: null, duration_minutes: null, gcal_event_id: null, github_issue_url: null, tags: [] });
        return { path: rel, kind, indexed: kind !== "file" };
      });
    }
    case "import_attachment":
      throw "Dropping files from Finder needs the desktop app";
    case "reveal_attachment":
      return null;
    case "daily_config":
      return daily;
    case "save_daily_config":
      daily = { ...a.config, source: "app" };
      return daily;
    case "daily_of": {
      const m = /(\d{4})-(\d{2})-(\d{2})\.md$/.exec(String(a.path));
      if (!m || !String(a.path).startsWith(daily.folder ? `${daily.folder}/` : "")) return null;
      return dailyNote(`${m[1]}-${m[2]}-${m[3]}`, false, fx);
    }
    case "daily_note":
      return dailyNote(a.date ?? isoDay(new Date()), !!a.create, fx);
  }
  return undefined;
}

function dailyNote(date: string, create: boolean, fx: Any) {
  const nodes = fx.nodes as Any[];
  const path = pathFor(date);
  let n = nodes.find((x) => x.path === path);
  let created = false;
  if (!n && create) {
    const id = `daily-${date}`;
    n = { id, path, kind: "markdown", title: date, node_type: "note", client: null, project: null, status: null, priority_score: null, due_date: null, duration_minutes: null, gcal_event_id: null, github_issue_url: null, tags: [] };
    nodes.push(n);
    const body = `## Focus\n\n- [ ] \n\n## Notes\n\n`;
    fx.docs[id] = { context: { node: n, frontmatter: {}, body, outgoing: [], backlinks: [], transclusions: [], unlinked_mentions: [], related: [], open_blockers: [] }, raw: body };
    created = true;
  }
  const days = nodes
    .map((x) => /(\d{4}-\d{2}-\d{2})\.md$/.exec(x.path)?.[1])
    .filter((d): d is string => !!d && pathFor(d) === nodes.find((x) => x.path === pathFor(d))?.path)
    .sort();
  return {
    date,
    path,
    exists: !!n,
    created,
    id: n?.id ?? null,
    prev: [...days].reverse().find((d) => d < date) ?? null,
    next: days.find((d) => d > date) ?? null,
  };
}
