# Contribution and delivery pipeline

*November 2026.* How an idea becomes an issue, a pull request, a commit on `main` and a release, for maintainers and for people the project has never met. Code: `.github/workflows/` (CI, PR policy, Triage, Nightly, CodeQL, Scorecard, Stale, Repository labels), `scripts/ci/` (the checks, runnable locally), `scripts/repo/` (repository settings and labels as code), `.github/settings/` (rulesets, merge and security options), `.github/labels.json`, `.github/labeler.yml`, `.github/CODEOWNERS`, `.github/dependabot.yml`, `.github/ISSUE_TEMPLATE/`, `src-tauri/deny.toml`, `.gitleaks.toml`. Roles and decisions: [GOVERNANCE.md](../GOVERNANCE.md). The short version for contributors: [CONTRIBUTING.md](../CONTRIBUTING.md).

## Before

The project was built by one maintainer and several AI agent sessions that pushed straight to `main`. That was fast, and it was fine while nobody else contributed. As of 30 November 2026:

- **`main` had no protection.** No ruleset, no required review, no required check; any account with write access could force-push or push untested work. Merge commits, rebase and squash were all allowed, so history mixed styles.
- **CI had never completed a run.** `ci.yml` ran type check, tests, build, clippy and Rust tests on macOS and Windows, but from 27 November every run stopped before its first step: GitHub refused to start jobs because of a billing block on the account (it applies even to the free minutes of public repositories). When the block lifted on 30 Nov 2026 (22:06), the first real runs failed: clippy on both systems, because "stable" had become Rust 1.100 with new lints, and 14 Rust tests on Windows, ten of them a real Git sync bug (no fallback identity for `git merge`); the next run found a data-fidelity bug (Git for Windows' `autocrlf=true` rewrote synced notes with CRLF). All were fixed on `main` the same night ([sync.md](sync.md)), and CI now runs the Rust tests with those hostile git settings on every OS.
- **CI depended on the day it ran.** Actions were referenced by moving tags (`@v4`, `@stable`), Rust was "whatever stable is today" (a new clippy lint could turn every pull request red overnight), and `cargo` did not enforce the lock file.
- **Rules lived only in prose.** AGENTS.md and CONTRIBUTING.md described the gates, the synthetic-data rule, the licence rule and the tldraw ban, and the pull request template asked contributors to tick 25 boxes. Nothing checked them.
- **No supply-chain checks.** No licence check, no advisory scan, no secret scan, no Dependabot, no CodeQL, no workflow linting. A first scan while building this (30 Nov 2026) found **9 open RustSec advisories** in shipped crates (`zip` ×6, `lopdf`, `libsqlite3-sys`, and `chrono` marked unmaintained); npm had 0.
- **Issues were free text.** Two Markdown templates, a `bug`/`enhancement` label, no triage state, no priorities, no areas.

## Now

### Principles

1. **`main` is always releasable.** A change reaches `main` only through a pull request whose checks passed on top of the current `main` ([the "not rocket science rule"](https://graydon2.dreamwidth.org/1597.html)). A red `main` is fixed by reverting first, investigating second.
2. **One required check per concern.** Branch protection asks for exactly two checks, **CI OK** and **PR policy**. Jobs can be added, renamed or skipped behind them without touching repository settings.
3. **A pull request's result depends only on its content.** Pinned toolchain, lock files enforced (`npm ci`, `cargo --locked`), every action pinned to a commit SHA, tools downloaded with a checksum. Things that change by themselves (new advisories, new Rust releases) run nightly and open an issue instead of blocking strangers' pull requests.
4. **Same checks on a laptop and in CI.** All logic lives in `scripts/ci/*.mjs` (Node, no dependencies); workflows only call them. `npm run gates` runs the whole pipeline locally.
5. **Every failure says how to fix it.** Each rule prints the file, the line and the fix, in the log, as an annotation on the diff and in the job summary.
6. **Code from forks is untrusted.** No secrets in pull request runs, a read-only token, first-time contributors' runs need a maintainer's approval, `pull_request_target` never touches pull request code, and the files that define the checks need a maintainer's review.
7. **Everything is code.** Labels, rulesets, merge options, security features, Dependabot and ownership live in the repository and change through reviewed pull requests.
8. **Cheap before expensive.** One-minute Linux checks run first; macOS and Windows minutes are spent only when they pass, and not at all when a change cannot affect them.

### The path of a change

```mermaid
flowchart LR
    idea([Idea or bug]) --> issue["Issue form<br/>type + needs-triage"]
    issue --> triage{"Maintainer triage<br/>(area, priority auto-suggested)"}
    triage -- needs-info --> author[Author answers] --> triage
    triage -- wontfix / duplicate --> closed([Closed with reason])
    triage -- accepted --> branch["Fork / branch<br/>npm run gates"]
    branch --> pr["Pull request<br/>title · sign-off · Closes #n"]
    pr --> checks["CI OK + PR policy<br/>+ CodeQL"]
    checks -- red --> fix[Fix, push] --> checks
    checks -- green --> review["Review by CODEOWNERS<br/>threads resolved"]
    review -- changes requested --> fix
    review -- approved --> merge["Squash merge<br/>(merge queue in an org)"]
    merge --> main[("main<br/>CI again")]
    main --> tag["Tag v* (maintainers only)"] --> release["Release workflow<br/>draft pre-release"]
```

### For contributors: five steps

1. **Find or open an issue.** For anything larger than a small fix, wait until a maintainer marks it **status: accepted**. Questions go to Discussions.
2. **Branch** from `main` (a fork if you have no write access). Commit with `git commit -s` (the [Developer Certificate of Origin](https://developercertificate.org/)).
3. **Run `npm run gates`** (or `npm run gates -- --fast` for UI-only changes). It prints one table; green there is green in CI.
4. **Open the pull request** with a title in the form `Area: what changes` (it becomes the commit on `main`) and `Closes #<issue>` in the description. Fill the short template: what and why, how you checked it, the four things only a human can confirm.
5. **Answer the review.** When the checks are green and the review approves, a maintainer squashes it into `main`. Auto-merge can be switched on so it lands by itself.

The first time, a maintainer clicks *Approve and run* before your checks start; a bot comment explains what happens next.

### Issues

```mermaid
stateDiagram-v2
    [*] --> NeedsTriage: issue form
    NeedsTriage --> NeedsInfo: question to the author
    NeedsInfo --> NeedsTriage: author replies (automatic)
    NeedsInfo --> Closed: 21 + 7 quiet days (Stale)
    NeedsTriage --> Accepted: agreed, priority set
    NeedsTriage --> Closed: wontfix / duplicate, with a reason
    Accepted --> InProgress: assignee or linked PR
    InProgress --> Blocked: waits on something named
    Blocked --> InProgress
    InProgress --> Closed: PR merged (Closes #n)
```

- **Forms, not free text.** `.github/ISSUE_TEMPLATE/`: *Bug report* (area, impact, steps, platform, version, evidence, a duplicate and a personal-data confirmation), *Feature request* (problem, proposal, VISION.md principles, prior art, "would you build it?") and *Documentation*. Blank issues are off; security reports are routed to private advisories, questions to Discussions.
- **Triage automation** (`triage.yml` → `scripts/ci/triage.mjs issue`) reads the form answers and adds `area: …`, `platform: …`, and for "a file in my vault was changed or lost" `priority: p0` + `data-safety`; for "crashes or does not start" `priority: p0`. It only adds labels; a maintainer confirms priority and sets `status: accepted`.
- **Waiting is explicit.** `status: needs-info` means the ball is with the author. Their reply moves the issue back to `status: needs-triage` automatically. After 21 quiet days *Stale* posts a reminder (`stale`), after 7 more it closes as *not planned*. Nothing without `status: needs-info` is ever closed automatically; `priority: p0` and `data-safety` never are.
- **Labels are code** (`.github/labels.json`, synced by the *Repository labels* workflow on every change to `main`; `scripts/repo/sync-labels.mjs` renames the old `bug`/`enhancement`/`documentation` in place so existing issues keep them):

| Prefix | Values | Set by |
| --- | --- | --- |
| `type:` | bug, feature, docs, performance, chore | issue form, maintainer |
| `status:` | needs-triage, needs-info, accepted, in-progress, blocked, wontfix, duplicate | form, maintainer, automation |
| `priority:` | p0 (data loss, security, crash on start), p1, p2, p3 | triage suggestion, maintainer |
| `area:` | canvas, work, knowledge, calendar, agents, sync, import, shell, core, platform, ci, docs | form answer, changed paths (`labeler.yml`) |
| `platform:` | macos, windows | form answer |
| `size:` | XS < 10, S < 50, M < 200, L < 500, XL (lines, lock files and fixtures not counted) | triage on every push |
| other | `good first issue`, `help wanted`, `data-safety`, `dependencies`, `ai-assisted`, `first-time contributor`, `release: notable`, `policy: no-issue-needed`, `ci: nightly-failure`, `stale` | see `labels.json` |

### Pull requests

**Title.** It becomes the squash commit on `main`, so it follows [AGENTS.md § Commit messages](../AGENTS.md#commit-messages): `Area: what changes` or a plain capitalised sentence, 10–72 characters, no full stop, no `WIP` (use a draft), no `feat:`/`fix(x):` keywords, not the web editor's `Update file.ts`. GitHub's own `Revert "…"` titles pass. Rule: `titleProblems` in `scripts/ci/rules.mjs`.

**Sign-off (DCO).** Every non-merge commit carries `Signed-off-by:` with the author's e-mail address: the contributor certifies they may submit it under the AGPL ([developercertificate.org](https://developercertificate.org/)). Bots (Dependabot, GitHub Actions) are exempt. The fix is printed with the failure (`git rebase --signoff origin/main && git push --force-with-lease`); GitHub's web editor signs off automatically once `web_commit_signoff_required` is applied. Decided on 30 Nov 2026: DCO, no CLA. It needs no account, no form and no legal review from contributors, and the project stays AGPL-only, with no dual licensing planned; see *Watch out for* for what that rules out.

**Large changes need an agreed issue.** More than 500 changed lines (lock files and generated fixtures not counted) without `#123` or an issue link in the description fail *PR policy*. A maintainer can waive it with `policy: no-issue-needed`. Above 500 lines the triage bot also suggests splitting, once.

**AI-assisted contributions** are welcome under the same gates. The template asks which tool did what; a non-empty answer adds `ai-assisted`. The author must understand and stand behind every line; reviewers may ask them to explain any of it.

**Review.** `CODEOWNERS` names who must approve which paths; the *gatekeepers* (`.github/`, `scripts/ci/`, `scripts/repo/`, `deny.toml`, `.gitleaks.toml`, `.gitattributes`) and the data-safety core (`agent.rs`, `writelock.rs`, `safe_save.rs`, `frontmatter.rs`, `markdown.rs`, `scopes.rs`, `fidelity.ts`) are listed explicitly so they stay with core maintainers when area maintainers join. The main ruleset requires one approving review from a code owner, dismisses approvals when new commits arrive, requires the approval to come after the last push by someone other than the pusher, and requires every review thread to be resolved. When someone outside the maintainers changes gatekeeper files, the triage bot comments that the pull request's checks are its own version of those checks and must be read line by line.

**Merge.** Squash only, linear history, branch deleted afterwards, auto-merge and the *Update branch* button available. Without a merge queue (see below) the branch must be up to date with `main` before merging, so what was tested is exactly what lands.

### CI stages

```mermaid
flowchart LR
    subgraph linux["ubuntu-latest (cheap, ~1–4 min)"]
        changes["Changes<br/>changes.mjs"]
        preflight["Preflight<br/>guard · links · actionlint · zizmor · gitleaks"]
        frontend["Frontend<br/>npm ci · tsc · vitest · build → dist"]
        supply["Supply chain<br/>cargo-deny · dependency review"]
    end
    subgraph desktop["macOS + Windows (expensive, ~15–40 min)"]
        mac["Desktop (macOS)<br/>vitest · clippy -D warnings · cargo test"]
        win["Desktop (Windows)<br/>vitest · clippy -D warnings · cargo test"]
    end
    changes --> frontend & supply & mac & win
    preflight --> mac & win
    frontend -- dist artifact --> mac & win
    changes & preflight & frontend & supply & mac & win --> ok{{"CI OK<br/>(required)"}}
    policy{{"PR policy<br/>(required)"}}
```

| Job | What it proves | Runs on |
| --- | --- | --- |
| **Changes** | Which jobs this pull request can affect (`scripts/ci/changes.mjs`): docs-only changes skip all code jobs; changes only under `src/` (except `src/extensions/`, which the Rust binary embeds) and the HTML entry points skip the desktop jobs. Pushes to `main`, merge queue runs and manual runs always run everything. | every event |
| **Preflight** | `guard.mjs` on the added lines and changed files (table below); every relative Markdown link resolves (`check-links.mjs`); workflows are valid (actionlint) and free of known Actions security flaws (zizmor); no secret in the new commits (gitleaks with `.gitleaks.toml`). actionlint and gitleaks are downloaded by version and SHA-256. | every event |
| **Frontend** | `npm ci` (exactly the lock file), `tsc --noEmit`, Vitest, production build; uploads `dist/` for the desktop jobs. Runs on Linux, so wrong-case imports that macOS forgives fail here. | code changes |
| **Desktop (macOS / Windows)** | Vitest on that OS (path handling differs), then clippy with `-D warnings` and `cargo test`, both `--locked`, on the pinned Rust (`RUST_TOOLCHAIN` in `ci.yml`, installed with the runner's own rustup). The Rust cache is written only from `main`, so a pull request cannot poison it. | changes the Rust build can see |
| **Supply chain** | `cargo deny check bans licenses sources`: only AGPL-compatible licences, only crates.io, no wildcard versions (`src-tauri/deny.toml`). On pull requests, `dependency-review-action`: no new dependency with a known high-severity vulnerability or a licence outside the allow-list. | code changes |
| **CI OK** | Every job above succeeded, or was skipped *because Changes said it cannot be affected*. A job skipped because something upstream failed counts as a failure. This is the required check. | always |
| **PR policy** (own workflow) | Title, sign-off, issue link (`pr-policy.mjs`). Re-runs when the title, description or labels change, without re-running CI. On merge queue runs it passes at once (already checked). | pull requests |
| **CodeQL** (own workflow) | Static security analysis of TypeScript, Rust and the workflows (`security-extended`). The ruleset blocks merging a new high-severity alert or an error. | pull requests, `main`, weekly |

**Guard rules** (`scripts/ci/rules.mjs`, unit tests in `rules.test.mjs`; only added lines are judged, so old content never blocks a new change):

| Rule | Fails on | Why |
| --- | --- | --- |
| `private-data` | e-mail addresses outside reserved domains (`.example`, `.invalid`, `.test`, `example.com`, …), home paths of real-looking users (`/Users/<name>/`, `C:\Users\<name>\`, `/home/<name>/`) | [AGENTS.md § Data rules](../AGENTS.md#data-rules) |
| `secret` | GitHub, AWS, Slack, Anthropic, OpenAI-style, Google, Stripe, GitLab, npm tokens and private keys (AWS's documented `…EXAMPLE` keys pass) | second line of defence next to gitleaks and push protection |
| `bidi-control` | bidirectional Unicode control characters | [Trojan Source](https://trojansource.codes/) |
| `conflict-marker` | `<<<<<<<`, `=======`, `>>>>>>>` lines | |
| `forbidden-dependency` | `tldraw` in `package.json`/`Cargo.toml`, Playwright in `package.json` | [AGENTS.md § Licence hygiene](../AGENTS.md#licence-hygiene) |
| `symlink`, `submodule` | new symbolic links or submodules | can point outside the repository |
| `large-file` | files over 2 MiB | the repository stays cloneable |
| `fixtures` | demo vault changed without `src/dev/fixtures.json` | `node scripts/gen-fixtures.mjs` |
| `versions` | `package.json`, `Cargo.toml` and `tauri.conf.json` versions differ | the release reads all three |
| `unpinned-action` | a workflow `uses:` not pinned to a 40-character SHA | a moved tag cannot change what runs |
| `pwn-request` | a `pull_request_target` workflow that checks out pull request code | [GitHub Security Lab](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/) |

A line that must break a rule on purpose (a test for the secret scanner, say) carries `guard:allow` and a reason; reviewers see the marker.

### Security model

```mermaid
flowchart TB
    subgraph untrusted["Untrusted: code from a fork"]
        prcode["Pull request code<br/>runs with read-only token, no secrets"]
    end
    subgraph trusted["Trusted: default branch only"]
        triage["Triage (pull_request_target)<br/>labels and comments, never runs PR code"]
        nightly["Nightly, Stale, Labels, Scorecard"]
    end
    subgraph gate["Gates"]
        approve["First-time contributor:<br/>maintainer approves the run"]
        owners["CODEOWNERS review<br/>(gatekeepers, data safety)"]
        rules["Ruleset: CI OK + PR policy from<br/>GitHub Actions only (app id 15368)"]
    end
    prcode --> approve --> rules --> owners --> main[("main")]
    triage -. labels .-> prcode
    main --> nightly
```

| Threat | Control |
| --- | --- |
| A pull request steals a secret or writes to the repository | `pull_request` runs get a read-only token and no secrets; all workflows declare least-privilege `permissions`; the repository default token is read-only and cannot approve pull requests |
| "Pwn request": privileged workflow runs attacker code | `pull_request_target` only in *Triage*, which checks out the base branch (sparse) and never the pull request; guard rule `pwn-request`; zizmor |
| Crypto-mining or spam through free runners | first-time contributors' runs need a maintainer's approval ([GitHub docs](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/approving-workflow-runs-from-public-forks)); `timeout-minutes` on every job; superseded pull request runs are cancelled |
| A compromised or moved action tag | every action pinned to a commit SHA; repository setting "require SHA pinning"; allow-list of GitHub-owned actions plus four named ones; Dependabot proposes updates as reviewable pull requests |
| A downloaded tool is swapped | actionlint and gitleaks verified against SHA-256; zizmor pinned by version |
| Cache poisoning | Rust cache saved only from `main`; npm cache is keyed by the lock file; release builds use no cache at all |
| A pull request weakens the checks it is judged by | gatekeeper files need a core maintainer's review (CODEOWNERS); triage comment for outside authors; `area: ci` label |
| Someone fakes a green status via the API | required checks are bound to the GitHub Actions app (`integration_id` 15368) |
| A malicious or vulnerable dependency | dependency review on every pull request, cargo-deny sources (crates.io only) and licences, nightly RustSec and npm audit, Dependabot alerts and security updates |
| A leaked token | secret scanning with push protection (blocks the push), gitleaks on new commits, guard `secret` rule |
| Hidden code (Trojan Source), real personal data | guard `bidi-control` and `private-data` |
| Force-push or deletion of `main`, moved release tags | rulesets: no deletion, no force-push, linear history; tags `v*` created, moved or deleted only by maintainers |

The public [OpenSSF Scorecard](https://github.com/ossf/scorecard) (`scorecard.yml`) measures these controls from the outside every week and after every change to `main`.

### Nightly and scheduled

- **Nightly** (`nightly.yml`, 03:17 UTC): RustSec advisories (`cargo deny check advisories`), `npm audit --omit=dev --audit-level=high`, and a **canary** that runs clippy and the Rust tests on the newest stable Rust. On failure it opens one issue labelled `ci: nightly-failure` (or comments on the open one) with the fix recipe. A canary failure is fixed together with bumping `RUST_TOOLCHAIN` in `ci.yml`.
- **Dependabot** (`dependabot.yml`), Mondays 06:00 Europe/Berlin: npm and cargo minor and patch updates grouped into one pull request each, majors one by one, GitHub Actions grouped; titles start with `Deps:` / `CI:` to pass *PR policy*. Security updates arrive at once and separately.
- **CodeQL** weekly on `main` as well; **Scorecard** weekly; **Stale** daily.

### Delivery

```mermaid
flowchart LR
    main[("main, CI green")] --> bump["PR: same version in<br/>package.json · Cargo.toml · tauri.conf.json"]
    bump --> tag["Maintainer pushes tag vX.Y.Z<br/>(tag ruleset)"]
    tag --> draft["Release workflow:<br/>versions agree, draft pre-release"]
    draft --> build["Build macOS arm64 + x64, Windows x64"]
    build --> publish["Maintainer reviews and publishes<br/>(notes from labels: .github/release.yml)"]
```

Releases are built by `release.yml` ([releases.md](releases.md)): a tag `v<version>` or a manual start builds unsigned preview bundles into a **draft** pre-release; nothing is public until a maintainer publishes it. This pipeline adds four things to it: the workflow follows the CI rules (actions pinned to SHAs, Rust pinned to the same `RUST_TOOLCHAIN`, no build caches so every release is built clean, write access only per job); only maintainers can create, move or delete `v*` tags (ruleset); the guard keeps the three version numbers equal on every pull request; and `.github/release.yml` groups the generated release notes by the pull request labels (Highlights, New, Fixed, Faster, Documentation, Dependencies, Other). Next steps for delivery are listed under *Watch out for*.

### Repository settings as code

`.github/settings/repository.json` and the two rulesets describe the GitHub side; `scripts/repo/apply-settings.mjs` compares them with the live repository and changes what differs:

```bash
node scripts/repo/apply-settings.mjs            # dry run: read-only, prints the plan
node scripts/repo/apply-settings.mjs --apply    # needs repository admin (gh auth login)
node scripts/repo/sync-labels.mjs [--apply] [--prune]
```

| Setting | Value |
| --- | --- |
| Merge | squash only; commit title = pull request title, body = the commit messages (keeps every `Signed-off-by`); auto-merge on; *Update branch* on; delete branch after merge |
| Features | Discussions on (questions), wiki and classic projects off |
| Security | secret scanning with push protection, Dependabot alerts and security updates, private vulnerability reporting |
| Actions | GitHub-owned actions plus `Swatinem/rust-cache`, `EmbarkStudios/cargo-deny-action`, `ossf/scorecard-action`, `tauri-apps/tauri-action`; SHA pinning required; default token read-only and unable to approve; approval required for first-time contributors |
| Ruleset *main is always releasable* | no deletion or force-push, linear history, pull request with 1 code-owner approval (stale approvals dismissed, last push approved by someone else, threads resolved, squash only), checks **CI OK** and **PR policy** from GitHub Actions with the branch up to date, CodeQL gate (high security alerts, errors). Repository admins may bypass, **only through a pull request** (so a solo maintainer can merge their own reviewed-by-CI work, but nobody can push to `main` directly) |
| Ruleset *release tags: maintainers only* | creating, moving and deleting `v*` tags only by repository admins |

**Merge queue.** GitHub offers merge queues only for repositories owned by an organization. The script adds the queue (squash, groups of up to 5, all-green) and drops the "up to date" requirement automatically once the repository belongs to one; the workflows already listen to `merge_group`. Until then "branch up to date" gives the same guarantee with more clicks.

### Maintainer playbook

- **Triage (daily, about 15 minutes).** Filter `status: needs-triage`. For each: confirm or change `area`/`priority`, then one of `status: accepted` (+ `good first issue` / `help wanted` where it fits), `status: needs-info` with a concrete question, or close as `wontfix`/`duplicate` with a reason and a link. Targets (not promises): first answer within 3 working days, `priority: p0` the same day.
- **Review.** Read the *gatekeeper* note if there is one. Check what the machine cannot: does it serve VISION.md, is the area doc honest (Before / Now / Watch out for / Sources), does the UI follow DESIGN.md in both themes, are the numbers real. Approve, or request changes with a concrete suggestion. Then enable auto-merge.
- **First-time contributors.** Skim the diff for anything that should not run on a runner (network calls, mining, changes to `.github/`), then *Approve and run*.
- **`main` is red.** Revert the offending commit through a pull request (GitHub's *Revert* button), then investigate. Never fix forward under pressure.
- **Your own pull requests while you are the only maintainer.** The ruleset wants an approval from someone other than the last pusher, which a solo maintainer (or an agent session working for them) cannot get. Wait until CI OK, PR policy and CodeQL are green, then merge with the admin bypass: `gh pr merge <n> --squash --admin`. With a second maintainer, ask them instead.
- **Emergency bypass.** The same bypass also merges without green checks. Use it for that only when CI itself is broken (outage, billing), write why in the pull request, and re-run CI on `main` once it works.
- **Toolchain bump.** When the canary is green on a newer Rust, open `CI: Rust <version>` changing `RUST_TOOLCHAIN` in `ci.yml`.
- **Security report.** Private advisory → acknowledge within a few days → fix in a private fork of the advisory → coordinated release and disclosure ([SECURITY.md](../SECURITY.md)).
- **Adding a maintainer.** See [GOVERNANCE.md](../GOVERNANCE.md); add them to `CODEOWNERS` for their area.

### Local commands

| Command | What |
| --- | --- |
| `npm run gates` | every CI gate in order, one summary table (`--fast` skips Rust, `--bail` stops at the first failure); optional tools (actionlint, gitleaks, cargo-deny) are used when installed |
| `npm run guard` | the guard rules on your branch against `main` (`--base`/`--head` for any range) |
| `node scripts/ci/pr-policy.mjs --title "…"` | check a title; `--base origin/main` checks your sign-offs |
| `node scripts/ci/changes.mjs` | which CI jobs your change would run |
| `cd src-tauri && cargo deny check` | licences, sources, bans and advisories (install `cargo-deny`) |

Measured on 30 Nov 2026 while building this: `rules.test.mjs` 9 tests; Vitest on Linux (Docker, `node:22-alpine`) 538 passed, 2 skipped, `tsc` clean, build ok; actionlint clean; zizmor (pedantic persona) 0 findings; gitleaks over the full history 0 leaks with `.gitleaks.toml`; `cargo deny check bans licenses sources` ok; guard over the whole history 4 findings, all in old test files (an `alexandra` home path, a fake private key, a OneNote example address), none from this change; the settings dry run against the live repository listed the changes above.

## Watch out for

- **A billing block on the account stops all of CI**, even though public repositories run for free: from 27 to 30 November 2026 every job was refused with "recent account payments have failed or your spending limit needs to be increased" (*Settings → Billing and plans*). Required checks that cannot start block every merge; that is what the emergency bypass in the playbook is for.
- **The settings are live since 1 Dec 2026.** `apply-settings.mjs --apply` ran right after the pipeline was merged (#5); a second dry run reports everything *as configured* (it compares only the values in the files, because GitHub adds defaults such as `required_reviewers: []`). Since then nobody pushes to `main` directly, agent sessions included: push a branch, open a pull request, and admins merge their own pull requests through the bypass (`gh pr merge --squash --admin`) once CI is green. Before that, sessions pushing straight to `main` forced the pipeline's own pull request through four rebases in two days.
- **First nightly run will open an issue.** The 9 RustSec advisories found on 30 Nov 2026 are real: `zip` extraction with symlinks and permission bits, `lopdf` stack overflow on nested PDFs, a C SQLite CVE in `libsqlite3-sys`, `chrono` unmaintained. Dependabot shows 4 of them as alerts. Pull request #6 (`zip` 9.9, `lopdf` 0.47, `rusqlite` 0.41 with SQLite 3.54.1) fixes 8; `chrono` stays until it is replaced (by `jiff`, a refactor of its own). Since 5 Dec 2026 `deny.toml` carries a reasoned exception for it (RUSTSEC-2026-0543, unmaintained, no vulnerability), which goes with the migration. An exception in `deny.toml` needs a reason. Dependabot also lists `glib`, which is only built for Linux and is not in the macOS or Windows app.
- **DCO, not CLA (decided 30 Nov 2026).** UnboundSlate stays free software under the AGPL only. The DCO certifies the right to contribute under the AGPL; it does **not** let the project re-license contributions. Once outside code is merged, a commercial licence next to the AGPL or distribution through app stores whose terms conflict with the AGPL (Apple App Store) needs the consent of every contributor involved, or a rewrite of their code. Revisiting this decision only works before outside contributions accumulate.
- **Release builds are unsigned and have no provenance yet.** Next steps: build provenance ([artifact attestations](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations/using-artifact-attestations-to-establish-provenance-for-builds), towards [SLSA](https://slsa.dev/) level 2), checksums next to each download, Developer ID signing and notarisation on macOS and Authenticode on Windows, each behind a protected `release` environment with a required reviewer. Without caches a release takes longer (a full Rust build per target).
- **Merge queue needs an organization.** Moving the repository to an organization (the workspace already uses one) unlocks it; the script and workflows are ready.
- **Windows CI is young.** It first ran on 30 Nov 2026 and found real bugs within two runs (see *Before*); expect more path and line-ending assumptions in tests ([platforms.md](platforms.md#watch-out-for)).
- **A pull request is judged by its own version of the checks.** That is inherent to CI on GitHub. CODEOWNERS on the gatekeeper files and the triage note are the defence; reviewers must read those diffs.
- **Wall-clock limits in tests flake on shared runners.** The first push of the security update (#6) to `main` failed on Windows only: a 300 ms budget for saving a pasted screenshot took 527 ms on the runner, while the same tree had passed the same test in the pull request. Timing asserts in Rust tests therefore go through `core::test_time::limit()`: the budget locally, five times the budget on CI (`CI=true`), which still catches a regression by an order of magnitude. Re-run a failed job once (`gh run rerun <id> --failed`) only when the failure is a limit like this; anything else on `main` follows the *main is red* playbook.
- **Path filters can be wrong.** `changes.mjs` skips desktop jobs for `src/`-only changes because nothing in `src-tauri` reads `src/` except `src/extensions/` (`include_str!` in `core/extensions.rs`). A new `include_str!`/`include_bytes!` into `src/` must be added to the exceptions; `main` and merge queue runs always run everything, so a mistake shows there at the latest.
- **CodeQL for Rust** runs without a build (`build-mode: none`) and finds less than for TypeScript; treat it as a net, not a proof. Its first pull-request analysis (1 Dec 2026) found two real escaping gaps in the pipeline's own scripts (pull-request text into Markdown; fixed) and three *file data to HTTP request* findings that are what `scripts/repo/` and `triage.mjs` are for (dismissed as *won't fix*, with that reason). Dismiss an alert only with a written reason in the dismissal comment.
- **The guard is pattern-based.** It catches common mistakes, not a determined attacker; gitleaks, push protection and review are the other layers. Its 2 MiB limit and its lists of placeholder names and reserved domains are in `rules.mjs`.
- **Scorecard publishing** works only for public repositories; the badge appears after the first run on `main`.

## Sources

- Graydon Hoare, [The Not Rocket Science Rule of Software Engineering](https://graydon2.dreamwidth.org/1597.html) (blocks automated fetchers; open it in a browser) — "always keep a repository of code that passes all tests".
- GitHub Docs: [About rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets), [REST API for rulesets](https://docs.github.com/en/rest/repos/rules), [Managing a merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue), [Syntax for issue forms](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-issue-forms), [Secure use reference for GitHub Actions](https://docs.github.com/en/actions/reference/security/secure-use), [Approving workflow runs from public forks](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/approving-workflow-runs-from-public-forks), [Dependabot options reference](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference), [About code scanning with CodeQL](https://docs.github.com/en/code-security/code-scanning/introduction-to-code-scanning/about-code-scanning-with-codeql), [Artifact attestations](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations/using-artifact-attestations-to-establish-provenance-for-builds), [Terms of Service § Contributions under repository license](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service).
- GitHub Security Lab, [Keeping your GitHub Actions and workflows secure: Preventing pwn requests](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/).
- [OpenSSF Scorecard](https://github.com/ossf/scorecard) and [SLSA](https://slsa.dev/) (supply-chain levels).
- [Developer Certificate of Origin](https://developercertificate.org/).
- Tools: [zizmor](https://docs.zizmor.sh/), [actionlint](https://github.com/rhysd/actionlint), [gitleaks](https://github.com/gitleaks/gitleaks), [cargo-deny](https://embarkstudios.github.io/cargo-deny/), [dependency-review-action](https://github.com/actions/dependency-review-action).
- [Trojan Source](https://trojansource.codes/) (Boucher and Anderson, CVE-2021-42574).
- Kubernetes [label taxonomy](https://github.com/kubernetes/test-infra/blob/master/label_sync/labels.md) (prefixed labels as code), the model for `labels.json`.
- *Software Engineering at Google*, [chapter 9: Code Review](https://abseil.io/resources/swe-book/html/ch09.html) (small changes, one owner approval, readability).
- Open Source Guides, [Best practices for maintainers](https://opensource.guide/best-practices/).
- Measurements and scans above were taken in this repository on 30 Nov 2026; tool versions are pinned in the workflows.
