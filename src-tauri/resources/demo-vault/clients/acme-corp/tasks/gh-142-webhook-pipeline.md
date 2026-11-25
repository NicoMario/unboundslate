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
demo: true
---
# GH-142 Webhook ingestion pipeline

Build the n8n workflow that validates order webhooks and pushes them into the queue.

![[Architecture Workshop#^ingest-flow]]

- [x] JSON schema for order events
- [ ] n8n validation workflow
- [ ] Dead-letter handling
