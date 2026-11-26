#!/usr/bin/env python3
"""Synthetic UnboundSlate vault for benchmarks (no real content).

    python3 scripts/bench/gen_vault.py <out-dir> <n-files> [--seed 1]

Every word comes from a fixed generic vocabulary (German/English business
words plus generated pseudo-words), drawn with a Zipf distribution so that
full-text and semantic search see realistic term frequencies. The vault has
the shape the performance audit measured on real vaults:

- notes of 1.5–30 KB (median ~6 KB) in nested client / area folders,
  3–8 links each: 60 % [[Title]], 20 % [[folder/stem]], 10 % [[Title#Heading|alias]],
  10 % links to missing notes; some duplicate titles and titles with dots,
- tasks with status, due date, priority and blocked_by / parent relations,
- one `Leads` database with its rows, canvases with live cards and file cards,
- large notes (200–600 KB) and one 5,000-line note.

Writes `<out-dir>/.bench-manifest.json` with the expected counts
(tasks, database rows, files) that the runner checks the app against.
"""
import argparse
import hashlib
import json
import os
import random

ap = argparse.ArgumentParser()
ap.add_argument("out")
ap.add_argument("n", type=int)
ap.add_argument("--tasks", type=int, default=None, help="default: 8 %% of n (max 4,000)")
ap.add_argument("--rows", type=int, default=None, help="database rows, default: 10 %% of n (max 5,000)")
ap.add_argument("--canvases", type=int, default=None)
ap.add_argument("--large", type=int, default=10)
ap.add_argument("--seed", type=int, default=1)
a = ap.parse_args()
R = random.Random(a.seed)

