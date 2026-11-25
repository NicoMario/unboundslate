---
id: task-webhook-signature
title: Verify webhook signatures
type: subtask
client: Acme Corp
project: Event Platform
status: todo
priority_score: 75
start_date: 2026-11-26
duration_minutes: 120
tags:
- backend
- security
relations:
- type: parent
  target: GH-142 Webhook ingestion pipeline
story_points: 3
demo: true
---
# Verify webhook signatures

Reject order webhooks whose HMAC header does not match the shared secret before they reach the queue.
