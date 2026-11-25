# Detailliertes Lastenheft v2: **UnboundSlate** – AI-First Knowledge, Canvas & Project OS

## 1. Vision, Systemarchitektur & Datenmodell („Everything is a Node“)

**UnboundSlate** ist eine lokale, modulare Arbeitsumgebung für Gründer, Wissensarbeiter und **AI-First-Unternehmen**, die **persönliches & agentenfähiges Wissensmanagement** (Obsidian, OneNote, Confluence), **visuelles System- & Workshop-Design** (Mural), **agile Multi-Client-Projektplanung** (Jira, Linear, Trello, GitHub Issues) und **echtzeitfähiges Zeitmanagement** (Google Kalender) ohne Funktionskompromisse in einer nativen Desktop- und Mobile-App vereint.

Das Kernprinzip lautet: **Menschliche visuelle Arbeitsweise (Skizzen, PDF-Markierungen, Whiteboards) trifft auf 100 % strukturierte, maschinenlesbare Kontextdaten für KI-Agenten.**

### 1.1 Primäres Speicherformat (Local-First & Zero Lock-In)
* **Dokumente & Aufgaben (`.md`):** Standardisiertes CommonMark/Markdown mit strikt typisiertem YAML-Frontmatter (`id`, `title`, `type`, `client`, `project`, `status`, `priority_score`, `due_date`, `duration_minutes`, `gcal_event_id`, `github_issue_url`, `tags`, `relations`, `block_ids`).
* **Whiteboard-Boards & Diagramme (`.canvas.json`):** Offenes JSON-Schema mit Vektor-, Koordinaten- und Referenzdaten auf bestehende Markdown-Nodes sowie automatischer semantischer Topologie- und Mermaid-Repräsentation.
* **Binärdaten, PDFs & Handschrift (`/assets`):** Lokaler Asset-Ordner für PDFs, Bilder, Audio-Dateien und nicht-destruktive Vektor-Overlays (SVG/JSON) für Markierungen und Freihand-Notizen.

### 1.2 Single Source of Truth (Multi-View-Engine)
Ein Objekt existiert physisch nur einmal im Dateisystem, kann aber gleichzeitig in beliebig vielen Ansichten geöffnet und bearbeitet werden. Wird der Status einer Karte auf einem Whiteboard von *In Progress* auf *Done* geändert, aktualisieren sich im selben Millisekunden-Takt das Kanban-Board, das YAML-Frontmatter der `.md`-Datei, das verknüpfte GitHub-Issue und der zugehörige Time-Block im Kalender.

### 1.3 Agent-Native Schnittstellen (MCP-Server & REST/CLI)
* **Eingebauter MCP-Server (Model Context Protocol):** UnboundSlate stellt den gesamten lokalen Workspace über einen lokalen MCP-Server (stdio & SSE) sowie eine lokale REST-API/CLI bereit.
* **Direkter Agenten-Zugriff:** KI-Agenten (Claude Code, Cursor, Windsurf, n8n, eigene Python-/Rust-Agenten) können über standardisierte Tools (`search_nodes`, `get_node_context`, `get_canvas_topology`, `get_pdf_highlights`, `upsert_task`, `list_client_priorities`) direkt auf Notizen, Workshop-Diagramme, PDF-Markierungen und Kunden-Backlogs zugreifen.

### 1.4 Sync & Konfliktauflösung
* **CRDT-Sync-Engine:** Einsatz von Conflict-Free Replicated Data Types (Automerge / Loro) für verzögerungsfreie Multi-Device-Synchronisation (macOS ↔ Windows/Linux ↔ iOS/Android).
* **Flexible Sync-Backends:** Unterstützung für Ende-zu-Ende-verschlüsselten Cloud-Sync, WebDAV, S3, Git oder einen selbstgehosteten Sync-Server.

---

## 2. Detaillierte Epics, Features & User Stories

