# Governance

How decisions are made in UnboundSlate and who may do what. The process every change follows is in [docs/contribution-pipeline.md](docs/contribution-pipeline.md); what we build and why is in [VISION.md](VISION.md).

## Roles

| Role | Who | May | Becomes one by |
| --- | --- | --- | --- |
| **Contributor** | anyone | open issues and discussions, send pull requests, review others' pull requests | contributing |
| **Triager** | trusted contributors | label, assign, close duplicates, ask for information (GitHub role *Triage*) | steady, careful participation over some weeks; proposed by a maintainer |
| **Area maintainer** | experts for one area (Canvas, Work, Knowledge, Agents, …) | approve and merge pull requests in their area (listed in `.github/CODEOWNERS`) | sustained, high-quality contributions in that area; proposed by a core maintainer, no objection from the others within a week |
| **Core maintainer** | today: the project founder | everything above, plus the *gatekeeper* files (CI, repository rules, licence, governance), releases and security advisories | invitation by the core maintainers, by consensus |

Roles can be given up at any time and lapse after six months without activity; returning is welcome and easy.

## Decisions

- **Day-to-day changes** are decided in pull requests: an approving review from the code owner of every touched path and green checks.
- **Larger changes** (new area, new dependency with a footprint, data format, public API of the MCP server) start as an issue labelled `type: feature` and are agreed there before code is written (`status: accepted`).
- **Principles and non-goals** ([VISION.md](VISION.md)), the licence, this file and the repository rules change only through a pull request approved by a core maintainer.
- **Disagreement**: the area maintainer decides within their area; a core maintainer decides when areas conflict or when someone asks for it. Reasons are written down in the issue or pull request.

## Conduct and security

Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md). Vulnerabilities are reported privately ([SECURITY.md](SECURITY.md)). Contributions are accepted under the project's licence (AGPL-3.0-or-later) with a Developer Certificate of Origin sign-off on every commit ([CONTRIBUTING.md](CONTRIBUTING.md)).
