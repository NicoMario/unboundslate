// --- content --- Re-read the open board as soon as the index reports a
// change to its file (an agent's write lands here in the same process, or
// after the file watcher's 250 ms debounce for an external MCP process),
// without waiting for the app-wide refresh.
import { useEffect, useRef } from "react";
import { api, inTauri, onVaultEvent, type BoardDoc } from "../../lib/api";

export function useLiveBoard(path: string, onIncoming: (b: BoardDoc) => void) {
  const cb = useRef(onIncoming);
  cb.current = onIncoming;
  useEffect(() => {
    if (!inTauri) return;
    let alive = true;
    let pending = false;
    const off = onVaultEvent((ev) => {
      if (ev.kind !== "indexed" || ev.path !== path || pending) return;
      pending = true;
      api
        .getBoard(path)
        .then((b) => alive && cb.current(b))
        .catch(() => {})
        .finally(() => (pending = false));
    });
    return () => {
      alive = false;
      void off.then((f) => f());
    };
  }, [path]);
}