### Epic 1: Agent-Native Wissensdatenbank, Outliner, Handschrift & PDF-Annotation (Obsidian + OneNote + Confluence)

#### E1.1 Hybrider Block- & Markdown-Editor
* **Funktionsumfang:** WYSIWYG-Live-Preview ohne störende Syntax-Zeichen im Lesefluss, bei gleichzeitig voller Markdown-Kompatibilität.
* **Block-Referenzen & Transklusion:** Jeder Absatz, jede Liste und jeder Code-Block besitzt eine eigene Block-ID (`^block-id`). Inhalte lassen sich über `![[Notiz#^block-id]]` in andere Seiten oder Whiteboards live einbetten – Änderungen wirken sich überall synchron aus.
* **Struktur-Elemente:** Callout-Boxen, einklappbare Outliner-Listen (Workflowy-/Logseq-Stil), LaTeX-Formeln, Syntax-Highlighting für 150+ Programmiersprachen sowie eingebettete Live-Datenbank-Queries (Dataview-Äquivalent mit visueller Filter-UI).
* **User Story:** *Als Gründer möchte ich Architektur-Bausteine aus einer Kunden-Spezifikation direkt in ein Angebot oder einen Agenten-Prompt-Kontext einbetten, ohne doppelte Kopien pflegen zu müssen.*

#### E1.2 Bi-direktionale Verlinkung, Knowledge Graph & Semantische Suche
* **Funktionsumfang:** Wiki-Links (`[[Seitenname]]`) mit Autovervollständigung, automatische Erkennung nicht verlinkter Erwähnungen (*Unlinked Mentions*) und Ein-Klick-Verknüpfung.
* **Knowledge Graph:** Interaktiver lokaler und globaler Graph mit Physik-Simulation, Farbkodierung und Filterung nach `client`, `tag` oder `status`, Zeitraffer-Modus und Pfadsuche zwischen Konzepten.
* **Semantische & Volltext-Suche:** Instant-Suche (< 50 ms bei 50.000+ Dateien via SQLite FTS5) kombiniert mit lokalem Vektor-Index (`sqlite-vec`) für semantische Agenten- und Nutzerabfragen.

#### E1.3 PDF- & Bild-Annotation mit automatischer LLM-Highlight-Extraktion (OneNote-Parität+)
* **Schnelles Drag & Drop & Non-Destructive Overlay:** Kunden-PDFs (Lastenhefte, Verträge, Diagramme) und Screenshots lassen sich per Drag & Drop in jede Notiz ziehen. Mit einem digitalen **Textmarker**, Stift oder Text-Callout können Passagen direkt auf dem PDF/Bild markiert und kommentiert werden – gespeichert als separater Vektor-Layer ohne das Original-PDF zu verändern.
* **Automatische Highlight- & OCR-Extraktion für LLMs:** Die Rust-Engine extrahiert alle mit dem Textmarker hervorgehobenen Textpassagen sowie handschriftliche Randnotizen (via OCR) automatisch in einen strukturierten Markdown-Abschnitt (`## Extracted Highlights & Annotations`), sodass KI-Agenten sofort erkennen, welche Stellen in einem 100-seitigen Dokument entscheidend sind.
* **Freies Notizbuch & Handschrift:** Unterstützung der klassischen OneNote-Hierarchie (**Notizbuch → Abschnittsgruppe → Abschnitt → Seite → Unterseite**) parallel zu Ordnern/Tags, freie Text-Container überall auf der Seite, Apple Pencil / Surface Pen Support (< 10 ms Latenz) und zeitstempel-synchronisierte Audio-Aufnahmen.
* **User Story:** *Als Berater möchte ich im Kundengespräch ein PDF markieren und handschriftlich kommentieren, sodass mein KI-Agent direkt danach alle gelb markierten Anforderungen als strukturierte User Stories auslesen kann.*

