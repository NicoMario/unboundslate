// WebKit (the macOS webview) skips buttons and links on Tab unless the user
// turned on "Keyboard navigation" in System Settings. An explicit
// tabindex="0" puts them in the Tab order like in every other browser.
// Elements that set their own tabindex (roving focus, -1) are left alone.
import { useEffect } from "react";

const SELECTOR = "button:not([tabindex]), a[href]:not([tabindex]), [role='tab']:not([tabindex]), summary:not([tabindex])";

function mark(root: ParentNode) {
  root.querySelectorAll<HTMLElement>(SELECTOR).forEach((el) => {
    // The canvas field and its items keep their own keyboard model.
    if (el.closest("[data-no-tab-fix]")) return;
    el.tabIndex = 0;
  });
}

export function useTabFocus() {
  useEffect(() => {
    mark(document);
    let queued = false;
    const obs = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        mark(document);
      });
    });
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);
}
