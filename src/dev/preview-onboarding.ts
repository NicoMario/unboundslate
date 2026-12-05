// --- onboarding ---
// Preview mocks for the onboarding and Settings → Vault (development only).
//   preview.html?screen=onboarding                 first launch (step=where|new|open|conventions|extras)
//   preview.html?screen=settings&tab=vault         Settings → Vault (loc=gdrive|local)
//   &clouds=none   no cloud folders on this "Mac"   &missing=1  the configured vault is gone
type Any = Record<string, any>;

const params = new URLSearchParams(location.search);
const HOME = "/Users/alex";
const GD = `${HOME}/Library/CloudStorage/GoogleDrive-alex.morgan@northwind-consulting.example`;
const PICKED = `${GD}/My Drive/Obsidian Vault`;

const gdrive = (account = "alex.morgan@northwind-consulting.example") => ({
  provider: "google_drive",
  name: "Google Drive",
  account,
  root: GD,
  hint: "Synced by Google Drive to your other devices.",
});

function locationOf(path: string): Any | null {
  if (path.includes("/Library/CloudStorage/GoogleDrive-")) return gdrive(/GoogleDrive-([^/]+)/.exec(path)?.[1]);
  if (path.includes("/Library/CloudStorage/OneDrive-")) return { provider: "onedrive", name: "OneDrive", account: /OneDrive-([^/]+)/.exec(path)?.[1] ?? null, root: "", hint: "Synced by OneDrive to your other devices." };
  if (path.includes("/Mobile Documents/")) return { provider: "icloud", name: "iCloud Drive", account: null, root: "", hint: "Synced by iCloud Drive to your other devices." };
  if (path.includes("/Dropbox")) return { provider: "dropbox", name: "Dropbox", account: null, root: "", hint: "Synced by Dropbox to your other devices." };
  return null;
}

export const onboardingPreview = params.get("screen") === "onboarding";

const state = {
  needsOnboarding: onboardingPreview,
  vaultPath: params.get("loc") === "local" ? `${HOME}/Documents/UnboundSlate` : params.get("loc") === "gdrive" ? `${GD}/My Drive/UnboundSlate` : "~/Demo Vault",
  isDemo: !params.get("loc"),
  recent: [`${GD}/My Drive/UnboundSlate`, `${HOME}/Documents/Notes`, `${HOME}/Obsidian/Old vault`, `${HOME}/Library/Application Support/dev.unboundslate.desktop/Demo Vault`],
};

function cacheDir(path: string) {
  return `${HOME}/Library/Caches/dev.unboundslate.desktop/vaults/${path.split("/").pop()}-3f9a1c0e7b2d4a61`;
}

/** Fields of get_app_info that belong to the onboarding. */
export function onboardingInfo(): Any {
  const location = state.isDemo ? null : locationOf(state.vaultPath);
  return {
    vault_path: state.vaultPath,
    vault_name: state.isDemo ? "Demo Vault" : state.vaultPath.split("/").pop(),
    is_demo: state.isDemo,
    needs_onboarding: state.needsOnboarding,
    missing_vault: params.get("missing") ? `${HOME}/Documents/Old Vault` : null,
    location,
    state_dir: cacheDir(state.vaultPath),
    recent_vaults: state.recent,
    stdio_command: `/Applications/UnboundSlate.app/Contents/MacOS/unboundslate mcp --vault "${state.vaultPath}"`,
  };
}

function opened(path: string, demo = false) {
  state.vaultPath = path;
  state.isDemo = demo;
  state.needsOnboarding = false;
  state.recent = [path, ...state.recent.filter((p) => p !== path)].slice(0, 10);
}

// The scan of an Obsidian vault with German conventions (onboarding step 2).
const defaults = {
  version: 1,
  client_fields: ["client"],
  client_types: ["client"],
  client_name_fields: ["name", "title"],
  client_folders: ["clients/{client}/"],
  ignore: ["templates/"],
  placeholders: [],
  statuses: {},
  checkbox_tasks: false,
  write_client_field: "client",
  placement: { client: "clients/{client}", tasks: "clients/{client}/tasks", meetings: "clients/{client}/meetings", notes: "notes", tasks_no_client: "notes", meetings_no_client: "notes" },
  file_names: "slug",
  meeting_file_name: "",
};
const proposal = {
  exists: false,
  current: defaults,
  proposed: {
    ...defaults,
    client_fields: ["kunde", "customer", "client"],
    client_folders: ["Kunden/{client}/"],
    ignore: ["90 Vorlagen/", "_*"],
    statuses: { offen: "todo", "in Arbeit": "in_progress", wartet: "blocked", erledigt: "done" },
    checkbox_tasks: true,
    write_client_field: "kunde",
    placement: { client: "Kunden/{client}", tasks: "Kunden/{client}", meetings: "Kunden/{client}/Meetings", notes: "00 Inbox", tasks_no_client: "00 Inbox", meetings_no_client: "00 Inbox" },
    file_names: "title",
    meeting_file_name: "{date} {title}",
  },
  changes: [],
  evidence: [
    { field: "client_fields", text: "`kunde:` names a client in 41 notes, `customer:` in 6" },
    { field: "client_folders", text: "12 folders below `Kunden/` hold the notes of one client each" },
    { field: "statuses", text: "`status:` uses offen (58), in Arbeit (17), wartet (9), erledigt (112)" },
    { field: "checkbox_tasks", text: "91 open `- [ ]` checkboxes in 34 notes" },
    { field: "ignore", text: "`90 Vorlagen/` contains templates with `{{date}}` placeholders" },
    { field: "file_names", text: "File names are titles with spaces (“Angebot nachfassen.md”), meetings start with a date" },
  ],
  effect: { clients_before: [], clients_after: ["Bäckerei Huber", "Stadtwerke Nord", "Kanzlei Weber", "Autohaus Lindner", "Praxis Dr. Kaya", "Hotel Seeblick", "Elektro Brandt", "Weingut Roth", "Fahrschule Ost", "Café Mira", "Tischlerei Vogt", "Verein TSV 1890"], notes_with_client_before: 0, notes_with_client_after: 214, checkbox_tasks: 91, checkbox_notes: 34, statuses_mapped: 196 },
  examples: {},
};

