---
id: globex-support-concept
title: Support Agent Concept
type: note
client: Globex Retail
project: Support Agent
status: draft
tags:
- rag
- agents
demo: true
---
# Support Agent Concept

A retrieval-augmented support agent that answers from the help center and the order system.

## Retrieval

Help center articles are chunked per heading and embedded nightly. ^chunking

## Tools

- `get_order_status(order_id)`
- `create_return(order_id, reason)`

Patterns: [[Agent Architecture Patterns]]. Tasks: [[Build RAG index]], [[Prompt evaluation suite]], [[Shopify order sync]].
