---
id: acme-rfp-review
title: RFP Review
type: note
client: Acme Corp
project: Event Platform
tags:
- requirements
- pdf
demo: true
---
# RFP Review

Annotated client RFP. Highlights are stored as a non-destructive layer next to the PDF (`assets/acme-rfp.pdf.annotations.json`). The original file stays untouched.

![[assets/acme-rfp.pdf]]

## Extracted Highlights & Annotations

### Page 1

- **Highlight (amber)**: "R1: Events must reach the data warehouse within 3 seconds." — _Note:_ Hard SLA, drives the queue design ^hl-hl-r1
- **Highlight (amber)**: "R2: All integrations must authenticate via SSO (Azure AD)." ^hl-hl-r2
- **Highlight (green)**: "R3: The platform must run in an EU data center." ^hl-hl-r3

### Page 2

- **Highlight (amber)**: "Order events are delivered as webhook JSON to an n8n workflow." ^hl-hl-webhook
- **Handwritten note (OCR)**: CDC instead of polling? Ask Dana ^hl-ink-cdc
