// Inspector parts for Trello / Jira work: story points, recurrence with a
// live preview, the checklist editor (written back to the Markdown body)
// and GitHub (linked pull requests, "Create issue" in a mapped repository).
import { useEffect, useState } from "react";
import { api, errorMessage, workApi, type ChecklistItem, type ChecklistOp, type GithubStatus, type RepeatPreview, type WorkItem } from "../lib/api";
import { cleanTitle, shortDate } from "../lib/format";
import { useSlate } from "../lib/store";
import { TextAction } from "../components/ui";

const input = "focus-line selectable border-b border-rule bg-transparent font-mono text-[13px] text-bone outline-none focus:border-signal";

export function PointsField({ item }: { item: WorkItem }) {
  const { updateTask } = useSlate();
  const n = item.task;
  const commit = (raw: string) => {
    const v = raw.trim() === "" ? -1 : parseFloat(raw.replace(",", "."));
    const prev = item.story_points ?? -1;
    if (!Number.isFinite(v) || v === prev || (v < 0 && prev < 0)) return;
    void updateTask(n, { story_points: v }, v < 0 ? `Story points of “${cleanTitle(n.title)}” cleared` : `“${cleanTitle(n.title)}” estimated at ${v} points`, { story_points: prev });
  };
  return (
    <span className="flex items-baseline gap-1.5">
      <input
        key={`p-${n.id}-${item.story_points}`}
        defaultValue={item.story_points ?? ""}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        aria-label="Story points"
        inputMode="decimal"
        className={`${input} w-14`}
      />
      <span className="text-steel">pt</span>
    </span>
  );
}

