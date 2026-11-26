// --- history --- The runtime inside an extension's sandboxed frame (API v1).
// The frame has an opaque origin (sandbox="allow-scripts", no
// allow-same-origin) and a CSP without network access; this file gives the
// extension its only API, `slate`, as postMessage calls to the app, which
// checks every call against the capabilities the person approved.
(() => {
  "use strict";
  const pending = new Map();
  const commands = new Map();
  let seq = 0;
  const post = (msg) => parent.postMessage({ __slate: 1, ...msg }, "*");
  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      post({ type: "api", id, method, params: params ?? null });
    });
  window.addEventListener("message", async (e) => {
    if (e.source !== parent || !e.data || e.data.__slate !== 1) return;
    const m = e.data;
    if (m.type === "api-result") {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error));
      else p.resolve(m.value);
    } else if (m.type === "run") {
      const fn = commands.get(m.command);
      try {
        if (!fn) throw new Error(`command ${m.command} is not registered`);
        const value = await fn();
        post({ type: "result", call: m.call, value: value ?? null });
      } catch (err) {
        post({ type: "result", call: m.call, error: String((err && err.message) || err) });
      }
    }
  });
  const slate = Object.freeze({
    api: 1,
    commands: Object.freeze({
      register(id, fn) {
        if (typeof fn !== "function") throw new Error("register(id, fn): fn must be a function");
        commands.set(String(id), fn);
        post({ type: "register", command: String(id) });
      },
    }),
    note: Object.freeze({
      /** { path, title, body, frontmatter } of the open note. Capability note.read. */
      read: () => call("note.read"),
      /** Propose a new body; shown as a dry run, applied only by the person. Capability note.write. */
      proposeEdit: (edit) => call("note.proposeEdit", edit),
    }),
  });
  Object.defineProperty(window, "slate", { value: slate, writable: false, configurable: false });
  post({ type: "ready" });
})();
