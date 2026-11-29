import { bounds, snap, type Point } from "./model";
import { SHAPES } from "./shapes";
import { Kit } from "./templates/kit";
import { diagramShape, note } from "./materialKit";
import { ideaWall, blueprint, architecture } from "./materialWalls";

export type Family = "Paper" | "Process" | "Systems" | "Workshop" | "Assemblies" | "Walls" | "Basic";
export interface Material {
  id: string;
  name: string;
  family: Family;
  terms: string;
  draw: (kit: Kit) => void;
}

const shapes: Record<string, [string, string]> = {
  rect: ["Review request", "Tätigkeit Aufgabe Aktivität Prozess Box rectangle"],
  rounded: ["Welcome desk", "abgerundet"], circle: ["A", "Kreis"], triangle: ["!", "Dreieck"],
  star: ["!", "Stern"], arrow: ["Next", "Pfeil"], callout: ["Look here", "Sprechblase"],
  terminator: ["Request received", "Start Ende"], decision: ["Ready to book?", "Entscheidung Freigabe Raute"],
  parallelogram: ["Booking details", "Daten Eingabe Ausgabe"], document: ["Booking receipt", "Dokument Beleg"],
  service: ["Check availability", "Unterprozess Subprozess"], hexagon: ["Set up session", "Vorbereitung"],
  trapezoid: ["Inspect return", "manueller Schritt"], database: ["Bookings", "Datenbank Speicher"],
  cloud: ["Mail provider", "externes System Cloud"], actor: ["Visitor", "Person Akteur Mensch"],
  delay: ["Wait for reply", "Warten Wartezustand Verzögerung"], handoff: ["Pass to dispatch", "Übergabe Teamwechsel"],
  component: ["Booking API", "Dienst Komponente"], queue: ["Booking events", "Warteschlange Puffer"],
};

const material = (id: string, name: string, family: Family, terms: string, draw: Material["draw"]): Material => ({ id, name, family, terms, draw });
export const MATERIALS: Material[] = [
  material("idea", "Short idea", "Paper", "Idee Notiz Sticky", k => note(k, "idea", "One clear next step", 0, 0)),
  material("quote", "Quote", "Paper", "Zitat Stimme Interview", k => note(k, "quote", "“I need to know when it’s my turn.”", 0, 0)),
  material("observation", "Observation", "Paper", "Beobachtung lange Notiz", k => note(k, "observation", "Visitors check the screen twice before they approach the desk.", 0, 0)),
  ...SHAPES.map(s => material(s.kind, s.label, s.group === "flow" ? "Process" : s.group === "system" ? "Systems" : "Basic", shapes[s.kind][1], k => diagramShape(k, s.kind, shapes[s.kind][0], 0, 0))),
  material("heading", "Section title", "Workshop", "Bereichstitel Überschrift", k => k.text("Arrival experience", 0, 0, 400, 56, 32, true)),
  material("frame", "Labelled frame", "Workshop", "beschrifteter Rahmen Bereich", k => k.frame("Arrival", 0, 0, 520, 320, "4")),
  material("lane", "Swimlane", "Workshop", "Bahn Team", k => k.frame("Front desk", 0, 0, 720, 152, "5")),
  material("axes", "Priority axes", "Workshop", "Achsen Matrix", k => {
    k.text("Impact", 0, 0, 100, 28); k.line(12, 32, 0, -160);
    k.text("Effort", 248, 200, 96, 28); k.line(12, 192, 280, 0);
  }),
  material("dot", "Dot", "Workshop", "Punkt Markierung", k => {
    k.shape("circle", "", 0, 0, 32, 32);
    k.nodes[0].style = { fill: "#C67B59", stroke: "#874E34" };
  }),
  material("stack", "Card stack", "Assemblies", "Kartenstapel", k => {
    for (const [i,t] of ["Test", "Refine", "Explore"].entries()) note(k, "idea", t, (2-i)*14, (2-i)*14);
  }),
  material("branch", "Decision with two exits", "Assemblies", "Entscheidung zwei Ausgänge", k => {
    const d = diagramShape(k, "decision", "In stock?", 0, 64);
    k.link(d, diagramShape(k, "rect", "Reserve", 400, 0), { label: "Yes", fromSide: "right", toSide: "left" });
    k.link(d, diagramShape(k, "delay", "Join waitlist", 400, 176), { label: "No", fromSide: "bottom", toSide: "left" });
  }),
  material("teams", "Team handoff", "Assemblies", "Übergabe zwischen Teams", k => {
    k.frame("Front desk", 0, 0, 280, 152, "2"); k.frame("Dispatch", 376, 0, 280, 152, "4");
    k.link(diagramShape(k, "handoff", "Release order", 24, 24), diagramShape(k, "rect", "Assign courier", 412, 28));
  }),
  material("evidence", "Evidence and hypothesis", "Assemblies", "Evidenz neben Hypothese", k => {
    k.text("Evidence", 0, 0, 336, 40, 24, true); k.text("Hypothesis", 368, 0, 336, 40, 24, true);
    note(k, "quote", "“I kept the tab open all afternoon.”", 0, 54);
    note(k, "observation", "A receipt with a return time could replace repeated status checks.", 368, 54);
  }),
  material("async", "Asynchronous delivery", "Assemblies", "Dienst Warteschlange Ereignis", k => {
    k.link(diagramShape(k, "component", "Publisher", 0, 0), diagramShape(k, "queue", "Delivery events", 312, 8));
  }),
  material("record", "Write a record", "Assemblies", "Dienst Datenbank Speicherung", k => {
    k.link(diagramShape(k, "component", "Booking API", 0, 8), diagramShape(k, "database", "Bookings", 360, 0), { label: "write" });
  }),
  material("ideas-wall", "Idea wall", "Walls", "Ideenwand Ankunft", ideaWall),
  material("blueprint-wall", "Service blueprint", "Walls", "Dienstleistung Service Blueprint", blueprint),
  material("system-wall", "System architecture", "Walls", "Systemarchitektur Architektur", architecture),
];

export const materialById = new Map(MATERIALS.map(m => [m.id, m]));

export function placeMaterial(m: Material, at: Point, gen: (prefix: string) => string) {
  const k = new Kit(m.name, gen);
  m.draw(k);
  const b = bounds(k.nodes)!;
  return k.at(snap(at.x - b.x - b.width / 2), snap(at.y - b.y - b.height / 2));
}

const recentKey = "unboundslate.canvas.recent-materials";
export function recentMaterials(): Material[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(recentKey) ?? "[]");
    return Array.isArray(ids) ? ids.flatMap(id => materialById.get(id) ?? []).slice(0, 4) : [];
  } catch { return []; }
}
export function rememberMaterial(m: Material) {
  const ids = [m.id, ...recentMaterials().map(r => r.id).filter(id => id !== m.id)].slice(0, 4);
  try { localStorage.setItem(recentKey, JSON.stringify(ids)); } catch { /* storage can be unavailable */ }
}
