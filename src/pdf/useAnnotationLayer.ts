// Annotation layer state for one asset: load, save (serialized), Undo.
// Kept apart from PdfViewer so pdf.js loads only when a PDF is opened.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, type AnnotationLayer, type NodeSummary } from "../lib/api";
import { useSlate } from "../lib/store";

/** Loads, saves (with Undo) and shares the annotation layer of one asset. */
export function useAnnotationLayer(asset: NodeSummary) {
  const { pushUndo, setError } = useSlate();
  const [layer, setLayer] = useState<AnnotationLayer | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [lastUpdate, setLastUpdate] = useState<string[]>([]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let live = true;
    setLayer(null);
    api
      .getAnnotations(asset.path)
      .then((l) => live && setLayer(l))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [asset.path, setError]);

  const save = useCallback(
    (next: AnnotationLayer, label: string, select?: string, undoable = true) => {
      const before = layer;
      setLayer(next);
      if (select !== undefined) setSelected(select);
      queue.current = queue.current.then(async () => {
        try {
          const r = await api.saveAnnotations(next);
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
