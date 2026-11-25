---
id: task-sso
title: SSO integration with Azure AD
type: task
client: Acme Corp
project: Event Platform
status: todo
priority_score: 75
due_date: 2026-12-05
duration_minutes: 1440
github_issue_url: https://github.com/acme/event-platform/issues/151
tags:
- security
relations:
- type: parent
  target: Event Platform MVP
deal:
- SSO roll-out
story_points: 5
assignee: dana
github_prs:
- number: 158
  title: SAML metadata endpoint
  state: merged
  url: https://github.com/acme/event-platform/pull/158
demo: true
---
# SSO integration with Azure AD

Requirement R2 from the [[RFP Review]]. Waiting for the tenant questionnaire.

- [x] Tenant questionnaire sent
- [ ] App registration in Azure AD
- [ ] Group claims mapping
