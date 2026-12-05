// Canvas (Phase 4): the interactive infinite canvas on `.canvas.json`
// boards, with what agents read beside it. Boards that mirror a note link
// back to it (Doc ↔ Canvas).
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, reviewApi, errorMessage, type BoardDoc, type NodeSummary } from "../lib/api";
import { useSlate } from "../lib/store";
import { QUESTION, newScript } from "../board/facilitation/workshop";
import { BoardThumbnail } from "../board/BoardPreview";
import { invoke } from "@tauri-apps/api/core";
import { BoardEditor } from "../board/BoardEditor";
import { Empty, PrimaryButton, TextAction } from "../components/ui";
import { useStage } from "../board/stage"; // --- stage v4 ---
import { BoardHistory } from "../history/BoardHistory"; // --- history ---

export function Canvas() {
  const { nodes, canvasId, openCanvas, openDoc, scope, setError } = useSlate();
  const canvases = useMemo(() => nodes.filter((n) => n.kind === "canvas"), [nodes]);
  const current = canvases.find((c) => c.id === canvasId) ?? canvases[0];
  const [board, setBoard] = useState<BoardDoc | null>(null);
  const [live, setLive] = useState<Map<string, NodeSummary>>(new Map());
  const [naming, setNaming] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false); // --- history ---
  const [rev, setRev] = useState(0); // --- history --- remount the editor after a restore
  const [canvasWrites, setCanvasWrites] = useState(false);
  useEffect(() => {
    let current = true;
    if (board?.path.toLowerCase().endsWith(".canvas")) void reviewApi.agentSettings()
      .then(s => { if (current) setCanvasWrites(s.obsidian_canvas_writes); }).catch(() => {});
    return () => { current = false; };
  }, [board?.path]);
  const stage = useStage((s) => s.on);
  // Leaving the Canvas screen leaves the stage too.
  useEffect(() => () => useStage.getState().set(false), []);

  // Reload on every vault change (nodes refresh), so agent edits show up.
  useEffect(() => {
    let alive = true;
    if (!current) {
      setBoard(null);
      return;
    }
    api
      .getBoard(current.id)
      .then((b) => alive && setBoard(b))
      .catch((e) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [current?.id, nodes, setError, current]);

  // Live cards resolve across the whole vault, not only the client scope.
  useEffect(() => {
    let alive = true;
    api
      .listAllNodes() // --- performance --- no 10,000 cap
      .then((all) => alive && setLive(new Map(all.map((n) => [n.id, n]))))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [nodes]);

  const onSaved = useCallback((b: BoardDoc) => setBoard(b), []);

  const create = async (title: string) => {
    setNaming(false);
    if (!title.trim()) return;
    try {
      const b = await api.createBoard(title.trim(), scope);
      setBoard(b);
      openCanvas(b.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const [starting, setStarting] = useState(false);
  const prepareWorkshop = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const b = await api.createBoard(QUESTION, scope);
      const saved = await api.saveBoard(b.path, { ...b.canvas, workshopScript: newScript() }, b.canvas);
      await useSlate.getState().refresh();
      setBoard(saved);
      openCanvas(saved.id);
    } catch (e) { setError(errorMessage(e)); }
    finally { setStarting(false); }
  };

  const header = (
    <div className="flex h-12 shrink-0 items-center gap-8 border-b border-line px-12">
      {current && (
        <span className="text-steel">
          {current.client ? `${current.client} / ` : ""}
          <span className="text-bone">{current.title}</span>
        </span>
      )}
      {board?.doc && (
        <TextAction muted onClick={() => void openDoc(board.doc!)}>
          Document
        </TextAction>
      )}
      <div className="flex min-w-0 gap-6 overflow-hidden">
        {canvases
          .filter((c) => c.id !== current?.id)
          .slice(0, 6)
          .map((c) => (
            <TextAction key={c.id} muted onClick={() => openCanvas(c.id)} className="truncate">
              {c.title}
            </TextAction>
          ))}
      </div>
      <span className="flex-1" />
      {board && ( // --- history ---
        <TextAction muted={!historyOpen} onClick={() => setHistoryOpen(!historyOpen)} aria-pressed={historyOpen}>
          History
        </TextAction>
      )}
      <TextAction disabled={starting} onClick={() => void prepareWorkshop()}>Freigabe-Workshop</TextAction>
      {naming ? (
        <input
          autoFocus
          placeholder="Board title"
          aria-label="Board title"
          onBlur={(e) => void create(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void create((e.target as HTMLInputElement).value);
            if (e.key === "Escape") setNaming(false);
          }}
          className="focus-line w-56 border-b border-signal bg-transparent text-bone outline-none"
        />
      ) : (
        <TextAction onClick={() => setNaming(true)}>New board</TextAction>
      )}
    </div>
  );

  if (!current)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {header}
        <div className="flex flex-col items-start gap-5 px-12 py-10">
          <Empty>No boards in this scope yet.</Empty>
          <PrimaryButton onClick={() => setNaming(true)}>New board</PrimaryButton>
        </div>
      </div>
    );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {!stage && header}
      {board && board.id === current.id ? (
        (/\.excalidraw(?:\.md)?$/i.test(board.path) || (board.path.toLowerCase().endsWith(".canvas") && !canvasWrites)) ? <section className="flex flex-col items-start gap-4 overflow-auto px-12 py-8">
          <h2 className="text-xl">{board.path.toLowerCase().endsWith(".canvas") ? "JSON Canvas" : "Excalidraw"} preview</h2>
          <BoardThumbnail board={board} />
          <p className="max-w-prose text-steel">Create a native board beside this drawing. Excalidraw ink and lines become editable strokes. Embedded images appear as placeholders.</p>
          <PrimaryButton disabled={starting} onClick={async () => {
            setStarting(true);
            try {
              const copy = await invoke<BoardDoc>("copy_drawing", { path: board.path, expected: board.canvas, vault: useSlate.getState().info?.vault_path });
              await useSlate.getState().refresh();
              setBoard(copy);
              openCanvas(copy.id);
            } catch (e) { setError(errorMessage(e)); }
            finally { setStarting(false); }
          }}>Create editable copy</PrimaryButton>
        </section> : <BoardEditor key={`${board.path}#${rev}`} board={board} live={live} onSaved={onSaved} onOpen={(r) => void openDoc(r)} />
      ) : (
        <p className="px-12 py-10 text-steel">Opening…</p>
      )}
      {/* --- history --- */}
      {historyOpen && board && !stage && (
        <div className="pointer-events-none absolute inset-x-0 top-12 bottom-0">
          <div className="pointer-events-auto">
            <BoardHistory
              path={board.path}
              title={current.title}
              onClose={() => setHistoryOpen(false)}
              onRestored={() =>
                void api.getBoard(board.id).then((b) => {
                  setBoard(b);
                  setRev((n) => n + 1);
                })
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}
