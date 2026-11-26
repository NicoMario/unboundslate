// @vitest-environment jsdom
// Tabs and split view: transitions and per-vault memory.
import { describe, expect, test } from "vitest";
import { closeTab, cycle, loadTabs, newTab, showing, tabs, tabsStore, type TabsState } from "./tabs";

const base: TabsState = { tabs: [], active: 0, split: null, titles: {} };

describe("tab transitions", () => {
  test("opening a note fills the active tab, or switches to its tab", () => {
    let s = showing(base, "a", "A");
    expect(s).toMatchObject({ tabs: ["a"], active: 0, titles: { a: "A" } });
    s = newTab(s, "a");
    expect(s).toMatchObject({ tabs: ["a", "a"], active: 1 });
    s = showing(s, "b");
    expect(s.tabs).toEqual(["a", "b"]);
    s = showing(s, "a");
    expect(s).toMatchObject({ tabs: ["a", "b"], active: 0 });
  });

  test("closing: the right neighbour takes over, the last tab stays", () => {
    const s: TabsState = { ...base, tabs: ["a", "b", "c"], active: 1 };
    expect(closeTab(s)).toMatchObject({ tabs: ["a", "c"], active: 1 });
    expect(closeTab(s, 2)).toMatchObject({ tabs: ["a", "b"], active: 1 });
    expect(closeTab(s, 0)).toMatchObject({ tabs: ["b", "c"], active: 0 });
    expect(closeTab({ ...s, active: 2 })).toMatchObject({ tabs: ["a", "b"], active: 1 });
    expect(closeTab({ ...base, tabs: ["a"] })).toMatchObject({ tabs: ["a"] });
  });

  test("cycling wraps around", () => {
    const s: TabsState = { ...base, tabs: ["a", "b", "c"], active: 0 };
    expect(cycle(s, -1).active).toBe(2);
    expect(cycle(s, 1).active).toBe(1);
  });
});

describe("memory per vault (local app state)", () => {
  test("each vault keeps its own tabs and split", () => {
    localStorage.clear();
    loadTabs("/vaults/acme");
    tabs.showing("acme-a", "Acme A");
    tabs.newTab("acme-b");
    tabs.setSplit("acme-c", "Acme C");
    loadTabs("/vaults/globex");
    expect(tabsStore.get().tabs).toEqual([]);
    tabs.showing("globex-a");
    loadTabs("/vaults/acme");
    expect(tabsStore.get()).toMatchObject({ tabs: ["acme-a", "acme-b"], active: 1, split: "acme-c" });
    expect(Object.keys(localStorage).sort()).toEqual(["us-tabs:/vaults/acme", "us-tabs:/vaults/globex"]);
  });

  test("broken stored state starts empty", () => {
    localStorage.setItem("us-tabs:/vaults/broken", "{not json");
    loadTabs("/vaults/broken");
    expect(tabsStore.get().tabs).toEqual([]);
  });
});