n_tasks = a.tasks if a.tasks is not None else min(4000, a.n * 8 // 100)
n_rows = a.rows if a.rows is not None else min(5000, a.n // 10)
n_canvases = a.canvases if a.canvases is not None else max(2, min(100, a.n // 500))

BASE = """Kunde Kunden Projekt Workshop Analyse Prozess Datenschutz Automatisierung Rechnung Angebot Vertrag
Übergabe Pilot Messung Nutzen Schnittstelle Rollen Entscheidung Wissen Roadmap Betrieb Datenqualität Sicherheit
Agent Agenten Integration Architektur Anforderung Anforderungen Konzept Review Plan Planung Termin Meeting Protokoll
Ziel Ziele Risiko Risiken Budget Aufwand Schätzung Umsetzung Test Tests Freigabe Abnahme Dokumentation System Systeme
Daten Modell Modelle Lösung Lösungen Team Teams Verantwortung Aufgabe Aufgaben Ergebnis Ergebnisse Status Bericht
Strategie Markt Wettbewerb Preis Preise Umsatz Kosten Lizenz Lizenzen Server Cloud Hosting Backup Zugriff Rechte
Benutzer Nutzer Oberfläche Prototyp Version Release Fehler Problem Probleme Frage Fragen Antwort Hinweis Beispiel
customer project workshop process privacy automation invoice offer contract handover pilot measure value interface
roles decision knowledge roadmap operations quality security agent integration architecture requirement concept
review plan meeting goal risk budget effort estimate delivery test approval documentation system data model team
""".split()
SYL = "ka ko ri to na me lu sa be ra de mi no ta ve li pa fo gu ze an er in st ch el en un ber gen ter".split()

def pseudo(i):
    rr = random.Random(i * 7919 + 13)
    return "".join(rr.choice(SYL) for _ in range(rr.randint(2, 4)))

PSEUDO = sorted({pseudo(i) for i in range(6000)})
# Like real text: the most frequent words are function words (here pseudo-words);
# the business words sit at ranks ~150-1,500, so a word like "Kunde" occurs in
# a few tens of percent of the notes, not in all of them.
VOCAB = PSEUDO[:150]
rest = PSEUDO[150:]
step = max(1, 1350 // len(BASE))
for i, w in enumerate(BASE):
    VOCAB.append(w)
    VOCAB.extend(rest[i * step:(i + 1) * step])
VOCAB.extend(rest[len(BASE) * step:])
# Zipf weights: rank r gets 1/(r+3).
WEIGHTS = [1.0 / (r + 3) for r in range(len(VOCAB))]
CUM = []
acc = 0.0
for w in WEIGHTS:
    acc += w
    CUM.append(acc)

def word():
    import bisect
    return VOCAB[bisect.bisect_left(CUM, R.random() * acc)]

def sentence(n=None):
    n = n or R.randint(6, 18)
    w = [word() for _ in range(n)]
    w[0] = w[0][:1].upper() + w[0][1:]
    return " ".join(w) + R.choice([".", ".", ".", "?", "!"])

def paragraph():
    return " ".join(sentence() for _ in range(R.randint(2, 6)))

CLIENTS = [f"{pseudo(90000 + i).capitalize()} {['GmbH', 'AG', 'KG', 'SE'][i % 4]}" for i in range(50)]
AREAS = ["Methoden", "Wissen", "Vertrieb", "Technik", "Betrieb", "Recht", "Finanzen", "Marketing"]
SUB = ["Workshops", "Protokolle", "Konzepte", "Analysen", "Angebote", "Notizen", "Recherche"]
DUP_TITLES = ["Meeting Notes", "README", "Index", "Übersicht", "Kickoff"]

def slug(s):
    out = "".join(c if c.isalnum() or c in " -_." else "" for c in s).strip().replace(" ", "-")
    return out[:80] or "note"

def uid(i, kind="n"):
    return f"{kind}-" + hashlib.sha1(f"{a.seed}-{kind}-{i}".encode()).hexdigest()[:12]

n_special = n_rows + 1 + n_tasks + n_canvases + a.large + 1
n_notes = a.n - n_special
assert n_notes > 0, "n too small for the special files"

notes = []  # (id, title, rel_path, client)
for i in range(n_notes):
    if i % 97 == 5:
        title = DUP_TITLES[i % len(DUP_TITLES)]
    elif i % 211 == 7:
        title = f"v{i % 9}.{i % 7} Release {word().capitalize()} {i}"
    else:
        title = f"{word().capitalize()} {word()} {word().capitalize()} {i}"
    c = CLIENTS[i % len(CLIENTS)]
    if i % 3:
        folder = f"20 Kunden/{slug(c)}/{SUB[(i // 7) % len(SUB)]}"
    else:
        folder = f"30 Bereiche/{AREAS[(i // 11) % len(AREAS)]}/{i // 500}"
    notes.append((uid(i), title, f"{folder}/{slug(title)}.md", c))
tasks = []
for i in range(n_tasks):
    c = CLIENTS[i % len(CLIENTS)]
    title = f"Task {word().capitalize()} {i}"
    tasks.append((uid(i, "task"), title, f"20 Kunden/{slug(c)}/Aufgaben/{slug(title)}.md", c))
targets = notes + tasks

def link_for():
    tid, title, path, _ = R.choice(targets)
    x = R.random()
    if x < 0.6:
        return f"[[{title}]]"
    if x < 0.8:
        return f"[[{path[:-3]}]]"
    if x < 0.9:
        return f"[[{title}#Ziele|{title}]]"
    return f"[[Fehlende Notiz {R.randint(0, 999999)}]]"

def write(rel, content):
    p = os.path.join(a.out, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        f.write(content)

def body(size, links):
    parts = []
    total = 0
    while total < size:
        r = R.random()
        if r < 0.12:
            t = f"## {sentence(3)[:-1]}"
        elif r < 0.30:
            t = "\n".join(f"- {sentence(R.randint(4, 10))}" for _ in range(R.randint(2, 6)))
        else:
            t = paragraph()
        parts.append(t)
        total += len(t) + 2
    for _ in range(links):
        j = R.randrange(len(parts))
        parts[j] += " Siehe " + link_for() + "."
    return "\n\n".join(parts)

os.makedirs(a.out, exist_ok=True)
total_bytes = 0
for i, (nid, title, rel, c) in enumerate(notes):
    size = R.choice([1500, 3000, 4500, 6000, 6000, 8000, 12000, 30000])
    tags = R.sample(["wissen", "kunde", "methode", "ki", "prozess", "meeting", "idee"], 2)
    fm = f"---\nid: {nid}\ntitle: {json.dumps(title, ensure_ascii=False)}\ntype: note\nclient: {json.dumps(c, ensure_ascii=False)}\ntags: [{', '.join(tags)}]\n---\n"
    s = fm + f"# {title}\n\n" + body(size, R.randint(3, 8)) + "\n\n## Ziele\n\n- [ ] Offener Punkt\n- [x] Erledigt\n"
    total_bytes += len(s.encode())
    write(rel, s)

statuses = ["backlog", "todo", "in_progress", "review", "done"]
for i, (tid, title, rel, c) in enumerate(tasks):
    due = f"2026-{(i % 12) + 1:02d}-{(i % 27) + 1:02d}"
    rels = []
    if i > 0 and R.random() < 0.3:
        rels.append(("blocked_by", tasks[R.randrange(i)][1]))
    if i > 10 and R.random() < 0.3:
        rels.append(("parent", tasks[R.randrange(i)][1]))
    rel_yaml = "".join(f"\n- type: {k}\n  target: {json.dumps(t, ensure_ascii=False)}" for k, t in rels)
    fm = (f"---\nid: {tid}\ntitle: {json.dumps(title)}\ntype: task\nclient: {json.dumps(c, ensure_ascii=False)}\nproject: {AREAS[i % len(AREAS)]}\n"
          f"status: {statuses[i % 5]}\npriority_score: {R.randint(1, 99)}\ndue_date: {due}\nduration_minutes: {R.choice([30, 60, 120, 480])}\n"
          + (f"relations:{rel_yaml}\n" if rels else "") + "---\n")
    s = fm + f"# {title}\n\n{sentence()} " + link_for() + "\n\n- [ ] Schritt 1\n- [ ] Schritt 2\n- [x] Schritt 0\n"
    write(rel, s)
    total_bytes += len(s.encode())

db = ("---\nid: db-leads\ntitle: Leads\ntype: database\nsource:\n  folder: db/leads\nproperties:\n"
      "- key: status\n  name: Stage\n  type: select\n  options: [Lead, Proposal, Negotiation, Won, Lost]\n"
      "- key: value\n  name: Value\n  type: number\n  format: euro\n- key: probability\n  name: Probability\n  type: number\n"
      "- key: weighted\n  name: Weighted\n  type: formula\n  formula: value * probability / 100\n"
      "- key: due_date\n  name: Close date\n  type: date\nviews:\n- name: Table\n  kind: table\n- name: Pipeline\n  kind: board\n  group_by: status\n---\n# Leads\n")
write("db/Leads.md", db)
for i in range(n_rows):
    s = (f"---\nid: {uid(i, 'row')}\ntitle: \"Lead {i}\"\ntype: note\nstatus: {['Lead', 'Proposal', 'Negotiation', 'Won', 'Lost'][i % 5]}\n"
         f"value: {R.randint(1000, 90000)}\nprobability: {R.randint(5, 95)}\ndue_date: 2026-{(i % 12) + 1:02d}-15\n---\n{sentence()}\n")
    write(f"db/leads/lead-{i}.md", s)

for k in range(n_canvases):
    nodes, edges = [], []
    for j in range(40):
        x, y = (j % 8) * 340, (j // 8) * 200
        if j % 2 == 0:
            t = R.choice(targets)
            nodes.append({"id": f"c{j}", "type": "node_card", "node_ref": t[0], "x": x, "y": y, "width": 300, "height": 120})
        elif j % 4 == 1:
            t = R.choice(notes)
            nodes.append({"id": f"c{j}", "type": "file", "file": t[2], "x": x, "y": y, "width": 300, "height": 120})
        else:
            nodes.append({"id": f"c{j}", "type": "sticky", "text": sentence(4), "x": x, "y": y, "width": 200, "height": 120})
        if j:
            edges.append({"id": f"e{j}", "fromNode": f"c{j-1}", "toNode": f"c{j}"})
    cv = {"version": "1.0", "id": uid(k, "canvas"), "title": f"Board {k}", "client": CLIENTS[k % len(CLIENTS)], "nodes": nodes, "edges": edges}
    write(f"40 Boards/board-{k}.canvas.json", json.dumps(cv, ensure_ascii=False, indent=1))

for k in range(a.large):
    size = R.choice([200_000, 400_000, 600_000])
    s = f"---\nid: {uid(k, 'big')}\ntitle: \"Grosses Dokument {k}\"\ntype: note\n---\n" + body(size, 20)
    write(f"90 Archiv/gross-{k}.md", s)
lines = []
for ln in range(5000):
    if ln % 50 == 0:
        lines.append(f"## Abschnitt {ln // 50}")
    elif ln % 7 == 0:
        lines.append(f"- [ ] Punkt {ln} mit {link_for()}")
    else:
        lines.append(f"Zeile {ln}: {sentence(R.randint(8, 14))}")
write("90 Archiv/fuenftausend-zeilen.md", "---\nid: n-5000lines\ntitle: \"Fuenftausend Zeilen\"\ntype: note\n---\n" + "\n".join(lines) + "\n")

manifest = {
    "files": a.n, "notes": n_notes, "tasks": n_tasks, "rows": n_rows, "canvases": n_canvases,
    "large": a.large, "note_bytes": total_bytes, "seed": a.seed, "database": "Leads",
}
with open(os.path.join(a.out, ".bench-manifest.json"), "w") as f:
    json.dump(manifest, f)
print(json.dumps(manifest))
