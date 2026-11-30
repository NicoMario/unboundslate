// Minimal GitHub REST client for the scripts in scripts/repo/. Uses
// GITHUB_TOKEN (Actions) or the token of the GitHub CLI (`gh auth token`).
import { execFileSync } from "node:child_process";

export function repoSlug() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const url = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim();
  const m = /github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/.exec(url);
  if (!m) throw new Error(`cannot read the GitHub repository from origin (${url}); set GITHUB_REPOSITORY`);
  return m[1];
}

function token() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error("no token: set GITHUB_TOKEN or log in with `gh auth login`");
  }
}

let cached;
export async function api(method, path, body) {
  cached ??= token();
  const url = path.startsWith("https://") ? path : `https://api.github.com${path}`;
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${cached}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  return { ok: res.ok, status: res.status, data };
}

export async function paginate(path) {
  const out = [];
  for (let page = 1; ; page++) {
    const { ok, status, data } = await api("GET", `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    if (!ok) throw new Error(`GET ${path}: ${status} ${JSON.stringify(data)}`);
    out.push(...data);
    if (data.length < 100) return out;
  }
}
