// The machine-checkable project rules as pure functions, shared by guard.mjs
// and pr-policy.mjs and unit-tested in rules.test.ts. Each rule says how to fix
// what it finds: a contributor should never have to guess.
// Concept: docs/contribution-pipeline.md

// ---------------------------------------------------------------------------
// Added lines
// ---------------------------------------------------------------------------

/** Files whose content is not judged line by line (generated or binary). */
export const SKIP_CONTENT = [/^package-lock\.json$/, /(^|\/)Cargo\.lock$/, /\.(png|jpe?g|gif|webp|ico|icns|pdf|woff2?|ttf|otf|zip)$/i];

const ALLOWED_EMAIL_DOMAIN =
  /(\.example|\.invalid|\.test|\.localhost|\.local|^example\.(com|org|net)|\.example\.(com|org|net)|noreply\.github\.com|calendar\.google\.com)$/i;
const ALLOWED_EMAIL_LOCAL = /^(git|noreply|no-reply)$/i;
const ASSET_TLD = /^(png|svg|jpe?g|gif|webp|ico|js|mjs|ts|tsx|css|json|md|html)$/i;
const EMAIL = /([A-Za-z0-9._%+-]+)@((?:[A-Za-z0-9-]+\.)+([A-Za-z]{2,}))\b/g;

const PLACEHOLDER_USERS = new Set(
  "x alex alex.morgan me you user username name example someone jane john test tester demo dev shared public default".split(" "),
);
const HOME_PATH = /(?:^|[\s"'`(=:[,])(?:\/Users|\/home|[A-Za-z]:[\\/]{1,2}Users)[\\/]{1,2}([^\\/\s"'`)\],;]+)/gi;

const SECRETS = [
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["GitHub fine-grained token", /\bgithub_pat_[A-Za-z0-9_]{40,}/],
  ["AWS access key", /\bAKIA(?![0-9A-Z]*EXAMPLE\b)[0-9A-Z]{16}\b/], // AWS's documented example keys end in EXAMPLE
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI-style key", /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Stripe live key", /\b[rs]k_live_[0-9A-Za-z]{20,}/],
  ["GitLab token", /\bglpat-[0-9A-Za-z_-]{20,}/],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/],
];

// Trojan Source (CVE-2021-42574): bidirectional control characters make code
// read differently from how it runs. Built from code points so this file never
// contains one itself.
const cp = (n) => String.fromCharCode(n);
const BIDI = new RegExp(`[${cp(0x202a)}-${cp(0x202e)}${cp(0x2066)}-${cp(0x2069)}]`);
const CONFLICT = /^(<{7}|>{7})( |$)|^={7}$/;

/**
 * Problems on one added line of `file`: [{ rule, msg }]. A line containing
 * `guard:allow` is exempt (reviewers see the marker and its reason).
 */
