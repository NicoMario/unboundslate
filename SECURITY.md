# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for a security problem.

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** (a private security advisory). Include:

- what is affected (desktop app, MCP/REST server, sync, importer, …) and the version or commit,
- the steps to reproduce it, ideally with a small synthetic vault,
- what an attacker could do with it.

Please do not include real notes, tokens or other personal data in the report.

We aim to acknowledge a report within a few days, agree on a fix and a disclosure date with you, and credit you in the advisory unless you prefer otherwise.

## How the repository protects itself

Secret scanning with push protection, Dependabot alerts and security updates, CodeQL, dependency review on every pull request, nightly RustSec and npm advisory checks, actions pinned to commit SHAs, and no secrets or write tokens in pull request runs. Details and the threat table: [docs/contribution-pipeline.md § Security model](docs/contribution-pipeline.md#security-model).

## Supported versions

UnboundSlate is pre-1.0. Security fixes go into the latest `main`; there are no maintained older releases yet.

## Scope notes

- The MCP/REST server listens on `127.0.0.1` and requires a bearer token unless it is started with `--no-auth`. Running it without authentication or exposing it on a network is at your own risk.
- Agent writes are logged and can be undone, and scoped tokens limit which paths an agent may write; reports that bypass these limits are in scope.
- Secrets in notes are detected on a best-effort basis (see [docs/ai-readiness.md](docs/ai-readiness.md)); missed patterns are welcome as ordinary issues unless they leak data somewhere new.
