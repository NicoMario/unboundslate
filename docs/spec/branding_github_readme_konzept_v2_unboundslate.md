# Branding & GitHub README Konzept v2: **UnboundSlate** (AI-First Edition)

## Teil 1: Markenidentität & Positionierung

### 1. Marken-Essenz & Wertversprechen
* **Name:** **UnboundSlate**
* **Kategorie:** AI-First Knowledge, Infinite Canvas & Project OS
* **Core Promise:** Die erste lokale Open-Source-Arbeitsumgebung, die visuelle menschliche Kreativität (Whiteboards, PDF-Markierungen, Handschrift) nahtlos in strukturierten, maschinenlesbaren Kontext für KI-Agenten verwandelt – kombiniert mit Multi-Client-Projektplanung und echtem Zwei-Wege-Google-Kalender-Sync.
* **Positioning Statement:**
  > *„Menschen denken visuell in Skizzen, PDF-Markierungen und Whiteboards – KI-Agenten brauchen sauberes Markdown, Graphen und APIs. UnboundSlate schlägt die Brücke: Jede Notiz, jedes Workshop-Diagramm, jedes markierte Kunden-PDF, jedes GitHub-Issue und jeder Kalenderblock lebt als lokaler Markdown-Node auf deiner Festplatte und steht deinen Agenten per MCP in Echtzeit zur Verfügung.“*

### 2. Tonalität & Schlüsselbegriffe
* **Tonalität:** Souverän, technisch präzise, freiheitsliebend (*Local-First, AI-Native, Zero Lock-in, Plain Markdown, Single Source of Truth*).
* **UI-Begriffe:**
  * *Slate* = Arbeitsfläche mit 1-Klick-Umschaltung zwischen *Doc-Mode* und *Canvas-Mode*.
  * *Vault* = Lokaler Workspace-Ordner voller `.md`- und `.canvas.json`-Dateien.
  * *Nodes* = Einheitliche Bausteine (Notiz, Aufgabe, GitHub-Issue, PDF-Highlight, Sticky Note, Kalendertermin).
  * *Client Context* = Mandanten-Filter für Agenturen und Berater mit mehreren Kundenprojekten.

### 3. Visuelle Identität & Design-System
* **Logo-Idee (SVG):** Eine aufgebrochene Schiefertafel (*Slate*), aus der ein leuchtender Vektor-Knoten (*Node*) frei heraustritt – symbolisiert das Ausbrechen aus geschlossenen SaaS-Silos (*Unbound*).
* **Farbpalette:**
  * **Slate Obsidian (Dark Mode Background):** `#0F1117`
  * **Surface Elevated (Cards / Panels):** `#181B24`
  * **Paper Warm (Light Mode Background):** `#FAF9F6`
  * **Electric Cyan (Canvas, Links & MCP Active):** `#38BDF8`
  * **Cobalt Blue (Primary Actions):** `#2563EB`
  * **Amber Highlighter (PDF Highlights & Time-Blocking):** `#F59E0B`
  * **Emerald (Done & Sync Healthy):** `#10B981`
* **Typografie:**
  * **UI & Headings:** `Inter`
  * **Editorial Reading Mode:** `Newsreader`
  * **Code, Frontmatter & Mermaid:** `JetBrains Mono`

### 4. GitHub Repository Setup
* **Repository-Name:** `unboundslate` (`github.com/<dein-handle>/unboundslate`)
* **GitHub „About“-Beschreibung:**
  > AI-First Local Knowledge, Infinite Canvas & Project OS. Replaces Obsidian, OneNote, Mural & Jira — with built-in MCP server, LLM-readable whiteboards, PDF highlight extraction, GitHub Issues & two-way Google Calendar sync.
* **GitHub Topics:**
  `local-first` `ai-agents` `mcp-server` `knowledge-base` `whiteboard` `obsidian-alternative` `onenote` `mural` `kanban` `github-issues` `google-calendar` `markdown` `rust` `tauri`

---

## Teil 2: Kopierfertige `README.md` für GitHub

Kopiere den folgenden Block 1:1 in deine `README.md` im Root-Verzeichnis des Repositories:

````markdown
<div align="center">

# UnboundSlate

