// --- guide --- the words of the welcome guide in English and German.
// Inline code is written in backticks and rendered by Guide.tsx. Placeholders:
// {mod} = Cmd or Ctrl key label, {fileManager} = Finder or Explorer,
// {keychain} = where secrets live, with its preposition (state.ts).
// Keep both languages in step: state.test.ts checks that every key and list
// has the same shape in both. Docs: docs/onboarding.md § Welcome guide.

export type Lang = "en" | "de";
export type StepId = "whatsnew" | "profile" | "places" | "files" | "obsidian" | "sync" | "workspaces";

/** The release the "What's new" step describes. Bump it with each release that changes the list. */
export const WHATS_NEW_VERSION = "0.2.0";

export interface Item {
  term: string;
  text: string;
}

export interface GuideCopy {
  lang: string;
  steps: Record<StepId, string>;
  next: string;
  back: string;
  skip: string;
  done: string;
  start: string;
  tour: string;
  close: string;
  whatsnew: { title: string; lead: string; items: Item[] };
  profile: { title: string; lead: string; name: string; nameHint: string; language: string; local: Item[] };
  places: {
    title: string;
    lead: string;
    vault: Item;
    device: Item;
    app: Item;
    reveal: string;
    unknownPath: string;
  };
  files: { title: string; lead: string; rows: Item[]; backup: string };
  obsidian: { title: string; lead: string; steps: Item[]; plugins: string; action: string };
  sync: { title: string; lead: string; ways: Item[]; oneWay: string; action: string };
  workspaces: { title: string; lead: string; rows: (Item & { screen: Screen })[]; command: string; reopen: string; setup: string };
}

export type Screen = "today" | "knowledge" | "work" | "canvas" | "calendar" | "agents";