#### E1.4 Team-Wiki & Governance (Confluence-Parität)
* **Funktionsumfang:** Geteilte Team-Spaces mit granularen Rollen und Rechten, Inline-Kommentaren, Versionshistorie mit visuellem Diff-Vergleich, Seiten-Status (*Entwurf*, *In Prüfung*, *Verifiziert*) und globalen Vorlagen mit dynamischen Platzhaltern (`{{date}}`, `{{client}}`, `{{assignee}}`).

---

### Epic 2: Endloses visuelles Whiteboard & LLM-lesbare Diagramme (Mural-Parität+)

#### E2.1 Dual-Mode-Seiten (Nahtloser Wechsel Doc ↔ Canvas)
* **Funktionsumfang:** Jede Seite besitzt einen 1-Klick-Umschalter zwischen **Dokument-Modus** (linearer Textfluss) und **Edgeless-Canvas-Modus** (unendliche 2D-Arbeitsfläche) auf demselben Datenbestand.
* **Bidirektionale Synchronisation:** Überschriften und Blöcke aus dem Dokument erscheinen auf dem Canvas als Karten/Frames; neue Karten auf dem Canvas können per Klick in die lineare Dokumentstruktur überführt werden.

#### E2.2 Workshop-, Datenstrom- & Architektur-Werkzeuge
* **Sticky Notes & Clustering:** Haftnotizen in verschiedenen Farben/Größen mit Autor-Anzeige, Emoji-Reaktionen, Tagging und automatischem Clustering nach Farbe, Tag oder Frame.
* **Intelligente Konnektoren & Flowcharts:** Magnetische Ankerpunkte an allen Objekten, gerichtete und beschriftete Datenfluss-Pfeile (`--[Webhook JSON]-->`), Systemarchitektur-Shapes und schnelle Mindmap-Tastenkürzel (`Tab` für Kind-Knoten, `Enter` für Geschwister-Knoten).
* **Facilitation & Moderation (Mural-Kernfunktionen):**
  * **Frames & Outline-Navigation:** Benannte Bereiche als Präsentationsfolien inklusive *Follow-Me-Modus*.
  * **Timer & Voting:** Eingebauter Countdown-Timer und anonyme Abstimmungsrunden mit automatischer Auswertung.
  * **Private Mode:** Verdecktes Brainstorming für Workshops, das vom Moderator gleichzeitig aufgedeckt wird.

#### E2.3 Semantischer Canvas-Graph & Auto-Mermaid-Exporter (AI-First Killer-Feature)
* **Funktionsumfang:** Im Gegensatz zu herkömmlichen Whiteboards (die für LLMs unleserliche Pixel- oder Koordinatenwüsten sind) berechnet UnboundSlate für jedes `.canvas.json` live eine **semantische Graph-Topologie**:
  * Welche Sticky Notes und Karten befinden sich innerhalb welches Frames/Clusters?
  * Welche gerichteten Verbindungen (Datenströme, Abhängigkeiten, Prozessschritte) bestehen zwischen den Knoten?
* **Auto-Mermaid & MCP-Export:** Jedes Whiteboard stellt automatisch eine valide **Mermaid.js-Repräsentation** sowie ein strukturiertes Topologie-JSON bereit. Ein KI-Agent kann eine beim Kunden gezeichnete Systemskizze sofort auslesen und in Architektur-Dokumentation, Datenbank-Schemas oder Code übersetzen.

#### E2.4 Live-Objekte auf dem Canvas
* **Funktionsumfang:** Bestehende Notizen, Aufgaben, GitHub-Issues, PDF-Seiten und Web-Previews lassen sich direkt auf das Board ziehen und dort live bearbeiten.

---

### Epic 3: Multi-Client Projektplanung, Kanban & GitHub Integration (Jira + Linear + Trello)

