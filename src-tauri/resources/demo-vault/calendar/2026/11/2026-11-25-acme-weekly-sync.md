---
id: event-acme-weekly
title: Acme weekly sync
type: event
client: Acme Corp
project: Event Platform
start: 2026-11-25T12:15
end: 2026-11-25T12:45
time_zone: Europe/Berlin
meet_url: https://meet.google.com/abc-defg-hij
attendees:
- email: dana.reyes@acme.example
  name: Dana Reyes
  response: accepted
- email: alex.morgan@slatehouse.example
  name: Alex
  organizer: true
recurrence:
- RRULE:FREQ=WEEKLY;BYDAY=WE
recurring_event_id: demo-gcal-acme-weekly
color: '7'
gcal_event_id: demo-gcal-acme-weekly-20261125
gcal_account: alex.morgan@slatehouse.example
gcal_calendar: primary
demo: true
---
# Acme weekly sync

Agenda:

- Webhook pipeline status
- Latency budget for R1
- Open questions on SSO
