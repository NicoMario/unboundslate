---
id: db-acme-deals
title: Deals
type: database
client: Acme Corp
source:
  folder: clients/acme-corp/deals
properties:
- key: status
  name: Stage
  type: select
  options: [Lead, Proposal, Negotiation, Won, Lost]
- key: value
  name: Value
  type: number
  format: euro
- key: probability
  name: Probability
  type: number
- key: weighted
  name: Weighted
  type: formula
  formula: value * probability / 100
  format: euro
- key: start_date
  name: Opened
  type: date
- key: due_date
  name: Close date
  type: date
- key: owner
  name: Owner
  type: person
- key: tags
  name: Tags
  type: multi_select
  options: [platform, ai, support]
- key: delivery
  name: Delivery
  type: relation
  inverse: deal
views:
- name: Pipeline
  kind: board
  group_by: status
- name: All deals
  kind: table
  sort:
  - key: value
    desc: true
- name: Open
  kind: table
  filter:
  - key: status
    op: ne
    value: Won
- name: Calendar
  kind: calendar
  date_by: due_date
- name: Timeline
  kind: timeline
  date_by: start_date
  end_by: due_date
demo: true
---
# Deals

The sales pipeline for Acme Corp. Every deal is a note in `deals/` with its values in the frontmatter, so it can be linked, embedded and read by agents (`query_database`). Weighted value = value × probability.