export const COPY: Record<Lang, GuideCopy> = {
  en: {
    lang: "English",
    steps: { whatsnew: "What's new", profile: "Profile", places: "Your vault", files: "What goes where", obsidian: "From Obsidian", sync: "Sync", workspaces: "Workspaces" },
    next: "Next",
    back: "Back",
    skip: "Skip guide",
    done: "Done",
    start: "Start working",
    tour: "Take the tour",
    close: "Close",
    whatsnew: {
      title: `New in ${WHATS_NEW_VERSION}`,
      lead: "What changed since the last version you opened.",
      items: [
        { term: "Existing vaults", text: "Open an Obsidian vault or any Markdown folder where it is. A compatibility check runs first, notes stay byte for byte, and links to files, Mermaid diagrams and drawings work." },
        { term: "Work across devices", text: "Kanban columns, saved views and weekly reviews are stored in the vault, so they arrive on every device that syncs it." },
        { term: "Mermaid on the canvas", text: "Paste a Mermaid flowchart to get editable shapes, or export a board as a `.mmd` file." },
        { term: "This guide", text: "In English and German. Open it again at any time with Guide in the top bar." },
        { term: "Under the hood", text: "Newer Tauri, Vite and encryption libraries. Existing encrypted sync stores keep working unchanged." },
      ],
    },
    profile: {
      title: "Your local profile",
      lead: "There is no online account. Your profile is kept in the app settings on this computer and is never sent anywhere.",
      name: "Your name",
      nameHint: "Shown as the author of new stickies, comments and reactions.",
      language: "Language of this guide",
      local: [
        { term: "Local first", text: "Notes, boards and tasks stay in your vault folder on this device. UnboundSlate has no server and no telemetry." },
        { term: "Only what you set up", text: "Data leaves this computer only through what you turn on yourself: a sync (cloud folder, GitHub or encrypted sync), Google Calendar, an AI agent you connect, or the one-time download of the optional semantic search model." },
      ],
    },
    places: {
      title: "Your work lives in a folder",
      lead: "UnboundSlate keeps everything you write as ordinary files in one folder, the vault. Any editor can open them, and you back them up or sync them like any other folder.",
      vault: { term: "The vault (yours)", text: "Notes, boards, tasks, PDFs and images, plus the hidden folder `.unboundslate/` with settings that belong to this vault. This is the folder you back up and sync." },
      device: { term: "This device only", text: "The search index and the write lock. The app rebuilds them when they are missing, and they are never synced." },
      app: { term: "App settings", text: "Recent vaults, your name and the theme. Passwords, tokens and sync keys are kept in {keychain}, never in the vault." },
      reveal: "Show the vault in {fileManager}",
      unknownPath: "shown in Settings → Vault",
    },
    files: {
      title: "What goes where",
      lead: "Every feature writes a plain, documented file. Nothing is hidden in a database.",
      rows: [
        { term: "Notes", text: "Markdown files (`.md`) in any folder. Properties are the YAML at the top of a note." },
        { term: "Whiteboards", text: "`.canvas.json` files in the open JSON Canvas format, next to your notes." },
        { term: "Tasks", text: "One Markdown note per task, with status and due date as properties, in the folder your conventions name (Settings → Conventions). Checkboxes in meeting notes can count as tasks too." },
        { term: "Kanban and views", text: "Columns and their order in `.unboundslate/work-board.json`, saved filters in `.unboundslate/views/`." },
        { term: "Agent changes", text: "Every change an agent makes is logged in `.unboundslate/agent-log.jsonl` and can be undone. Deleted files go to `.unboundslate/trash/`." },
      ],
      backup: "When you copy, move or back up the vault, include hidden files, so `.unboundslate/` comes along.",
    },
    obsidian: {
      title: "Coming from Obsidian",
      lead: "UnboundSlate opens your Obsidian vault in place. You do not import or convert anything, and Obsidian can keep using the same folder.",
      steps: [
        { term: "1  Make a copy first", text: "For the first look, use a copy of the vault or make sure a backup exists." },
        { term: "2  Choose the folder", text: "Settings → Vault → Open another folder…, then the folder that contains `.obsidian`." },
        { term: "3  Check compatibility", text: "Before anything opens, the check lists links, plugins, queries and drawings, and what needs your attention." },
        { term: "4  Open it", text: "Notes keep their bytes and folders. UnboundSlate only adds `.unboundslate/`. Wiki links, embeds, properties and Mermaid work as before." },
      ],
      plugins: "Obsidian plugins do not run here. If you rely on Dataview, Tasks queries or Excalidraw, try those workflows one by one. Excalidraw drawings can become editable whiteboards.",
      action: "Open an Obsidian vault…",
    },
    sync: {
      title: "Using the vault on several devices",
      lead: "There are three ways. All of them sync the vault folder; the search index stays on each device.",
      ways: [
        { term: "Cloud folder (simplest)", text: "Keep the vault in iCloud Drive, Google Drive, OneDrive or Dropbox. The app recognises the folder. Make the whole folder available offline, including hidden files. If two devices change the same file offline, you get a conflict copy; Settings → Vault health finds them." },
        { term: "GitHub", text: "Settings → Sync → GitHub turns the vault into a Git repository with a full history. Good if you want versions and already use Git." },
        { term: "Encrypted sync", text: "Settings → Sync → Sync across devices stores sealed blobs in a folder, WebDAV, S3 or a Git repository. Changes from two devices are merged, and real conflicts keep both versions. Save the recovery key in a password manager." },
      ],
      oneWay: "Use one way per vault. Two sync methods on the same folder fight over the same files.",
      action: "Open sync settings",
    },
    workspaces: {
      title: "The workspaces",
      lead: "Today, Work, Knowledge, Canvas and Calendar are in the top bar; Agents is under Settings. They all read and write the same vault.",
      rows: [
        { term: "Today", text: "What is due, what you planned and what changed.", screen: "today" },
        { term: "Knowledge", text: "Notes with links, backlinks, properties, outline and graph. Each note opens as a page, as a canvas or as Markdown.", screen: "knowledge" },
        { term: "Work", text: "Tasks as a Kanban board, planning, outline, Gantt, table or matrix. Drag cards between columns; edit columns on the board.", screen: "work" },
        { term: "Canvas", text: "The whiteboard: stickies, shapes, connectors, frames, workshops with timer and voting. Export as PNG, SVG, PDF or Mermaid.", screen: "canvas" },
        { term: "Calendar", text: "Your week with meeting notes. Connect Google Calendar under Settings → Calendar.", screen: "calendar" },
        { term: "Agents", text: "AI agents read and write the vault through the built-in MCP server, with preview, log and undo.", screen: "agents" },
      ],
      command: "Everything else is in the command line at the bottom ({mod}+K): search, quick capture and commands.",
      reopen: "This guide stays available under Guide in the top bar.",
      setup: "Run the setup again (choose or create a vault)",
    },
  },
  de: {
    lang: "Deutsch",
    steps: { whatsnew: "Neu", profile: "Profil", places: "Dein Vault", files: "Was liegt wo", obsidian: "Von Obsidian", sync: "Sync", workspaces: "Bereiche" },
    next: "Weiter",
    back: "Zurück",
    skip: "Anleitung überspringen",
    done: "Fertig",
    start: "Loslegen",
    tour: "Rundgang starten",
    close: "Schließen",
    whatsnew: {
      title: `Neu in ${WHATS_NEW_VERSION}`,
      lead: "Was sich seit der zuletzt geöffneten Version geändert hat.",
      items: [
        { term: "Bestehende Vaults", text: "Öffne einen Obsidian-Vault oder einen beliebigen Markdown-Ordner direkt an seinem Ort. Vorher läuft eine Kompatibilitätsprüfung, Notizen bleiben bytegenau, und Dateilinks, Mermaid-Diagramme und Zeichnungen funktionieren." },
        { term: "Arbeit auf allen Geräten", text: "Kanban-Spalten, gespeicherte Ansichten und Wochenreviews liegen im Vault und kommen so auf jedem Gerät an, das ihn synchronisiert." },
        { term: "Mermaid im Canvas", text: "Füge ein Mermaid-Flussdiagramm ein und erhalte bearbeitbare Formen, oder exportiere ein Board als `.mmd`-Datei." },
        { term: "Diese Anleitung", text: "Auf Englisch und Deutsch. Du öffnest sie jederzeit wieder über Anleitung in der oberen Leiste." },
        { term: "Unter der Haube", text: "Neuere Versionen von Tauri, Vite und den Verschlüsselungsbibliotheken. Bestehende verschlüsselte Sync-Speicher funktionieren unverändert weiter." },
      ],
    },
    profile: {
      title: "Dein lokales Profil",
      lead: "Es gibt kein Online-Konto. Dein Profil liegt in den App-Einstellungen auf diesem Computer und wird nirgendwohin gesendet.",
      name: "Dein Name",
      nameHint: "Erscheint als Autor neuer Haftnotizen, Kommentare und Reaktionen.",
      language: "Sprache dieser Anleitung",
      local: [
        { term: "Local first", text: "Notizen, Boards und Aufgaben bleiben in deinem Vault-Ordner auf diesem Gerät. UnboundSlate hat keinen Server und keine Telemetrie." },
        { term: "Nur was du einrichtest", text: "Daten verlassen diesen Computer nur über das, was du selbst einschaltest: einen Sync (Cloud-Ordner, GitHub oder verschlüsselter Sync), Google Kalender, einen KI-Agenten, den du verbindest, oder den einmaligen Download des optionalen Suchmodells für die Bedeutungssuche." },
      ],
    },
    places: {
      title: "Deine Arbeit liegt in einem Ordner",
      lead: "UnboundSlate speichert alles, was du schreibst, als normale Dateien in einem Ordner, dem Vault. Jeder Editor kann sie öffnen, und du sicherst oder synchronisierst sie wie jeden anderen Ordner.",
      vault: { term: "Der Vault (deiner)", text: "Notizen, Boards, Aufgaben, PDFs und Bilder, dazu der versteckte Ordner `.unboundslate/` mit Einstellungen, die zu diesem Vault gehören. Diesen Ordner sicherst und synchronisierst du." },
      device: { term: "Nur auf diesem Gerät", text: "Der Suchindex und die Schreibsperre. Die App baut sie neu auf, wenn sie fehlen, und sie werden nie synchronisiert." },
      app: { term: "App-Einstellungen", text: "Zuletzt geöffnete Vaults, dein Name und das Farbschema. Passwörter, Tokens und Sync-Schlüssel liegen {keychain}, nie im Vault." },
      reveal: "Vault im {fileManager} zeigen",
      unknownPath: "steht unter Settings → Vault",
    },
    files: {
      title: "Was liegt wo",
      lead: "Jede Funktion schreibt eine einfache, dokumentierte Datei. Nichts verschwindet in einer Datenbank.",
      rows: [
        { term: "Notizen", text: "Markdown-Dateien (`.md`) in beliebigen Ordnern. Eigenschaften sind das YAML am Anfang einer Notiz." },
        { term: "Whiteboards", text: "`.canvas.json`-Dateien im offenen Format JSON Canvas, neben deinen Notizen." },
        { term: "Aufgaben", text: "Eine Markdown-Notiz pro Aufgabe, mit Status und Fälligkeit als Eigenschaften, in dem Ordner, den deine Konventionen festlegen (Settings → Konventionen). Checkboxen in Besprechungsnotizen können ebenfalls als Aufgaben zählen." },
        { term: "Kanban und Ansichten", text: "Spalten und ihre Reihenfolge in `.unboundslate/work-board.json`, gespeicherte Filter in `.unboundslate/views/`." },
        { term: "Änderungen durch Agenten", text: "Jede Änderung eines Agenten wird in `.unboundslate/agent-log.jsonl` protokolliert und lässt sich rückgängig machen. Gelöschte Dateien landen in `.unboundslate/trash/`." },
      ],
      backup: "Wenn du den Vault kopierst, verschiebst oder sicherst, nimm versteckte Dateien mit, damit `.unboundslate/` dabei ist.",
    },
    obsidian: {
      title: "Von Obsidian umsteigen",
      lead: "UnboundSlate öffnet deinen Obsidian-Vault direkt an seinem Ort. Nichts wird importiert oder umgewandelt, und Obsidian kann denselben Ordner weiter benutzen.",
      steps: [
        { term: "1  Erst eine Kopie", text: "Nimm für den ersten Blick eine Kopie des Vaults oder stell sicher, dass eine Sicherung existiert." },
        { term: "2  Ordner wählen", text: "Settings → Vault → Open another folder…, dann den Ordner, der `.obsidian` enthält." },
        { term: "3  Kompatibilität prüfen", text: "Bevor etwas geöffnet wird, listet die Prüfung Links, Plugins, Abfragen und Zeichnungen auf, und was du dir ansehen solltest." },
        { term: "4  Öffnen", text: "Notizen behalten ihre Bytes und Ordner. UnboundSlate legt nur `.unboundslate/` an. Wiki-Links, Einbettungen, Eigenschaften und Mermaid funktionieren wie gewohnt." },
      ],
      plugins: "Obsidian-Plugins laufen hier nicht. Wenn du auf Dataview, Tasks-Abfragen oder Excalidraw angewiesen bist, probiere diese Abläufe einzeln aus. Excalidraw-Zeichnungen lassen sich in bearbeitbare Whiteboards umwandeln.",
      action: "Obsidian-Vault öffnen…",
    },
    sync: {
      title: "Den Vault auf mehreren Geräten nutzen",
      lead: "Es gibt drei Wege. Alle synchronisieren den Vault-Ordner; der Suchindex bleibt auf jedem Gerät für sich.",
      ways: [
        { term: "Cloud-Ordner (am einfachsten)", text: "Lege den Vault in iCloud Drive, Google Drive, OneDrive oder Dropbox. Die App erkennt den Ordner. Halte den ganzen Ordner offline verfügbar, auch versteckte Dateien. Ändern zwei Geräte dieselbe Datei offline, entsteht eine Konfliktkopie; Settings → Vault health findet sie." },
        { term: "GitHub", text: "Settings → Sync → GitHub macht den Vault zu einem Git-Repository mit vollständiger Historie. Gut, wenn du Versionen willst und Git schon nutzt." },
        { term: "Verschlüsselter Sync", text: "Settings → Sync → Sync across devices speichert versiegelte Daten in einem Ordner, per WebDAV, in S3 oder in einem Git-Repository. Änderungen von zwei Geräten werden zusammengeführt, echte Konflikte behalten beide Fassungen. Bewahre den Wiederherstellungsschlüssel in einem Passwortmanager auf." },
      ],
      oneWay: "Nutze einen Weg pro Vault. Zwei Sync-Methoden auf demselben Ordner kommen sich bei denselben Dateien in die Quere.",
      action: "Sync-Einstellungen öffnen",
    },
    workspaces: {
      title: "Die Bereiche",
      lead: "Today, Work, Knowledge, Canvas und Calendar stehen in der oberen Leiste, Agents unter Settings. Alle lesen und schreiben denselben Vault.",
      rows: [
        { term: "Today", text: "Was fällig ist, was du geplant hast und was sich geändert hat.", screen: "today" },
        { term: "Knowledge", text: "Notizen mit Links, Rückverweisen, Eigenschaften, Gliederung und Graph. Jede Notiz öffnet sich als Seite, als Canvas oder als Markdown.", screen: "knowledge" },
        { term: "Work", text: "Aufgaben als Kanban-Board, Planung, Gliederung, Gantt, Tabelle oder Matrix. Ziehe Karten zwischen Spalten; Spalten bearbeitest du direkt am Board.", screen: "work" },
        { term: "Canvas", text: "Das Whiteboard: Haftnotizen, Formen, Verbindungen, Rahmen, Workshops mit Timer und Abstimmung. Export als PNG, SVG, PDF oder Mermaid.", screen: "canvas" },
        { term: "Calendar", text: "Deine Woche mit Besprechungsnotizen. Google Kalender verbindest du unter Settings → Calendar.", screen: "calendar" },
        { term: "Agents", text: "KI-Agenten lesen und schreiben den Vault über den eingebauten MCP-Server, mit Vorschau, Protokoll und Rückgängig.", screen: "agents" },
      ],
      command: "Alles andere findest du in der Befehlszeile unten ({mod}+K): Suche, schnelles Erfassen und Befehle.",
      reopen: "Diese Anleitung bleibt über Anleitung in der oberen Leiste erreichbar.",
      setup: "Einrichtung erneut starten (Vault wählen oder anlegen)",
    },
  },
};

/** The steps of the full tour, in order. */
export const TOUR: StepId[] = ["profile", "places", "files", "obsidian", "sync", "workspaces"];
