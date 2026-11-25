---
id: acme-architecture-workshop
title: Architecture Workshop
type: note
client: Acme Corp
project: Event Platform
status: verified
tags:
- architecture
- workshop
relations:
- type: related
  target: RFP Review
block_ids:
- ingest-flow
- eu-hosting
demo: true
---
# Architecture Workshop

Results of the on-site workshop with Acme on 24 November 2026. The board lives in [[architecture-workshop.canvas.json|System Architecture]].

## Data Flow

Order events leave the webshops as webhook JSON, are validated in n8n and land in the event queue before the warehouse loader writes them to Postgres. ^ingest-flow

> [!note] Latency budget
> R1 in the RFP demands 3 seconds end to end, so the queue must not batch longer than 500 ms.

## Hosting

All components run in the EU (Frankfurt) because of requirement R3. ^eu-hosting

## Decisions

- Use n8n for integrations, not custom code → [[Agent Architecture Patterns]]
- SSO through Azure AD → [[SSO integration with Azure AD]]

$$
\text{latency} = t_{webhook} + t_{queue} + t_{load} \leq 3\,\text{s}
$$