export function onboardingMock(cmd: string, a: Any): unknown {
  switch (cmd) {
    case "detect_conventions":
      return onboardingPreview ? proposal : undefined;
    case "plugin:dialog|open":
      return params.get("pick") === "none" ? null : PICKED;
    case "onboarding_locations": {
      const suggestions: Any[] = [{ id: "documents", parent: `${HOME}/Documents`, label: "Documents", account: null, hint: "On this Mac only. Back it up with Time Machine, or sync it later.", provider: null }];
      if (params.get("clouds") !== "none")
        suggestions.push(
          { id: "icloud", parent: `${HOME}/Library/Mobile Documents/com~apple~CloudDocs`, label: "iCloud Drive", account: null, hint: "Synced by iCloud Drive to your other Apple devices.", provider: "icloud" },
          { id: "cloud:Dropbox", parent: `${HOME}/Library/CloudStorage/Dropbox`, label: "Dropbox", account: null, hint: "Synced by Dropbox to your other devices.", provider: "dropbox" },
          { id: "cloud:GoogleDrive-a", parent: `${GD}/My Drive`, label: "Google Drive", account: "alex.morgan@northwind-consulting.example", hint: "Synced by Google Drive to your other devices.", provider: "google_drive" },
          { id: "cloud:GoogleDrive-b", parent: `${HOME}/Library/CloudStorage/GoogleDrive-alex@gmail.example/Meine Ablage`, label: "Google Drive", account: "alex@gmail.example", hint: "Synced by Google Drive to your other devices.", provider: "google_drive" },
          { id: "cloud:OneDrive-Northwind", parent: `${HOME}/Library/CloudStorage/OneDrive-Northwind`, label: "OneDrive", account: "Northwind", hint: "Synced by OneDrive to your other devices.", provider: "onedrive" },
        );
      return { suggestions, default_name: "UnboundSlate" };
    }
    case "detect_location":
      return locationOf(String(a.path));
    case "inspect_compatibility":
      return { notes: 12, matched_links: 7, file_links: 8, truncated: false, findings: { unmatched: { count: 1, examples: ["Notes/Brief.md"] }, mermaid: { count: 1, examples: ["Projects/Launch.md"] } } };
    case "inspect_folder": {
      const path = String(a.path);
      return {
        path,
        display: path.replace(HOME, "~"),
        exists: true,
        markdown_files: 312,
        other_files: 48,
        folders: 27,
        obsidian: true,
        unboundslate: false,
        location: locationOf(path),
        not_downloaded: params.get("offline") === "0" ? 0 : 14,
        truncated: false,
      };
    }
    case "create_vault":
      opened(`${String(a.parent)}/${String(a.name)}`);
      return null; // get_app_info is called right after
    case "open_vault":
      opened(String(a.path));
      return null;
    case "open_demo_vault":
      opened("~/Demo Vault", true);
      return null;
    case "recent_vaults":
      return state.recent.map((p) => ({
        path: p,
        display: p.replace(HOME, "~"),
        name: p.split("/").pop(),
        exists: !p.includes("Old vault"),
        location: locationOf(p),
        current: p === state.vaultPath,
        is_demo: p.endsWith("/Demo Vault"),
      }));
    case "forget_recent_vault":
      state.recent = state.recent.filter((p) => p !== a.path);
      return null;
    case "reveal_vault":
      return null;
    case "cloud_health": {
      const info = onboardingInfo();
      const some = params.get("health") !== "clean";
      return {
        location: info.location,
        state_dir: info.state_dir,
        state_in_vault: false,
        conflicts: some
          ? [
              { path: "clients/acme-corp/rfp-review (1).md", original: "clients/acme-corp/rfp-review.md", reason: "numbered copy (“Note (1)”, “Note 2”), how iCloud and Google Drive keep a second version" },
              { path: "clients/globex/kickoff-Alex-MacBook-Pro.md", original: "clients/globex/kickoff.md", reason: "this Mac’s name appended, how OneDrive keeps a second version" },
            ]
          : [],
        not_downloaded: some ? ["assets/scans/2024-contract.pdf", "archive/2023/meeting-notes.md"] : [],
        temp_files: [],
        truncated: false,
      };
    }
    default:
      return undefined;
  }
}