export function RepeatField({ item }: { item: WorkItem }) {
  const { updateTask } = useSlate();
  const n = item.task;
  const [text, setText] = useState(item.repeat ?? "");
  const [preview, setPreview] = useState<RepeatPreview | null>(null);
  useEffect(() => setText(item.repeat ?? ""), [n.id, item.repeat]);
  useEffect(() => {
    if (!text.trim()) return setPreview(null);
    let live = true;
    const t = window.setTimeout(() => {
      workApi
        .parseRepeat(text, n.due_date)
        .then((p) => live && setPreview(p))
        .catch(() => {});
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [text, n.due_date]);
  const commit = () => {
    const v = text.trim();
    if (v === (item.repeat ?? "")) return;
    if (v && preview && !preview.ok) return;
    void updateTask(n, { repeat: v }, v ? `“${cleanTitle(n.title)}” repeats ${preview?.description?.toLowerCase() ?? v}` : `“${cleanTitle(n.title)}” no longer repeats`, { repeat: item.repeat ?? "" });
  };
  return (
    <span className="flex flex-col gap-1">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        placeholder="Does not repeat"
        aria-label="Repeat"
        className={`${input} w-full placeholder:text-dim`}
      />
      {preview && (
        <span className={`text-[12px] ${preview.ok ? "text-steel" : "text-amber"}`}>
          {preview.ok ? `${preview.description} · next ${shortDate(preview.next_due)} when done` : "Try every monday, monthly on 1, after completion 3 days"}
        </span>
      )}
    </span>
  );
}

/** The `- [ ]` items of the task body, editable in place. */
export function Checklist({ item }: { item: WorkItem }) {
  const { pushUndo, refresh, setError } = useSlate();
  const id = item.task.id;
  const [items, setItems] = useState<ChecklistItem[] | null>(null);
  const [adding, setAdding] = useState("");
  useEffect(() => {
    let live = true;
    workApi
      .checklistItems(id)
      .then((x) => live && setItems(x))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [id, item.checklist?.done, item.checklist?.total]);

  const run = async (op: ChecklistOp, label: string) => {
    try {
      const r = await workApi.checklistEdit(id, op);
      setItems(r.items);
      pushUndo({ label, undo: async () => void (await api.upsertTask({ id, body: r.before })) }, label);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (!items) return null;
  const done = items.filter((i) => i.done).length;
  return (
    <div className="flex flex-col">
      <span className="flex justify-between pb-2 text-steel">
        Checklist
        {items.length > 0 && (
          <span className={`font-mono text-[12px] ${done === items.length ? "text-verified" : "text-steel"}`}>
            {done}/{items.length}
          </span>
        )}
      </span>
      {items.map((c) => (
        <div key={`${c.index}-${c.text}`} className="group flex items-start gap-3 border-t border-line py-2">
          <button
            role="checkbox"
            aria-checked={c.done}
            aria-label={c.text}
            onClick={() => void run({ op: "toggle", index: c.index }, `${c.done ? "Unchecked" : "Checked"} “${c.text}”`)}
            className={`mt-[3px] size-3.5 shrink-0 border ${c.done ? "border-verified bg-verified" : "border-edge hover:border-steel"}`}
          />
          <span className={`min-w-0 flex-1 text-[14px] ${c.done ? "text-steel line-through decoration-edge" : ""}`}>{plain(c.text)}</span>
          <button aria-label={`Remove “${c.text}”`} onClick={() => void run({ op: "remove", index: c.index }, `Removed “${c.text}”`)} className="text-[12px] text-dim opacity-0 group-hover:opacity-100 hover:text-bone">
            Remove
          </button>
        </div>
      ))}
      <input
        value={adding}
        onChange={(e) => setAdding(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && adding.trim()) {
            const text = adding.trim();
            setAdding("");
            void run({ op: "add", text }, `Added “${text}”`);
          }
        }}
        placeholder="Add an item"
        aria-label="Add a checklist item"
        className="focus-line selectable border-t border-b border-line bg-transparent py-2 text-[14px] text-bone outline-none placeholder:text-dim focus:border-b-signal"
      />
    </div>
  );
}

/** `[[Note|shown]]` → shown, `[[Note]]` → Note (checklist lines read as text). */
const plain = (t: string) => t.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a: string, b?: string) => b ?? a.split("#")[0]);

let githubStatus: Promise<GithubStatus> | null = null;

/** Linked pull requests and "Create issue" for unlinked tasks in a mapped repository. */
export function GithubSection({ item }: { item: WorkItem }) {
  const { refresh, notify, setError } = useSlate();
  const n = item.task;
  const [repo, setRepo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (n.github_issue_url) return setRepo(null);
    let live = true;
    githubStatus ??= api.githubStatus();
    githubStatus
      .then((s) => {
        if (!live || !s.has_token) return;
        const eq = (a?: string | null, b?: string | null) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
        const same = s.repos.filter((r) => eq(r.client, n.client));
        setRepo((same.find((r) => n.project && eq(r.project, n.project)) ?? (same.length === 1 ? same[0] : null))?.repo ?? null);
      })
      .catch(() => {
        githubStatus = null;
      });
    return () => {
      live = false;
    };
  }, [n.id, n.github_issue_url, n.client, n.project]);

  const prs = item.github_prs ?? [];
  if (!prs.length && !repo) return null;
  return (
    <div className="flex flex-col">
      {prs.length > 0 && <span className="pb-2 text-steel">Pull requests</span>}
      {prs.map((p, i) => (
        <a
          key={p.url}
          href={p.url}
          target="_blank"
          rel="noreferrer"
          className={`flex justify-between gap-4 border-t border-line py-2.5 hover:text-signal ${i === prs.length - 1 ? "border-b" : ""}`}
        >
          <span className="truncate">
            <span className="font-mono text-[12px] text-steel">#{p.number}</span> {p.title}
          </span>
          <span className={`shrink-0 ${p.state === "merged" ? "text-verified" : p.state === "closed" ? "text-dim" : "text-steel"}`}>{p.state}</span>
        </a>
      ))}
      {repo && !n.github_issue_url && (
        <TextAction
          muted
          disabled={busy}
          className="self-start"
          onClick={async () => {
            setBusy(true);
            try {
              const t = await workApi.githubCreateIssue(n.id, repo);
              notify(`Created ${t.github_issue_url?.replace("https://github.com/", "")}`);
              await refresh();
            } catch (e) {
              setError(errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Creating issue…" : `Create issue in ${repo}`}
        </TextAction>
      )}
    </div>
  );
}