#### E3.1 Multi-Client-Steuerung & Priorisierungs-Engine
* **Kunden-Kontext (`client`):** Jedes Projekt, jede Notiz und jede Aufgabe kann einem Kunden/Mandanten zugeordnet werden. Ein globaler **Client-Switcher** erlaubt den sofortigen Wechsel zwischen der Gesamtübersicht über alle Kunden und einem fokussierten Kunden-Workspace.
* **Intelligente Priorisierung:** Gewichteter `priority_score` berechnet aus Kunden-Tier, Deadline-Nähe, manueller Dringlichkeit und Blockern – dargestellt in einer Cross-Client-Prioritätsmatrix.

#### E3.2 Multi-View-Engine für Aufgaben & Projekte
Dieselbe zugrunde liegende Aufgabenmenge lässt sich ohne Datenverlust in fünf Ansichten darstellen:
1. **Kanban-Board:** Frei konfigurierbare Spalten, horizontale Swimlanes (nach Kunde, Epic oder Assignee), WIP-Limits und Drag-&-Drop-Statuswechsel.
2. **Hierarchische Liste / Outliner:** Verschachtelte Struktur (**Client → Initiative → Epic → Story/Task → Subtask**) mit Fortschrittsbalken, Story-Points/Zeitschätzung und Keyboard-First-Navigation.
3. **Gantt- / Timeline-Ansicht:** Zeitstrahl mit Drag-&-Drop-Daueranpassung, visuellen Abhängigkeits-Pfeilen (*Blocks / Blocked by*), Meilensteinen und kritischem Pfad.
4. **Tabellen- / Datenbank-Ansicht:** Frei definierbare Spaltentypen, Formeln, Rollup-Aggregationen aus Subtasks und gespeicherte Filter-Views.
5. **Tagesfokus („My Day“ / Heute-Ansicht):** Kuratierte Übersicht aus priorisierten Kunden-Tasks, fälligen Items und heutigen Kalenderterminen.

#### E3.3 Bidirektionaler GitHub Issues & PR Sync
* **Funktionsumfang:** Anbindung beliebiger GitHub-Repositories (über GitHub App / PAT).
* **Zwei-Wege-Synchronisation:** GitHub Issues werden als reguläre Markdown-Task-Nodes in den Vault synchronisiert (inkl. Titel, Beschreibung, Labels, Assignee, Milestone und verknüpftem Pull-Request-Status). Statusänderungen im UnboundSlate-Kanban aktualisieren das GitHub Issue in Echtzeit – und Coding-Agenten erhalten über das verknüpfte Markdown-File sofort den kompletten Kunden- und Whiteboard-Kontext zum Issue.

