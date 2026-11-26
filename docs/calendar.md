# Calendar: Google Calendar sync, time-blocking and meeting notes (Phase 7, Epic 4)

## Before

Until Phase 7 the Calendar screen was a read-only day view of time blocks. Blocks lived in the `blocks:` frontmatter list of one `type: event` note per day (`calendar/2026-11-25-time-blocks.md` in the demo vault), written by hand or by an agent, and Today read them through `time_blocks` (`core/schedule.rs`). There was no Google Calendar connection, no way to drag a task into the calendar, no planning help, and meeting notes were ordinary notes without a link to an event. The reason was order: the node engine, the editors, Work and the canvas came first (Phases 1–6), and the calendar was planned as its own phase on top of them.

## Now

### What you can do

- **Connect Google Calendar** (Calendar → Connect Google / Settings): sign in in the browser, pick which calendars to sync, per account. Several Google accounts work side by side.
- **See the week or a day** on a hairline hour grid: Google events (with colour, location, Meet link, attendee count, a "queued" marker while a change is not on Google yet), time blocks for tasks, all-day events in the row under the day header, and the now line.
- **Drag a task** from the backlog (open tasks, best first, blocked ones last) into a slot: a time block as long as the task's `duration_minutes` appears, is written to Google (to the calendar chosen under "Time blocks go to"), and the task gets `gcal_event_id`. Undo with ⌘Z or the toast.
- **Move and resize** blocks and events with the pointer (15-minute steps, also across days in the week view). The change goes to Google; Undo moves it back.
- **Click an event** to open its meeting note, created the first time from the "Meeting note" template with attendees, the client and the agenda from the event description. Clicking a time block opens its task.
- **Plan day / Plan week**: the smart schedule proposes blocks for open tasks in your free time. Nothing is written until **Run**; **Undo** removes every block again, on Google too.
- **Action items** (`- [ ] …`) in a meeting note become tasks of the meeting's client a few seconds after you stop editing, with a link back to the meeting; ticking the box marks the task done.

### Architecture

```mermaid
flowchart LR
    subgraph ui["Calendar screen (src/screens/Calendar.tsx, src/calendar/)"]
        backlog[Backlog] -->|drag| grid[Grid]
        grid -->|move / resize / click| cmds
        plan[PlanPanel<br/>Plan → Run → Undo] --> cmds
        settings[Settings] --> cmds
    end
    cmds["Tauri commands<br/>src-tauri/src/app_calendar.rs"] --> core
    subgraph core["core/gcal"]
        store["store.rs<br/>event notes ↔ fields ↔ Google JSON"]
        sync["sync.rs<br/>delta sync, merge, queue"]
        sched["scheduler.rs<br/>pure smart schedule"]
        planning["planning.rs<br/>work items + busy time"]
        meeting["meeting.rs<br/>meeting notes, tasks"]
        tools["tools.rs<br/>MCP tools + schema"]
        api["CalendarApi trait"]
        google["google.rs<br/>GoogleApi (ureq) + OAuth PKCE"]
        fake["fake.rs<br/>FakeCalendar (tests)"]
    end
    sync --> api
    api --> google
    api -.tests.-> fake
    google <-->|HTTPS| gcal[(Google Calendar API v3)]
    store <--> vault[("vault<br/>calendar/yyyy/mm/*.md")]
    keychain[(macOS Keychain<br/>refresh tokens)] --- cmds
    mcp["MCP: list_events, get_free_slots,<br/>propose_schedule, schedule_task"] --> tools
```

### Events in the vault

Every synced event is one Markdown note under `calendar/<yyyy>/<mm>/<date>-<title>.md`, so agents read it like any other note:

