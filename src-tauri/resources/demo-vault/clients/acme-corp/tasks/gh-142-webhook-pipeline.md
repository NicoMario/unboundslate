---
id: task-gh-142
title: GH-142 Webhook ingestion pipeline
type: task
client: Acme Corp
project: Event Platform
status: in_progress
priority_score: 90
due_date: 2026-11-28
duration_minutes: 1200
gcal_event_id: demo-gcal-block-gh142
github_issue_url: https://github.com/acme/event-platform/issues/142
tags:
- backend
- n8n
relations:
- type: parent
  target: Event Platform MVP
- type: blocks
  target: Deploy EU cluster
story_points: 8
assignee: alex
github_prs:
- number: 163
  title: n8n validation workflow for order webhooks
  state: open
  url: https://github.com/acme/event-platform/pull/163
demo: true
---
# GH-142 Webhook ingestion pipeline

Build the n8n workflow that validates order webhooks and pushes them into the queue.

![[Architecture Workshop#^ingest-flow]]

- [x] JSON schema for order events
- [ ] n8n validation workflow
- [ ] Dead-letter handling

## GitHub comments

**dana** · 2026-11-24 · [comment](https://github.com/acme/event-platform/issues/142#issuecomment-1)

> Schema is merged. The dead-letter queue can reuse the retry topic.