export function lineProblems(file, text) {
  const out = [];
  if (text.includes("guard:allow")) return out;
  const add = (rule, msg) => out.push({ rule, msg });

  if (CONFLICT.test(text)) add("conflict-marker", "Merge conflict marker left in the file.");
  if (BIDI.test(text)) add("bidi-control", "Bidirectional Unicode control character (Trojan Source). Remove it, or mark the line `guard:allow` with a reason.");

  for (const m of text.matchAll(EMAIL)) {
    const [, local, domain, tld] = m;
    const token = text.slice(0, m.index).split(/[\s"'`(<]/).pop();
    if (token.includes("://")) continue; // user info inside a URL (https://user:token@host), not an address
    if (ASSET_TLD.test(tld) || ALLOWED_EMAIL_LOCAL.test(local) || ALLOWED_EMAIL_DOMAIN.test(domain)) continue;
    add(
      "private-data",
      `E-mail address \`${local}@${domain}\`: use an invented address on a reserved domain, e.g. alex.morgan@slatehouse.example (AGENTS.md § Data rules).`,
    );
  }
  for (const m of text.matchAll(HOME_PATH)) {
    const user = m[1];
    if (PLACEHOLDER_USERS.has(user.toLowerCase()) || /^[<$%{~]/.test(user) || /^runner/i.test(user)) continue;
    add("private-data", `Personal home path for user \`${user}\`: use a placeholder such as /Users/alex, or a relative path.`);
  }
  const secret = SECRETS.find(([, re]) => re.test(text));
  if (secret) add("secret", `Looks like a ${secret[0]}. If it is real, revoke it now; then remove it from the branch history.`);

  if ((file === "package.json" || file.endsWith("Cargo.toml")) && /tldraw/i.test(text))
    add("forbidden-dependency", "The tldraw SDK is forbidden: its licence is not AGPL-compatible (AGENTS.md § Licence hygiene).");
  if (file === "package.json" && /playwright/i.test(text))
    add("forbidden-dependency", "Do not add Playwright to package.json; run it from a folder outside the repository (AGENTS.md § Browser preview).");
  return out;
}

// ---------------------------------------------------------------------------
// Pull request title (it becomes the squash commit on main)
// ---------------------------------------------------------------------------

export const MAX_TITLE = 72;
const EXAMPLE_TITLE = "Canvas: snap sticky notes to the grid";

/** Problems with a pull request title: [string]. Empty means fine. */
export function titleProblems(title) {
  const out = [];
  const t = String(title).trim();
  if (t.length < 10) out.push(`The title is too short (${t.length} characters). Say what changes for the user, e.g. \`${EXAMPLE_TITLE}\`.`);
  if (t.length > MAX_TITLE && !t.startsWith('Revert "'))
    out.push(`The title has ${t.length} characters; keep it at ${MAX_TITLE} or fewer. Details belong in the description.`);
  if (/[.!]$/.test(t)) out.push("Drop the full stop at the end of the title.");
  if (/^\[?wip\]?\b|\bwip:/i.test(t)) out.push("Remove “WIP” from the title; open the pull request as a draft instead.");
  if (/^(update|create|delete|add|edit)\s+[\w./-]+$/i.test(t))
    out.push(`“${t}” is the web editor's default title. Describe the change instead, e.g. \`${EXAMPLE_TITLE}\`.`);
  if (t.startsWith('Revert "')) return out; // GitHub's revert button writes this form
  const prefix = /^([^:]{1,30}):\s/.exec(t);
  if (prefix && !/^[A-Z][A-Za-z0-9.+/ -]*$/.test(prefix[1]))
    out.push(`Write the area with a capital letter and no type keyword: \`Area: summary\`, e.g. \`${EXAMPLE_TITLE}\` (not \`feat: …\` or \`fix(canvas): …\`).`);
  if (!prefix && /^[a-z]/.test(t)) out.push(`Start the title with a capital letter, e.g. \`${EXAMPLE_TITLE}\`.`);
  return out;
}

// ---------------------------------------------------------------------------
// Pull request size
// ---------------------------------------------------------------------------

/** Generated or binary files that do not count towards a change's size. */
export const GENERATED = /^(package-lock\.json|src-tauri\/Cargo\.lock|src\/dev\/fixtures\.json)$|^docs\/screenshots\//;

/** Size label for a number of changed lines (lock files and fixtures excluded). */
export function sizeLabel(lines) {
  if (lines < 10) return "size: XS";
  if (lines < 50) return "size: S";
  if (lines < 200) return "size: M";
  if (lines < 500) return "size: L";
  return "size: XL";
}

// The text of a template answer outside <!-- hints -->; an unclosed hint hides the
// rest. Only used to decide a label, never written anywhere.
export function outsideComments(s) {
  let out = "";
  for (let i = 0; ; ) {
    const a = s.indexOf("<!--", i);
    if (a < 0) return out + s.slice(i);
    out += s.slice(i, a);
    const b = s.indexOf("-->", a + 4);
    if (b < 0) return out;
    i = b + 3;
  }
}
