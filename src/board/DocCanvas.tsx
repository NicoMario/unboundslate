// The Canvas tab of a page (AFFiNE-style Doc ↔ Canvas): the page's board,
// one frame per section with live section cards, edited right here.
import { useEffect, useMemo, useState } from "react";
import { api, errorMessage, type BoardDoc } from "../lib/api";
import { useSlate } from "../lib/store";
import { BoardEditor } from "./BoardEditor";

export function DocCanvas({ noteId }: { noteId: string }) {
  const { nodes, openDoc, setError } = useSlate();
  const [board, setBoard] = useState<BoardDoc | null>(null);
  useEffect(() => {
    let live = true;
    api
      .docBoard(noteId)
      .then((b) => live && setBoard(b))
      .catch((e) => setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [noteId, setError]);
  const live = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  if (!board) return <p className="text-steel">Opening the board…</p>;
  return (
    <div className="flex h-[calc(100vh-330px)] min-h-[520px] border border-line">
      <BoardEditor board={board} live={live} onSaved={setBoard} onOpen={(r) => void openDoc(r)} aside={false} />
    </div>
  );
}
