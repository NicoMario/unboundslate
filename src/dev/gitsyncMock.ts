// --- github sync ---
// Browser-preview mocks of the GitHub vault sync (src-tauri/src/app_gitsync.rs).
//   ?settings=sync&github=off       not connected (device flow, gh CLI, token)
//   ?settings=sync&github=choose    connected, choose or create the repository
//   ?settings=sync&github=on        syncing (default)
//   ?settings=sync&github=conflict  a run kept two conflict copies, one error
// Writes change memory only; nothing reaches GitHub.
type Any = Record<string, any>;

const REPOS = [
  { full_name: "alex-morgan/unboundslate-research-notes", private: true, html_url: "https://github.com/alex-morgan/unboundslate-research-notes", clone_url: "https://github.com/alex-morgan/unboundslate-research-notes.git", ssh_url: "", default_branch: null, empty: true, pushed_at: null },
  { full_name: "alex-morgan/notes", private: true, html_url: "https://github.com/alex-morgan/notes", clone_url: "https://github.com/alex-morgan/notes.git", ssh_url: "", default_branch: "main", empty: false, pushed_at: "2026-11-24T16:12:00Z" },
  { full_name: "slatehouse/handbook", private: false, html_url: "https://github.com/slatehouse/handbook", clone_url: "https://github.com/slatehouse/handbook.git", ssh_url: "", default_branch: "main", empty: false, pushed_at: "2026-11-20T10:02:00Z" },
];

const CONFLICTS = [
  {
    path: "clients/acme-corp/rfp-review.md",
    kind: "content",
    copy_path: "clients/acme-corp/rfp-review (conflict github 2026-11-26 0912).md",
    at: "2026-11-26T09:12:30+01:00",
    detail: "2 places changed on both sides; this Mac's version is in place, the version from GitHub is clients/acme-corp/rfp-review (conflict github 2026-11-26 0912).md",
  },
  {
    path: "assets/acme-logo.png",
    kind: "binary",
    copy_path: "assets/acme-logo (conflict github 2026-11-26 0912).png",
    at: "2026-11-26T09:12:30+01:00",
    detail: "changed on both sides; this Mac's file is in place, the one from GitHub is assets/acme-logo (conflict github 2026-11-26 0912).png",
  },
];

export function gitSyncMock(cmd: string, a: Any, params: URLSearchParams): unknown {
  const mode = params.get("github") ?? "on";
  const g: Any = ((globalThis as Any).__US_GITSYNC__ ??= {
    connected: mode !== "off",
    configured: mode === "on" || mode === "conflict",
    enabled: true,
    conflicts: mode === "conflict" ? [...CONFLICTS] : [],
  });
  const report = {
    at: "2026-11-26T09:12:30+01:00",
    committed: ["clients/acme-corp/tasks/deploy-eu-cluster.md", "notes/weekly-review.md"],
    received: ["clients/acme-corp/sso-decision.md", "clients/acme-corp/rfp-review.md", "assets/acme-logo.png"],
    merged: ["clients/acme-corp/sso-decision.md"],
    conflicts: mode === "conflict" ? CONFLICTS : [],
    pushed: 2,
    skipped_large: [],
    trashed: [],
    notes: mode === "conflict" ? [] : ["clients/acme-corp/sso-decision.md: kept frontmatter `due_date`: removed on one side, changed on the other"],
  };
  const status = () => ({
    configured: g.configured,
    enabled: g.enabled,
    remote_url: g.configured ? "https://github.com/alex-morgan/unboundslate-research-notes.git" : null,
    repo: g.configured ? "alex-morgan/unboundslate-research-notes" : null,
    web_url: g.configured ? "https://github.com/alex-morgan/unboundslate-research-notes" : null,
    branch: g.configured ? "main" : null,
    last_sync: g.configured ? (mode === "conflict" ? "2026-11-26T09:12:30+01:00" : "2026-11-26T09:38:04+01:00") : null,
    last_attempt: g.configured ? "2026-11-26T09:38:04+01:00" : null,
    last_error: mode === "conflict" ? "GitHub is not reachable (offline?). Your changes are committed on this Mac and go out with the next sync." : null,
    ahead: mode === "conflict" ? 1 : 0,
    behind: 0,
    waiting: g.configured ? 2 : 0,
    waiting_paths: g.configured ? ["notes/weekly-review.md", "clients/acme-corp/tasks/deploy-eu-cluster.md"] : [],
    conflicts: g.conflicts,
    last_report: g.configured ? report : null,
    interval_minutes: 10,
    idle_minutes: 2,
    running: false,
    is_repo: g.configured,
  });
  switch (cmd) {
    case "gitsync_connection":
      return {
        connected: g.connected,
        login: g.connected ? "alex-morgan" : null,
        error: null,
        device_flow: true,
        gh_cli: !g.connected,
        pat_url: "https://github.com/settings/personal-access-tokens/new?name=UnboundSlate",
        detect: { is_repo: false, branch: null, remote_url: null, github_repo: null, has_commits: false, git_available: true, cloud: null, suggested_name: "unboundslate-research-notes" },
      };
    case "gitsync_status":
      return status();
    case "gitsync_device_start":
      return { user_code: "B7Q4-K2XM", verification_uri: "https://github.com/login/device", interval: 5, expires_in: 900 };
    case "gitsync_device_poll":
      return { status: "pending", login: null, interval: null };
    case "gitsync_use_gh":
      g.connected = true;
      return "alex-morgan";
    case "gitsync_repos":
      return REPOS;
    case "gitsync_setup":
      g.configured = true;
      return report;
    case "gitsync_now":
      return report;
    case "gitsync_disconnect":
      g.configured = false;
      return null;
    case "gitsync_set_enabled":
      g.enabled = !!a.enabled;
      return null;
    case "gitsync_dismiss":
      g.conflicts = g.conflicts.filter((c: Any) => c.path !== a.path);
      return null;
    default:
      return null;
  }
}
