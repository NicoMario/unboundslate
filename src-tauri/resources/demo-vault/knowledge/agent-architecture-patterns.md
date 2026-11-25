---
id: kb-agent-patterns
title: Agent Architecture Patterns
type: note
tags:
- agents
- architecture
demo: true
---
# Agent Architecture Patterns

Internal knowledge of Slatehouse Labs.

## Workflow first

Prefer deterministic workflows (n8n) with an LLM step over free-running agents when the process is known. ^workflow-first

## Tool design

Small, typed tools with clear names beat one generic "do anything" tool.

Used in: [[Architecture Workshop]], [[Support Agent Concept]].