```yaml
---
id: n-4f1c2a9e0b7d
title: Acme weekly sync
type: event
client: Acme Corp                # from the attendee e-mail domains
start: 2026-11-25T12:15          # local time; all-day: 2026-11-25 with all_day: true
end: 2026-11-25T12:45            # all-day: the last day (inclusive)
time_zone: Europe/Berlin
location: Room 4.12
meet_url: https://meet.google.com/abc-defg-hij
attendees:
- email: dana.reyes@acme.example
  name: Dana Reyes
  response: accepted
reminders: [popup 10]            # absent = the calendar's default reminders
recurrence: [RRULE:FREQ=WEEKLY;BYDAY=WE]
recurring_event_id: …            # instances of a series
color: '7'                       # Google colorId 1–11
free: true                       # shown as free, does not block time
task: task-gh-142                # time blocks only
meeting_note: Acme weekly sync 2026-11-25
gcal_event_id: …
gcal_account: alex.morgan@example.com
gcal_calendar: primary
---
# Acme weekly sync

The description: everything below the title heading.
```

Field parity: title, start/end (timed and all-day, with the event's time zone; times are shown in the Mac's local time), attendees with name and response, location, Google Meet link (`hangoutLink` / `conferenceData`, read-only), reminders, description (Google's HTML is converted to Markdown), recurrence (the RRULE of the series is kept on every instance; instances come from `singleEvents=true`), colour and free/busy. Notes without `gcal_account` are local only. The older `blocks:` lists are still read (kind `legacy`, read-only on the grid). `time_blocks` (Today) now returns timed events too; all-day and free events are left out there.

### Sign-in: OAuth 2.0 for installed apps with PKCE

```mermaid
sequenceDiagram
    participant U as User
    participant A as UnboundSlate (Rust)
    participant B as Browser
    participant G as Google
    U->>A: Connect Google
    A->>A: bind 127.0.0.1:<random port>, PKCE verifier + S256 challenge, state
    A->>B: open accounts.google.com/o/oauth2/v2/auth?client_id&redirect_uri=http://127.0.0.1:port&code_challenge&state&access_type=offline&prompt=consent
    B->>G: sign in, consent (scope calendar)
    G-->>B: 302 to http://127.0.0.1:port/?code&state
    B->>A: GET /?code&state (loopback listener)
    A-->>B: "You can close this tab"
    A->>G: POST oauth2.googleapis.com/token (code, code_verifier, client_id[, client_secret])
    G-->>A: access token + refresh token
    A->>G: calendars/primary (account e-mail), users/me/calendarList
    A->>A: refresh token → Keychain (service dev.unboundslate.gcal, account = e-mail)
```

The refresh token is the only long-lived secret; it is stored in the macOS Keychain per account and never in the vault. Access tokens are kept in memory and refreshed when they expire. The OAuth client ID (yours, see below) is stored in `.unboundslate/calendar.json`; the optional client secret goes into the Keychain (account name `oauth-client-secret`). Set `UNBOUNDSLATE_KEYCHAIN_SERVICE` to use another Keychain service name (a second profile, testing). The code is in `core/gcal/google.rs` (`pkce`, `auth_url`, `parse_redirect`, `authorize`, `refresh`).

### Two-way delta sync

```mermaid
flowchart TB
    start([Every 5 min, on app focus, after an edit, or Sync]) --> outbox
    outbox["1 · Outbox: compare every event note with the last agreed fields<br/>(.unboundslate/calendar-state.json)<br/>new note → insert · changed → patch · note gone → delete<br/>written to .unboundslate/calendar-queue.json"] --> push
    push["2 · Push<br/>insert with our own id (409 = already there)<br/>patch with If-Match: etag<br/>delete with If-Match"] -->|412| merge["fetch the event, three-way merge,<br/>send what is left"]
    push -->|offline / 5xx / 429| keep["stop, keep the queue,<br/>attempts + 1, last error"]
    push --> pull
    merge --> pull
    pull["3 · Pull: events.list(singleEvents, syncToken)"] -->|410 Gone| full["drop the token, full listing from 30 days back;<br/>known events missing from it are deleted"]
    pull --> apply
    full --> apply
    apply["cancelled → note to the vault trash<br/>own write coming back (same etag) → skip<br/>changed → three-way merge into the note<br/>new → new note (client from domains)"] --> save["store nextSyncToken and the agreed fields"]
```

- **Delta sync:** `events.list` with `singleEvents=true`; the first run lists from 30 days back (`timeMin`), later runs send the stored `syncToken` and get only changes, including cancelled events. A `410 Gone` means the token expired: the sync drops it and lists everything again; events it knew that are missing from the full listing count as deleted. Events further than 180 days ahead or 30 days back are not written as notes.
- **Local edits** are detected by comparing the note with the fields both sides last agreed on, so edits by hand, by agents (`write_note`) or by Undo are all pushed. A patch only sends the fields that changed; instances of a series never send `recurrence`.
- **New events get their id locally** (base32hex, `us…`), so a block exists in the vault and in the task's `gcal_event_id` before Google has seen it, and a retried insert cannot create a duplicate.
- **Offline queue:** if Google cannot be reached (network, timeout, 5xx, rate limit), the push stops and the pending changes stay in `.unboundslate/calendar-queue.json` with the number of attempts and the last error (visible under Calendar → Settings and as "n queued" in the header). Several edits to the same event while offline collapse into one patch. The queue is recomputed from the files on every run, so it cannot drift from what the notes say.
- **Conflict rule** (an event changed on both sides since the last sync), like GitHub's "closed wins" rule but per field: fields are merged one by one against the last agreed state (start, end, all-day and time zone move together as "time"). A field changed on one side takes that side's value; a field changed on **both** sides takes **Google's value**, because that is what the other attendees see. The local version of the note is copied to `.unboundslate/trash/<time>-conflict/` and the conflict is reported. **Deletion wins** on both sides: an event deleted on Google sends its note to the vault trash (recoverable); a deleted note deletes the event on Google, even if it changed there meanwhile (412 is retried without `If-Match`). Events you cannot edit (403, e.g. organised by someone else) follow Google and the local change is reverted (copy in the trash).
- **Background sync** runs every `interval_minutes` (5) in the desktop app, after every local calendar edit, when the window gets focus (at most once a minute) and with "Synced hh:mm" in the header.

### Why there are no push notifications

Google Calendar push notifications ("watch" channels) deliver changes as HTTPS POST requests to a webhook address that Google can reach: a public domain with a valid TLS certificate. A local-first desktop app has no such address: it runs behind NAT on `127.0.0.1`, and exposing it would need a relay server or a tunnel, i.e. a cloud component that sees calendar change notifications, which goes against the local-first promise. UnboundSlate therefore uses the documented alternative: incremental sync with `syncToken`, which is cheap when nothing changed (one small request per calendar), every 5 minutes, plus sync on window focus and right after each local edit. In practice a change made on the phone shows up when you come back to the app. A future optional relay (for example on a self-hosted server) could receive webhooks and only poke the app to sync; it would not need to see event contents.

### Smart schedule

`core/gcal/scheduler.rs` is a pure, unit-tested function (`propose(tasks, busy, from, days, options) → Plan`); `planning.rs` collects its input.

1. **Free slots:** working hours on working days (Settings; default Mon–Fri 09:00–17:30) minus events and blocks widened by the buffer (10 min), from now on (rounded up to 15 minutes). All-day and free events do not block time.
2. **Order:** blocked tasks (open blockers or `status: blocked`) are left out with the reason; tasks due within the range (+1 day) come first, earliest deadline first; then by effective priority score (client tier, deadline, leverage, manual priority from the priority engine); ties by how many tasks they unblock.
3. **Placement:** each task's remaining estimate (`duration_minutes` minus time already blocked; 60 min when there is none, said in the reason) goes greedily into the earliest free slots before its deadline, in pieces of at most 120 and at least 30 minutes, at most 4 h per task per day, with the buffer after each piece and no leftover crumb shorter than a minimum block. A piece that only fits after the deadline is marked late (amber). What does not fit is listed with "x of y min fit" or "No free slot".

The plan is shown as dashed outlines on the grid and as a list with reasons. **Run** writes all blocks in one logged action (`agent-log.jsonl`, tool `schedule`, agent "Smart schedule"); **Undo** reverts that action (the block notes go to the trash, the tasks get their old `gcal_event_id` back) and the next sync deletes the events on Google.

### Meeting notes

`core/gcal/meeting.rs`. Clicking an event (or `calendar_meeting_note`) creates once a `type: meeting` note from the "Meeting note" template (`templates/meeting-note.md`) in `clients/<client>/meetings/`: title `<event> <date>`, header with the event's weekday, date and time, a line with the event link, Meet link and location, the attendees (name, e-mail, answer) and the agenda from the description as a numbered list. The note gets `gcal_event_id`, `event`, `attendees`, `due_date` and `duration_minutes`; the event gets `meeting_note`. The client comes from the event's `client`, else from the attendees' e-mail domains: first the Settings map (`acme.example = Acme Corp`), then client notes with a `domains:` list (your own domain is ignored).

Every `- [ ] item` (outside code blocks) becomes a task in `clients/<client>/tasks/` with `source_meeting`, `meeting_item` (a slug of the text) and a link back ("From the meeting [[…]]"). Quick-capture syntax in the item works (`Send the matrix fri 30m` → due Friday, 30 min). Matching by `meeting_item` makes it idempotent; ticking a box marks its task done; `- [ ] [[Existing task]]` is skipped. In the desktop app this runs 15 s after the last save of a meeting note (so half-typed items do not become tasks).

### Agents (MCP)

| Tool | Kind | What it does |
| --- | --- | --- |
| `list_events` | read | Events and blocks in a range (`from`, `days`, `calendar`, `client`), with a Markdown agenda |
| `get_free_slots` | read | Free slots in working hours after events and buffers (`from`, `days`, `min_minutes`) |
| `propose_schedule` | read | The smart-schedule plan for a day or week, with reasons and what was left out |
| `schedule_task` | write | Time-block a task at `start` or the first free slot (`minutes`, `dry_run`); logged and undoable via `undo_agent_change` |

`get_schema` has a `calendar` section describing the event notes, the sync, time blocks, meeting notes and settings.

### Tauri commands

`calendar_status`, `calendar_save_settings`, `calendar_connect`, `calendar_disconnect`, `calendar_sync`, `calendar_events`, `calendar_create_block`, `calendar_move_event`, `calendar_delete_event`, `calendar_propose`, `calendar_apply_plan`, `calendar_undo`, `calendar_free_slots`, `calendar_meeting_note`; event `calendar-sync` (the report) and `meeting-tasks`. TypeScript bridge: `src/lib/calendarApi.ts`; pure grid geometry: `src/lib/calendarModel.ts` (tested).

### Create your own OAuth client ID (step by step)

UnboundSlate does not ship a Google client ID: you create your own, so your calendar data only flows between your Mac and Google.

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project (top bar → project picker → **New project**, e.g. "UnboundSlate").
2. **APIs & Services → Library**, search **Google Calendar API**, open it and click **Enable**.
3. **APIs & Services → OAuth consent screen** (in the newer console: **Google Auth Platform → Branding / Audience**): choose **External** (or **Internal** for a Google Workspace organisation), enter an app name (e.g. "UnboundSlate (personal)"), your e-mail as support and developer contact, and save.
4. Under **Audience → Test users** add every Google account you want to connect (while the app is in *Testing*).
5. **Data access / Scopes**: add `https://www.googleapis.com/auth/calendar` (shown as "See, edit, share and permanently delete all the calendars you can access using Google Calendar").
6. **APIs & Services → Credentials → Create credentials → OAuth client ID**, application type **Desktop app**, any name. Google shows a client ID (`…apps.googleusercontent.com`) and a client secret.
7. In UnboundSlate open **Calendar → Connect Google**, paste the client ID (and the client secret; it is stored in the Keychain), and click **Connect Google**. Your browser opens; sign in, allow access, and return to the app. The redirect to `127.0.0.1:<port>` needs no extra setup: desktop clients accept any loopback port.
8. Tick the calendars to sync and choose where time blocks go. Repeat **Add an account** for further Google accounts (each must be a test user while the app is in Testing).

Never commit the client ID or secret to a repository; they live in the vault's `.unboundslate/` (git-ignored) and in the Keychain.

## Watch out for

- **Testing mode tokens expire after 7 days.** While the OAuth consent screen is in *Testing*, Google revokes refresh tokens after a week; the account then shows "Sign in again". Publishing the app (Audience → *In production*) avoids that; for personal use Google shows an "unverified app" warning you can click through, and verification is only needed for wider distribution.
- **Revoked access:** if you remove UnboundSlate under [myaccount.google.com/permissions](https://myaccount.google.com/permissions) or Google returns no refresh token, connect again (the consent prompt is forced every time so a refresh token is always issued).
- **Not real-time:** without webhooks, a change made elsewhere arrives within the sync interval or when you focus the app. Two edits of the same field on both sides within one interval end with Google's value (the local version is in the trash).
- **Recurring series:** moving or editing an instance creates an exception on Google for that instance only. Changing `recurrence` of a series from the vault is not possible (the vault only holds instances); edit series rules in Google Calendar.
- **Descriptions:** Google's HTML descriptions are converted to Markdown in the note. If you then edit the description locally, Google receives the Markdown text.
- **Attendees:** sync never sends invitations (`sendUpdates=none`). Adding attendees in the note adds them on Google silently.
- **Window:** events older than 30 days or more than 180 days ahead are not written as notes (Settings file: `past_days`, `future_days`). Notes stay when an account is disconnected; disconnecting only removes the Keychain entry and stops syncing.
- **Meeting-note tasks:** an item that is edited after its task was created becomes a new task (the old one stays); rename the task instead. The extraction runs in the desktop app, not in the headless MCP server.
- **Time zones:** times in notes are the Mac's local wall-clock time at the moment of the sync; each event keeps its `time_zone` for Google. After you change the Mac's time zone, existing notes keep the old wall-clock times until the event changes on Google (a time zone aware note format is an open point). If `.unboundslate/calendar-state.json` is lost, the next sync re-links the existing notes to their events (Google's version wins) instead of creating duplicates.
- **Calendar lists:** read-only calendars (holidays, other people's calendars shared to you) can be synced for reading; time blocks can only go to calendars where you are owner or writer.
- Not built yet: free/busy of other people, creating Google Meet links for new events, a separate "focus time" event type, and drag and drop from the Work board straight into the calendar (the Calendar backlog covers it).

## Sources

The implementation follows Google's API and OAuth documentation and the OAuth RFCs below. The links are the reference pages the design is based on; they were not re-fetched during this session.

- Google Calendar API v3 reference: https://developers.google.com/workspace/calendar/api/v3/reference
- Events resource (fields, `singleEvents`, `syncToken`, `timeMin`, `If-Match`): https://developers.google.com/workspace/calendar/api/v3/reference/events
- Synchronize resources efficiently (incremental sync, 410 Gone): https://developers.google.com/workspace/calendar/api/guides/sync
- Push notifications (why a public HTTPS webhook is needed): https://developers.google.com/workspace/calendar/api/guides/push
- Version resources (etags, 412 Precondition Failed): https://developers.google.com/workspace/calendar/api/guides/version-resources
- Recurring events (instances, `recurringEventId`): https://developers.google.com/workspace/calendar/api/guides/recurringevents
- Create events (client-specified ids, conference data): https://developers.google.com/workspace/calendar/api/guides/create-events
- Handle API errors (403 rate limits, 409, 410, 5xx backoff): https://developers.google.com/workspace/calendar/api/guides/errors
- Event colours: https://developers.google.com/workspace/calendar/api/v3/reference/colors
- OAuth 2.0 for iOS & desktop apps (loopback redirect, PKCE, client secret): https://developers.google.com/identity/protocols/oauth2/native-app
- Refresh token expiration (Testing mode, 7 days): https://developers.google.com/identity/protocols/oauth2#expiration
- RFC 7636, Proof Key for Code Exchange (S256, test vector used in the tests): https://www.rfc-editor.org/rfc/rfc7636
- RFC 8252, OAuth 2.0 for Native Apps (loopback interface redirection): https://www.rfc-editor.org/rfc/rfc8252
- keyring crate (macOS Keychain): https://docs.rs/keyring