**AI-First Knowledge, Infinite Canvas & Project OS.**  
*Humans think in sketches, PDF highlights, and whiteboards. AI agents need structured Markdown and graphs. UnboundSlate unites both — 100% local-first.*

[![License: AGPL v3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](LICENSE)
[![Built with Rust & Tauri](https://img.shields.io/badge/Built%20with-Rust%20%26%20Tauri-orange.svg)](https://tauri.app/)
[![MCP Native](https://img.shields.io/badge/AI-MCP%20Server%20Built--In-38BDF8.svg)](#ai-native-mcp-server)
[![Local-First](https://img.shields.io/badge/Architecture-Local--First-10B981.svg)](#architecture)

[Why UnboundSlate](#-why-unboundslate) • [Core Features](#-core-features) • [AI & MCP](#-ai-native-architecture) • [Comparison](#-replacing-your-fragmented-stack) • [Roadmap](#-roadmap)

</div>

---

## ⚡ Why UnboundSlate?

If you are building an **AI-first company**, running client workshops, or managing complex projects, your workflow is broken across five disconnected silos:
- Your networked knowledge lives in **Obsidian**
- Your PDF annotations & freehand notes live in **OneNote**
- Your client architecture diagrams & brainstorms are trapped as pixels in **Mural / Miro**
- Your sprints, client priorities & issues live in **Jira / Trello / GitHub**
- Your actual execution time lives in **Google Calendar**

Worse: **your AI agents cannot see what you sketched on a whiteboard or highlighted inside a client PDF.**

**UnboundSlate** replaces all five tools with a single native desktop & mobile app built in **Rust & Tauri**, storing everything as plain Markdown & open JSON on your disk — exposed natively to your AI agents via a built-in **Model Context Protocol (MCP) server**.

---

## ✨ Core Features

### 🧠 Agent-Native Knowledge Base & PDF Highlight Extraction *(Obsidian + OneNote)*
- **Hybrid Block & Markdown Editor:** Distraction-free live preview with CommonMark, block transclusions (`![[Note#^block-id]]`), LaTeX, callouts, and typed YAML frontmatter.
- **Bi-Directional Links & Knowledge Graph:** Instant `[[WikiLinks]]`, unlinked mentions, interactive graph filterable by `client` and `tag`, and sub-50ms local full-text + vector search.
- **PDF & Image Annotation → Automatic LLM Extraction:** Drop any client PDF or screenshot onto a page, highlight key passages, and sketch margin notes. UnboundSlate stores non-destructive vector overlays and **automatically extracts all highlighted text & OCR margin notes into structured Markdown** so your AI agents can read them immediately.
- **Freeform Notebooks & Stylus Engine:** Notebook → Section → Page hierarchy alongside folders/tags, low-latency pen input, and timestamp-synced audio recordings.

### 🎨 Dual-Mode Infinite Canvas & LLM-Readable Whiteboards *(Mural Par-Excellence)*
- **1-Click Doc ↔ Canvas Toggle:** Switch any page between a linear document and an infinite 2D whiteboard on the exact same data.
- **Workshop & System Architecture Toolkit:** Smart sticky notes with auto-clustering, directional data-flow connectors, keyboard-driven mindmaps, presentation frames, countdown timers, anonymous voting, and private brainstorming mode.
- **Live Semantic Topology & Auto-Mermaid:** Every whiteboard continuously compiles a semantic JSON graph (clusters, nodes, directional edges) and a live **Mermaid.js** diagram — allowing AI agents to read your client workshop sketches and turn them into specs or code.

### 📋 Multi-Client Project Management & GitHub Sync *(Jira + Linear + Trello)*
- **Multi-Client Switcher & Priority Matrix:** Tag notes, boards, and tasks by `client`. Switch seamlessly between a single client workspace and a cross-client priority overview.
- **5 Views, 1 Dataset:** View the exact same tasks as a **Kanban Board** (with swimlanes & WIP limits), **Hierarchical Outliner** (`Epic → Story → Subtask`), **Gantt Timeline**, **Database Table**, or **My Day** focus list.
- **Two-Way GitHub Issues & PR Sync:** Sync repository issues into local Markdown task nodes with live PR status badges. Moving a card on your Kanban board updates GitHub in real time.
- **Global Quick-Capture (`Option + Space`):** Natural Language Processing parser (`Draft API spec tomorrow 10:00 @Client:Acme #Arch !high 90m`).

### 📅 True Two-Way Google Calendar Sync & Smart Time-Blocking
- **Real-Time Bi-Directional Sync:** OAuth 2.0 PKCE + macOS Keychain security with push webhooks (< 3s latency) across multiple Google accounts and sub-calendars.
- **Drag & Drop + Smart Time-Blocking:** Drag tasks onto your calendar or let the built-in scheduler suggest optimal time-blocks based on client priority scores, deadlines, and free Google Calendar slots.
- **Calendar-Linked Meeting Notes:** One click on any calendar event creates a pre-filled meeting note with attendees, client context, and automatic `- [ ]` action-item extraction.

---

## 🤖 AI-Native Architecture („Everything is a Node“)

```text
my-vault/
├── clients/
│   └── acme-corp/
│       ├── architecture-workshop.md          # Markdown + YAML frontmatter (client, status, gcal_id)
│       └── architecture-workshop.canvas.json # Open canvas schema + live Mermaid topology
├── tasks/
│   └── gh-142-webhook-pipeline.md            # Synced 2-way with GitHub Issues & Kanban
└── assets/
    └── client-rfp.pdf                        # Original PDF + non-destructive highlight layer
```

- **Built-In MCP Server:** Connect Claude Code, Cursor, Windsurf, or n8n directly to UnboundSlate (`search_nodes`, `get_canvas_topology`, `get_pdf_highlights`, `upsert_task`, `list_client_priorities`).
- **Rust Core + SQLite/FTS5/Vec:** Powered by Rust (`Tauri v2`) for instant indexing across 25,000+ files at < 250 MB RAM.
- **CRDT Sync Engine:** Conflict-free multi-device sync via E2E-encrypted cloud, WebDAV, S3, Git, or self-hosted server.

---

## 🔄 Replacing Your Fragmented Stack

| Capability | Legacy Stack | UnboundSlate |
| :--- | :--- | :--- |
| **Networked Notes & Graph** | Obsidian | ✅ Built-in (Plain Markdown + MCP) |
| **PDF Highlights, Handwriting & Audio** | OneNote | ✅ Built-in (Vector Ink + Auto-Highlight Extraction) |
| **Infinite Whiteboard & Workshops** | Mural / Miro | ✅ Built-in (Dual-Mode Canvas + Auto-Mermaid) |
| **Multi-Client Kanban, Gantt & GitHub** | Jira / Trello | ✅ Built-in (5 Views + 2-Way GitHub Sync) |
| **2-Way Google Calendar & Time-Blocking** | Motion / Sunsama | ✅ Native Real-Time Two-Way Sync |
| **AI Agent Readiness** | Fragmented APIs | ✅ Native Local MCP Server + Semantic Graphs |

---

## 🗺️ Roadmap

- [x] **Architecture & v2 Specification** (`lastenheft_unboundslate_v2.md`)
- [ ] **Phase 1 – Rust Core, Node Engine & MCP Server:** File watcher, SQLite/FTS5 index, Markdown/YAML serializer, Obsidian/OneNote importers, and local MCP server.
- [ ] **Phase 2 – Knowledge Base & PDF Highlight Extraction:** Hybrid block editor, knowledge graph, stylus ink layer, and automatic PDF highlight/OCR extractor.
- [ ] **Phase 3 – Multi-Client Tasks & GitHub Sync:** Kanban/Outliner/Gantt/Table views, NLP Quick-Capture, priority matrix, and 2-way GitHub Issues sync.
- [ ] **Phase 4 – Dual-Mode Canvas & Auto-Mermaid:** `Doc ↔ Canvas` toggle, sticky notes, facilitation tools, live task cards, and semantic Mermaid topology exporter.
- [ ] **Phase 5 – Two-Way Google Calendar & Smart Time-Blocking:** Multi-account OAuth2 sync, drag-and-drop time-blocking, and AI schedule suggestions.

---

## 📄 License

Distributed under the **GNU AGPLv3 License** to keep UnboundSlate free, local-first, and open source forever. See `LICENSE` for details.
````