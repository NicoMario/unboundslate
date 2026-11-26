import { describe, expect, it } from "vitest";
import { disambiguate, fold, rank, subsequenceScore } from "./fuzzy";

const pages = [
  { id: "a", title: "00 Übersicht", path: "20 Clients/Nordwind GmbH/05 Meetings/00 Übersicht.md" },
  { id: "b", title: "00 Übersicht", path: "20 Clients/Kranich AG/05 Meetings/00 Übersicht.md" },
  { id: "c", title: "00 Übersicht", path: "10 Company/00 Übersicht.md" },
  { id: "d", title: "00 Projekt-Steckbrief", path: "20 Clients/Nordwind GmbH/00 Projekt-Steckbrief.md" },
  { id: "e", title: "Datenschutzregeln", path: "Datenschutzregeln.md" },
  { id: "f", title: "Strategy Paper", path: "10 Company/Strategy Paper.md" },
];

describe("fuzzy", () => {
  it("folds umlauts and case", () => {
    expect(fold("Übersicht")).toBe("ubersicht");
    expect(subsequenceScore("ubs", fold("00 Übersicht"))).not.toBeNull();
    expect(subsequenceScore("xyz", "abc")).toBeNull();
  });
  it("ranks word starts and initials", () => {
    expect(rank("ps", pages)[0].item.id).toBe("d");
    expect(rank("dat", pages)[0].item.id).toBe("e");
    expect(rank("str", pages)[0].item.id).toBe("f");
  });
  it("uses folder words to pick one of many identical titles", () => {
    expect(rank("über kran", pages)[0].item.id).toBe("b");
    expect(rank("nord über", pages)[0].item.id).toBe("a");
    expect(rank("ubersicht", pages).map((m) => m.item.id).sort()).toEqual(["a", "b", "c"]);
  });
  it("prefers recent pages on ties", () => {
    expect(rank("über", pages, ["c"])[0].item.id).toBe("c");
  });
  it("names the shortest folder that tells duplicates apart", () => {
    const d = disambiguate(pages);
    expect(d.get("a")).toBe("Nordwind GmbH › 05 Meetings");
    expect(d.get("b")).toBe("Kranich AG › 05 Meetings");
    expect(d.get("c")).toBe("10 Company");
    expect(d.get("e")).toBe("");
  });
});