#### E3.4 Schnell-Erfassung (Quick-Capture) & Automatisierungen
* **Globaler Shortcut (`Option + Space` on macOS):** Systemweites Eingabefenster mit Natural Language Processing (z. B. *„API-Konzept finalisieren morgen 10:00 @Kunde:Acme #Architektur !hoch 90m“*).
* **Wiederholungsregeln & No-Code-Trigger:** Kalender- und abschlussbasierte Wiederholungen sowie Trigger-Regeln (z. B. *„Wenn GitHub PR gemerged → Task auf 'Done' setzen“*).

---

### Epic 4: Zeitmanagement & Bidirektionaler Google Calendar Sync

#### E4.1 Echter Zwei-Wege-Sync mit Google Calendar
* **Architektur:** OAuth 2.0 PKCE mit sicherer Token-Speicherung im macOS Keychain, Google Calendar Push-Notifications (Webhooks, < 3 Sekunden Latenz) und Delta-Sync (`syncToken`).
* **Multi-Account- & Multi-Kalender-Support:** Gleichzeitige Einbindung mehrerer Google-Konten (z. B. Agentur-Hauptkalender, Kunden-Kalender, Privat) mit selektiver Kalender-Auswahl.
* **Vollständige Feld-Parität:** Termine, Teilnehmer, Ort, Google-Meet-Links, Erinnerungen und Time-Blocks werden verlustfrei in beide Richtungen synchronisiert, inklusive Offline-Queue und Konfliktauflösung.

#### E4.2 Drag-&-Drop & Smart Time-Blocking
* **Manuelles Time-Blocking:** Aufgaben aus dem Kunden-Backlog oder Kanban-Board lassen sich per Drag & Drop in den Tages-/Wochenkalender ziehen; die Blocklänge entspricht automatisch `duration_minutes`.
* **Agent-gestützte Tagesplanung (Smart Schedule):** Ein Planungs-Assistent analysiert offene Aufgaben, Kunden-Prioritäten, Deadlines und freie Slots in Google Calendar und schlägt automatisch einen optimierten Tagesplan vor, der per Klick bestätigt und in Google Calendar geschrieben wird.

#### E4.3 Meeting-Notizen mit Kalender-Kopplung
* **Funktionsumfang:** Ein Klick auf einen Google-Calendar-Termin öffnet/erstellt eine vorstrukturierte Meeting-Notiz mit Teilnehmerliste, Kunden-Zuordnung und Agenda. Erfasste Checkboxen (`- [ ] ...`) werden automatisch als Aufgaben in das jeweilige Kunden-Board übernommen.

---

## 3. Nicht-funktionale Anforderungen (NFA)

| Bereich | Konkrete Zielvorgabe & Messkriterium |
| :--- | :--- |
| **Performance & Ressourcennutzung** | Kaltstart < 800 ms; Wechsel zwischen Notizen < 30 ms; flüssiges Zoomen/Pannen (60 FPS) auf Whiteboards mit 3.000+ Elementen und in Vaults mit 25.000+ Dateien; RAM-Verbrauch im Leerlauf < 250 MB. |
| **Native macOS-Exzellenz** | Native Apple-Silicon-App (`aarch64-apple-darwin`) via Tauri v2, macOS Keychain Integration, globale Shortcuts, Apple Pencil / Trackpad-Gesten und optionaler iOS/iPadOS-Companion. |
| **Offline-First & Resilienz** | 100 % aller Kernfunktionen arbeiten ohne Internetverbindung; Änderungen an Aufgaben, Notizen und Kalender werden gequeued und bei Reconnect konfliktfrei synchronisiert. |
| **Sicherheit & Datenschutz** | Zero-Knowledge-E2E-Verschlüsselung (AES-256-GCM / XChaCha20) für optionalen Sync; lokale OAuth-Token im System-Keychain; keine Telemetrie ohne Opt-in. |
| **Migration & Interoperabilität** | Verlustfreie Importer für **Obsidian**, **OneNote** (inkl. Handschrift/PDFs), **Mural/Miro**, **Jira/Trello/GitHub** und **ICS-Kalender**. |

---

## 4. Empfohlener Technologie-Stack

* **Core, MCP-Server & Sync-Worker (Rust / Tauri v2):** Dateisystem-Watcher (`notify`), Markdown-/YAML-Parser, PDF-Text-/Highlight-Extraktor (`lopdf` / `pdfium`), Canvas-to-Mermaid-Serializer, Tantivy/SQLite-FTS5-Index, MCP-Server (`rmcp` / JSON-RPC), GitHub-Sync-Worker und Google-Calendar-Sync-Worker.
* **Native Desktop-Shell:** **Tauri v2** (WebKit/Metal auf macOS).
* **Frontend UI (TypeScript + React 19 + Tailwind CSS):**
  * **Hybrid-Editor:** TipTap / ProseMirror mit Markdown-Roundtrip und Block-Transklusion.
  * **Infinite Canvas & PDF-Overlay:** High-Performance 2D-Canvas-Engine (`tldraw` / Custom Canvas) + `pdf.js` mit Vektor-Annotations-Layer.
* **Lokaler Query- & Vektor-Index:** **SQLite** mit FTS5 und `sqlite-vec` über dem reinen Dateisystem.