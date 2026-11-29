import type { Kit } from "./templates/kit";
import { diagramShape, note } from "./materialKit";

function slide(k: Kit, label: string, title: string, subtitle: string, h: number) {
  k.frame(label, 0, 0, 1360, h);
  k.text(title, 48, 40, 1256, 68, 44, true);
  k.text(subtitle, 50, 114, 1256, 54, 21);
}

export function ideaWall(k: Kit) {
  slide(k, "Arrival research", "Give people their time back", "How might a visitor leave the waiting room without losing their place?", 720);
  k.text("What we heard", 48, 196, 336, 42, 26, true);
  k.text("What we could try", 428, 196, 552, 42, 26, true);
  k.text("First experiment", 984, 196, 328, 42, 26, true);
  note(k, "quote", "“I don’t mind the wait. I mind not knowing if I can leave.”", 48, 258);
  note(k, "quote", "„Ich habe am Schalter noch einmal nachgefragt.“", 48, 444);
  note(k, "idea", "Keep my place", 428, 258);
  note(k, "idea", "Text me next", 656, 258);
  note(k, "observation", "At the desk, visitors ask for a time estimate before they ask about the service.", 428, 464);
  k.text("A return window", 984, 262, 318, 48, 26);
  k.text("Give the next eight visitors a written return time. Count how many come back without asking for an update.", 984, 328, 316, 172, 21);
  k.text("Owner · Front desk", 984, 544, 316, 40, 17, true);

}

export function blueprint(k: Kit) {
  slide(k, "Service blueprint", "From arrival to collection", "Pickup desk  /  One reservation, three moments of contact.", 750);
  const xs = [272, 632, 992];
  ["Arrive", "Wait", "Collect"].forEach((t, i) => k.text(t, xs[i], 184, 288, 40, 25, true));
  const rows = ["Visitor", "Front desk", "Behind the desk"];
  rows.forEach((t, i) => k.text(t, 48, 280 + i * 160, 212, 72, 20, true));
  k.text("Line of visibility", 48, 527, 190, 32, 15);
  k.line(252, 540, 1048, 0);
  const visibility = k.nodes[k.nodes.length - 1];
  visibility.toEnd = "none";
  visibility.style = { stroke: "#938C81", strokeWidth: 1, dash: "dashed" };
  const scan = diagramShape(k, "terminator", "Scan pickup code", xs[0], 254, 244, 88);
  const wait = diagramShape(k, "delay", "Wait for a text", xs[1], 254, 244, 88);
  const collect = diagramShape(k, "rect", "Collect parcel", xs[2], 254, 244, 88);
  const verify = diagramShape(k, "rect", "Verify reservation", xs[0], 414, 244, 88);
  const inform = diagramShape(k, "handoff", "Send return time", xs[1], 414, 244, 88);
  const receipt = diagramShape(k, "document", "Pickup receipt", xs[2], 414, 244, 88);
  const find = diagramShape(k, "database", "Reservation record", xs[0], 574, 244, 98);
  const reserve = diagramShape(k, "component", "Allocate shelf slot", xs[1], 574, 244, 98);
  const archive = diagramShape(k, "database", "Collection history", xs[2], 574, 244, 98);
  k.link(scan, wait); k.link(wait, collect); k.link(scan, verify);
  k.link(verify, find); k.link(find, reserve); k.link(reserve, inform); k.link(inform, wait);
  k.link(collect, receipt); k.link(receipt, archive);
}

export function architecture(k: Kit) {
  slide(k, "System architecture", "A receipt for every reservation", "Pickup notifications  /  The reservation is durable before a visitor receives a return time.", 700);
  k.text("Intake", 48, 192, 272, 40, 25, true);
  k.text("Reservation service", 380, 192, 472, 40, 25, true);
  k.text("Delivery", 982, 192, 320, 40, 25, true);
  const user = diagramShape(k, "actor", "Visitor", 96, 272, 112, 120);
  const api = diagramShape(k, "component", "Reservation API", 380, 280, 248, 104);
  const queue = diagramShape(k, "queue", "Pickup events", 738, 291, 204, 82);
  const worker = diagramShape(k, "component", "Notification worker", 1032, 280, 264, 104);
  const db = diagramShape(k, "database", "Reservation ledger", 380, 494, 248, 128);
  const gateway = diagramShape(k, "cloud", "SMS provider", 1032, 470, 264, 160);
  k.link(user, api, { label: "request" }); k.link(api, queue, { label: "publish" });
  k.link(queue, worker, { label: "consume" }); k.link(api, db, { label: "commit" });
  k.link(worker, gateway, { label: "notify" });
  k.text("Retry policy", 738, 494, 232, 40, 20, true);
  k.text("Retry a failed delivery using the reservation ID.", 738, 542, 220, 92, 17);
}
