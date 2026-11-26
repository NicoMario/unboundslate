// Annotation layer state for one asset: load, save (serialized), Undo.
// Kept apart from PdfViewer so pdf.js loads only when a PDF is opened.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, inTauri, onHandwriting, type AnnotationLayer, type NodeSummary } from "../lib/api";
import { useSlate } from "../lib/store";

/** Loads, saves (with Undo) and shares the annotation layer of one asset. */
export function useAnnotationLayer(asset: NodeSummary) {
  const { pushUndo, setError } = useSlate();
  const [layer, setLayer] = useState<AnnotationLayer | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [lastUpdate, setLastUpdate] = useState<string[]>([]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** --- data safety --- the layer as last loaded or saved (base of the next save). */
  const server = useRef<AnnotationLayer | null>(null);
  const current = useRef<AnnotationLayer | null>(null);
  current.current = layer;

  useEffect(() => {
    let live = true;
    setLayer(null);
    api
      .getAnnotations(asset.path)
      .then((l) => {
        if (!live) return;
        server.current = l;
        setLayer(l);
      })
      .catch((e) => live && setError(errorMessage(e)));
    // Handwriting is recognized in the background; take the text over once
    // pending saves are written.
    const off = inTauri
      ? onHandwriting((a) => {
          if (a !== asset.path) return;
          queue.current = queue.current.then(() =>
            api
              .getAnnotations(asset.path)
              .then((l) => {
                if (!live) return;
                server.current = l;
                setLayer(l);
              })
              .catch(() => {}),
          );
        })
      : null;
    return () => {
      live = false;
      void off?.then((f) => f());
    };
  }, [asset.path, setError]);

  const save = useCallback(
    (next: AnnotationLayer, label: string, select?: string, undoable = true) => {
      const before = layer;
      setLayer(next);
      if (select !== undefined) setSelected(select);
      queue.current = queue.current.then(async () => {
        try {
          const r = await api.saveAnnotations(next, server.current);
          server.current = r.layer;
          // A change made meanwhile (agent, handwriting) was merged in: show it.
          if (current.current === next) setLayer(r.layer);
          setLastUpdate(r.updated_notes);
          if (undoable && before) {
            pushUndo(
              {
                label,
                undo: async () => {
                  await api.saveAnnotations(before);
                  setLayer(before);
                },
              },
              r.updated_notes.length ? `${label} · ${r.updated_notes.length === 1 ? "1 note" : `${r.updated_notes.length} notes`} updated` : label,
            );
          }
        } catch (e) {
          setError(errorMessage(e));
          if (before) setLayer(before);
        }
      });
    },
    [layer, pushUndo, setError],
  );

  return { layer, selected, setSelected, save, lastUpdate };
}
