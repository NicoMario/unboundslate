# Teardown: Trello (state November 2026)

Research note for UnboundSlate's Work area, in particular the Board. Written 26 Nov 2026. Facts marked *(observed)* come from using the product and its public UI; facts marked *(reported)* come from third-party reports and could not be checked first hand; everything else is from Atlassian's own documentation, linked under Sources. Pixel values are measured from the web client's rendered CSS at 100 % zoom and can drift by a pixel or two between releases.

## Summary

Trello is the reference for "a board that feels light". It has fewer features than Jira, Linear or Notion. It feels airy because it fixes a few things that most boards get wrong:

1. **Cards are physical objects.** Each card is a separate white tile (8 px radius, 1 px bottom shadow) on a grey list. Lists are fixed at 272 px, sit 12 px apart on a coloured or photo background, and scroll sideways. The board never squeezes columns to fit the window.
2. **Drag and drop has physics.** The card you pick up tilts about 4°, gets a larger shadow and follows the pointer. The other cards slide apart to show a grey slot exactly where it will land, and the board scrolls by itself at the edges. Order inside a list is first-class (every card has a `pos`).
3. **Capture costs nothing.** Every list ends in "+ Add a card". The composer stays open after ⏎, so you type, ⏎, type, ⏎. `n` on a hovered card opens a composer right below it. Pasting several lines offers to make one card per line.
4. **The front is calm and the back is complete.** The card front shows only badges that have a value: due chip, description, comments, attachments, checklist n/m, members. Everything else lives on the card back, a modal that opens in place.
5. **Everything has a single-key shortcut** while you hover a card (space, `m`, `l`, `d`, `e`, `c`, `t`, `,` `.`, number keys for labels), so power users never open the card.

Since 2024–2025 Atlassian has moved Trello toward **personal productivity**. Inbox (capture from email, Slack, Teams, mobile, browser) and Planner (calendar timeboxing) were added, followed by a bottom switcher bar and a new card back. The May 2025 redesign drew a large backlash ("worst in tech history" threads), and Atlassian product managers told team users to go to Jira. In 2026 Trello added an official MCP server (Jul 2026), seven AI features (Jul 2026, including AI-built boards, card merge by drag and due dates parsed from titles) and OAuth 2.0 with scopes (Sep 2026).

For UnboundSlate the lesson is narrow and actionable. Our board already has more model than Trello's: status/field columns, swimlanes, WIP, points, PRs. It is missing Trello's **spatial and physical layer**: real card tiles, fixed column widths, a placeholder-slot drag with reorder, an inline composer per column, hover quick-edit and single-key commands. The density difference is visible in code. Our columns are `minmax(176px, 1fr)` and the cards are rows separated by hairlines (`border-t border-line`), not tiles with gaps.

## Feature inventory

### Epic 1: Board canvas and lists

| Feature | Detail |
| --- | --- |
| Board background | A solid colour or a full-bleed photo (Unsplash picker, own upload on paid plans). The header bar and list chrome take an automatically chosen dark or light tint so text stays readable. The background stays visible in the gaps between lists, and that is a large part of the "airy" feeling *(observed)*. |
| List width | Fixed **272 px** (unchanged since about 2016). Lists never stretch or shrink with the window; extra width shows background, and lists that do not fit scroll sideways *(observed)*. |
| List gap and padding | About 12 px between lists and 8 px padding inside a list; cards sit 8 px apart vertically. The list has 12 px radius and a light grey background (`#F1F2F4` in the light theme, `#101204` in dark) *(observed)*. |
| List height | A list grows to the viewport height, then scrolls inside itself. The header and "Add a card" footer stay fixed; the board itself does not scroll vertically. |
| List header | Title at 14 px semibold. Click it to rename it in place (⏎ saves, Esc cancels). A "…" menu holds: Add card, Copy list, Move list, Watch, Sort by (date created, name, due date), Move all cards, Archive all cards, Archive list, list colour, collapse, Butler rules for this list. |
| Add list | A semi-transparent "+ Add another list" tile at the right end. The composer stays open after ⏎, so lists can be created in a row. |
| Collapsed lists (Standard+, 2024) | The collapse icon in the header turns the list into a narrow vertical strip (about 40 px wide). The title runs vertically with the card count under it, and you can drop cards onto the strip. Collapsing is per user, not per board. |
| List colours (Standard+, 2024) | Ten list background tints (green, yellow, orange, red, purple, blue, teal, lime, pink, grey) for visual grouping. Text contrast stays automatic. |
| List limits (WIP) | Was a separate Power-Up and is now built into the list menu on paid plans. When a list holds more cards than its limit, the list background turns yellow or red and the header shows "n/limit". It is advisory only; you can still drop cards. |
| Horizontal scroll | Shift + scroll wheel, a trackpad swipe, or click-drag on empty background (pan by grabbing the canvas). Dragging a card to the edge auto-scrolls. |
| Board menu (`w`) | A right-side panel with About, Activity, Archived items, Settings, Background, Custom Fields, Automation, Power-Ups, Labels, Stickers, Make template, Print/export, Copy board, Close board. |
| Starred boards, recent boards | Star icon; the board switcher (`b`) searches by name with fuzzy matching. 2025 added a pinnable board switcher on the left, after complaints. |
| Bottom switcher bar (2025) | Floating bar with Inbox, Planner, Board and Switch boards toggles. It can be hidden after feedback; `g` then `i` switches to Inbox. |

### Epic 2: Card front (the tile)

| Element | Detail |
| --- | --- |
| Tile | White (light) or `#22272B` (dark). 8 px radius, 0 1px 1px shadow, 8 px top and bottom and 12 px side padding, minimum height about 36 px. Hover darkens the background a little and reveals a pencil (quick edit) at top right. Since 2024 a round "mark complete" checkbox also fades in to the left of the title on hover *(observed)*. |
| Title | 14 px / 20 px, wraps freely (no clamp). Markdown is not rendered on the front, except that emoji render. |
| Labels | Coloured pills above the title. Collapsed mode shows 40 × 8 px bars without text; expanded mode shows 16 px tall pills with text. Clicking any label toggles all labels board-wide, and `;` does the same. There are 30 colours (10 hues × subtle, normal, bold) plus a colour-blind mode that adds stripes and patterns. |
| Cover (attachment or colour) | Two sizes. **Normal**: an image band above the title (height follows the image ratio, capped at about 260 px) or a 32 px colour strip. **Full**: the whole card fills with the colour or image and the title sits over it in 16 px bold. Users treat full covers as section headers or dividers inside a list. |
| Badges row (only non-empty ones) | Watching (eye), due/start date chip, description (≡), comments (count), attachments (paperclip count), checklist (☑ done/total), location pin, votes, custom fields marked "show on front", and Power-Up badges. Icons are 16 px with 12 px text and wrap onto a second line. |
| Due date chip | Grey when due later. **Yellow** when due within 24 h. **Red** when overdue (lighter red within the first hour, then solid red). **Green** when the "complete" checkbox is ticked. Hovering the chip shows a checkbox you can tick to complete, so the chip itself is a control. |
| Checklist badge | "2/5"; turns green when all items are done. Since the 2024 advanced checklists (Standard+), each item can carry its own due date and assignee, and those show on the front as "next item due". |
| Members | Avatars at bottom right, 24 px circles that overlap. Initials appear when there is no photo. |
| Completed card | With the round checkbox ticked, the title gets a green tick. The card stays in place until moved or archived; it is not struck through *(observed)*. |
| Card aging (Power-Up) | Inactive cards fade in steps (regular mode: opacity drops after 1, 2 and 4 weeks without activity). Pirate mode yellows and cracks the tile instead. It is a passive, ambient staleness signal and needs no column. |
| Mirror cards (2023, Standard+) | One card shown on several boards. A mirror has a small "mirror" glyph, edits sync, and the mirror sits in its own list position. Typical use is a personal board that mirrors work cards. |
| Link cards / Smart links | Paste a URL as a card title and it renders as a rich preview card (Loom, YouTube, Figma, Google Docs, Jira, GitHub). The preview follows the link's live state. |
| Board cards | A card that points to another board, with its background thumbnail. |
| Dashcards (Premium) | A card that shows a live count from a saved filter ("12 overdue cards assigned to me"). Clicking it applies the filter. |
| Separator trick | Users write cards titled "--- Today ---" or use full colour covers as section separators inside a list. Trello has no native sections. |
| Card numbers | Every card has a short id (`#123`), hidden by default and visible with a Power-Up or CSS. |

### Epic 3: Quick edit (without opening the card)

- **Pencil on hover** or `e`: the tile lifts into an overlay. The title becomes a textarea in place, the board dims, and a column of buttons appears to the right: *Open card, Edit labels, Change members, Change cover, Edit dates, Move, Copy, Mirror, Archive*. ⏎ saves the title and Esc cancels *(observed)*.
- **Right-click on a card** (2024+) opens the same menu as a context menu.
- **Hover + key** with no overlay at all: `space` assign or unassign yourself, `m` members picker, `l` labels picker, `d` due date picker, `c` archive, `t` edit title, `s` watch, 1–9 toggle the label of that colour index, `,` and `.` move the card to the previous or next list.
- **Cmd/Ctrl+C, X and V** on a hovered card copy, cut and paste cards, also across boards.
- The "complete" tick on hover marks a card done in one click.

### Epic 4: Card back (detail)

The 2025 redesign turned the card back from a narrow modal into a **wide two-pane dialog**. The left side holds title, actions and content; the right side holds comments and activity. Users can switch the right pane to a full-width layout, and since mid-2025 they can also choose to open cards in a side panel *(reported)*.

| Section | Detail |
| --- | --- |
| Header | Cover (with "Cover" button), title (click to edit), "in list X" (clickable: opens Move), "complete" round checkbox. |
| Action row (2025: chips under the title) | + Add (labels, dates, checklist, members, attachment, custom fields, location), Labels, Dates, Checklist, Members, Attachment. Each opens a popover anchored to the chip. |
| Labels | Popover with search, colours, create/edit, colour-blind patterns. |
| Dates | Start date, due date and due time, a reminder (none, at time, 5 min to 2 days before), and recurring due dates (2025). |
| Members | Workspace members; the board search adds people by email. |
| Description | Rich-text editor with a Markdown toggle (formatting, tables, code, @mentions, /commands since 2024). It is collapsed to about 12 lines with "Show more". |
| Custom fields (Standard+) | Text, number, date, checkbox, dropdown. Each can be set to "show on front" and becomes a badge there. |
| Attachments | Files (10 MB on Free, 250 MB on paid), links, previews, "make cover", and Google Drive/Dropbox/OneDrive pickers. |
| Checklists | Several per card. Items are reorderable by drag, can be converted to cards, can have a due date and assignee (Standard+), and can hide checked items. AI "generate checklist" (Atlassian Intelligence, 2024; free to Standard+ in 2026). |
| Activity | Comments (rich text, reactions, @mentions, edit/delete) and a "Show details" toggle for the history of moves, dates and members. |
| Power-Up sections | Each enabled Power-Up adds a section or button (GitHub PRs, Google Drive, Jira issues, Slack). |
| Sidebar actions | Move, Copy, Mirror, Make template, Archive, Share (link, email-to-card address, embed), Watch. |

### Epic 5: Capture: add-card flow, Inbox, Planner

**Add-card flow (board)** *(observed)*

1. Click "+ Add a card" at the bottom of a list (also the `+` icon in the list header for "add to top"). A textarea opens in place, already focused, with the same width and padding as a card.
2. Type a title and press ⏎. The card is created and **the composer moves below it, still focused and empty**. Shift+⏎ inserts a newline; Esc or a click outside closes it.
3. Inline smart tokens while typing: `@name` adds a member, `#label` adds a label, `^` sets the position (`^top`, `^bottom`, `^3`), plus emoji `:shortcodes:`. Since Jul 2026 a date phrase in the title ("call Anna friday") is turned into a due date by AI (paid plans).
4. Pasting multiple lines offers "Create N cards / one card" in a prompt.
5. `n` while hovering a card opens a composer directly below that card, which is how you insert mid-list.
6. The template-card button next to "Add a card" creates a card from a card template.

**Inbox (Free+, GA Jan–May 2025)**

- A personal list that does not belong to a board. It is a left pane next to the current board, or a full screen of its own.
- Capture sources: the inline composer; forwarding email to a personal address (subject becomes the title, body the description, attachments come along); Slack and Microsoft Teams message actions ("Save to Trello Inbox"); the mobile share sheet and Siri; and a browser extension. **AI quick capture (2025 Q2, Standard+)** turns an email or Slack thread into a card with a summarised title and description and extracted action items.
- Triage: drag from the Inbox onto any list of the visible board, or use Move. Cards can be dated and labelled while still in the Inbox.
- Complaints: the Inbox takes a fixed left column and reduces how many board lists fit on screen; teams who run "no junk pile" processes do not want it. It can be hidden (2025 fix).

**Planner (Standard+, 2025)**

- A personal calendar pane (day or week) that syncs **Google Calendar and Outlook** (several accounts).
- Drag a card from a board or the Inbox onto a time slot to create a time block (an event that links back to the card). Resize changes the duration.
- 2026 AI: "recommended focus time" proposes blocks for cards with upcoming due dates into free calendar gaps.
- Planner and Inbox together form Trello's "capture → organise → schedule" loop, aimed at individuals rather than teams.

### Epic 6: Views (Premium+, per board and per workspace)

| View | Detail |
| --- | --- |
| Board | Default kanban. |
| Table | Spreadsheet of cards: list, labels, members, due date, custom fields; inline edit; sort and filter; the **workspace table** spans several boards. |
| Calendar | Month or week view of cards by due date (or start to due as spans). Drag to reschedule; you can add cards on a day. |
| Timeline | Gantt-like swimlanes grouped by list, label or member. Bars run from start to due; drag to move or resize. There are no dependencies and no critical path. |
| Dashboard | Tiles with bar, pie and line charts: cards per list, per label, per member, by due status, and over time. Few configuration options. |
| Map | Cards with a location on a map, with clustering. |
| Saved views and filters | Saved searches (Standard+); filtered workspace views can be saved and shared. |

**Filter (`f`)**: a popover with keyword, members (incl. "no members", "assigned to me"), card status (complete or not), due (no dates, overdue, due next day/week/month), labels (incl. none), activity (last week, 2 weeks, 4 weeks, no activity in 4 weeks), and match "any" or "all". Non-matching cards are **hidden**, not dimmed. A blue chip in the header shows the count and `x` clears the filter. **`q` toggles "only my cards"**.

### Epic 7: Butler automation (built in since 2019)

| Command type | Example | Notes |
| --- | --- | --- |
| Rules (trigger → actions) | "when a card is moved into list *Done* by anyone, mark the due date complete, remove all members and move the card to the top" | Triggers: card moved, added, created, label added, checklist complete, due date set, field changed, comment posted, email received. |
| Card buttons | A "Start" button on every card: move to *Doing*, join, set due in 2 days | Appear on the card back; one click runs a sequence. |
| Board buttons | "Weekly reset": archive *Done*, sort *Backlog* by due date | In the board header. |
| Scheduled commands | "every Monday at 9:00, create a card *Weekly review* in *To do*" | Daily, weekly, monthly, yearly, or on a weekday of the month. |
| Due date commands | "2 days before a card is due, add label *urgent* and post a comment @card" | Relative to the due date, start date or custom date fields. |
| Email reports | Scheduled email of matching cards | |
| Variables | `{cardname}`, `{username}`, `{date}`, `{duedate}`, `{listname}`, … | In comments, titles, descriptions. |
| Suggested automations | Butler watches repeated manual actions ("you've moved 3 cards to Done and then archived them") and offers a one-click rule. This is the most distinctive idea for us. | |
| Quotas | 250 command runs a month on Free, 1,000 on Standard, unlimited on Premium/Enterprise (2026 pricing page). | Hitting the limit pauses rules silently, a common complaint. |

The composer is sentence-based: you build "when … then …" out of dropdown chips, and the preview reads as English.

### Epic 8: Power-Ups and integrations

- Unlimited Power-Ups per board on every plan since 2021. There are 200+ in the directory: Calendar, Card Repeater, Card Aging, List Limits, Custom Fields (now built in), Voting, GitHub, Jira, Slack, Google Drive, Miro, Figma, Amazing Fields, Planyway (time tracking/Gantt), Crmble (CRM), Placker, Blue Cat Reports.
- The Power-Up SDK has capabilities (`card-badges`, `card-detail-badges`, `card-buttons`, `board-buttons`, `card-back-section`, `attachment-sections`, `list-actions`, `list-sorters`, `show-settings`, `on-enable`). Rendering changed in Nov 2025 with no functional difference.
- REST API plus webhooks; OAuth 2.0 3LO with granular scopes and short-lived tokens (Sep 2026; OAuth 1 remains for now).
- **MCP server (Jul 2026)** at `trello.com/mcp`, so Claude, ChatGPT and others can read and write boards, lists, cards and checklists.

### Epic 9: Templates

- Board templates (a gallery of thousands, community and official) and "Make template" on any board.
- Card templates: a card with a template flag, created from the composer's template icon.
- Workspace templates (Premium).
- AI board generation (Jul 2026, paid): describe the goal and get lists and cards. It started as the limited Jan 2026 "New Year's resolution board builder".

### Epic 10: AI (Atlassian Intelligence and later)

| Feature | Since | Plan |
| --- | --- | --- |
| Generate checklist, summarise card, brainstorm, rewrite/tone | 2024 | Premium, later Standard (2026) |
| AI quick capture (email/Slack → card with action items) | 2025 Q2 | Standard+ |
| AI board creation | Jul 2026 | Standard+ |
| Card merge by drag (drop a card onto another: titles, descriptions and metadata combined) | Jul 2026 | Standard+ |
| Due date from title | Jul 2026 | Standard+ |
| AI focus time in Planner | Jul 2026 | Standard+ |
| AI images for covers/backgrounds | Jul 2026 | Standard+ |
| `/widget` AI widget cards (live info cards) | Trello Labs, no date | — |

### Epic 11: Keyboard shortcuts (full list, web)

Atlassian's 2025 help page lists only a subset (`?`, `b`, `f`, `x`, `t`, `j`/`k`, `n`, `c`, Shift+scroll, `r`, `z`, Shift+`z`). The complete set below still works in the web client *(observed; the `,` `.` and number-key mappings come from the long-standing shortcuts page)*.

| Key | Action |
| --- | --- |
| `?` | Shortcut overlay |
| `b` | Board switcher (search) |
| `/` | Focus search |
| `f` | Filter popover |
| `x` | Clear all filters |
| `q` | Toggle "only my cards" |
| `w` | Toggle board menu (sidebar) |
| `g` then `i` | Go to Inbox (2025) |
| `←` `→` `↑` `↓` / `j` `k` | Move the selection between cards and lists |
| `⏎` | Open the selected card |
| `Esc` | Close the card, composer or popover; cancel an edit |
| `n` | New card below the hovered card |
| `e` | Quick edit (overlay) |
| `t` | Edit title |
| `space` | Assign or unassign yourself |
| `m` | Members picker |
| `l` | Labels picker |
| `1`–`9` | Toggle the label in colour position n (green, yellow, orange, red, purple, blue, …) |
| `;` | Toggle label names on all cards |
| `d` | Due date picker |
| `s` | Watch or unwatch |
| `c` | Archive the card |
| `,` / `.` | Move the card to the previous or next list (bottom) |
| `<` / `>` | Move the card to the previous or next list (top) |
| `@` | Mention autocomplete (comments, composer) |
| `#` | Label autocomplete in the composer |
| `^` | Position autocomplete in the composer |
| `Ctrl/⌘ + C / X / V` | Copy, cut or paste a card |
| `Ctrl/⌘ + ⏎` | Save a comment or description |
| `r` | Repeat the last action on another card |
| `z` / `Shift+z` | Undo / redo (cannot undo deletes) |
| `Shift + scroll` | Scroll horizontally |

### Epic 12: Changelog, last 12 months (Dec 2025 – Nov 2026)

| Date | Change |
| --- | --- |
| Nov 2025 | Power-Up UI component rendering updated (no functional change). |
| Jan 2026 | AI "New Year's resolution board builder", a limited test on 10 % of Free/Standard/Premium users. |
| 2026 (Q1–Q2) | AI card summarisation moved from Premium to Standard *(reported, pricingsaas)*. |
| 22 Jul 2026 | Official **MCP** support: assistants manage boards, lists, cards and checklists. |
| 30 Jul 2026 | Seven AI features for paid plans: board creation, card merge, generated checklists, focus time, due date from title, AI images; `/widget` cards to Trello Labs. |
| 15 Sep 2026 | OAuth 2.0 authorisation code grants with granular scopes, short-lived tokens and a new consent screen. |

Context from the year before (2025): new Trello with Inbox, Planner and the bottom switcher (beta Jan 2025, rollout May 2025); the redesigned card back; pinnable board switcher (Jul 2025, after feedback); hideable Inbox; recurring due dates; AI quick capture.

### Epic 13: Pricing (trello.com/pricing, Nov 2026)

| Plan | Price | Key limits |
| --- | --- | --- |
| Free | $0 | 10 collaborators per workspace, 10 boards per workspace, 10 MB per file, 250 Butler runs a month, unlimited Power-Ups, Inbox |
| Standard | $5 per user per month annually ($6 monthly) | Unlimited boards, 250 MB per file, 1,000 runs, AI, Planner, advanced checklists, mirroring, custom fields, list colours, collapsible lists, saved searches |
| Premium | $10 annually ($12.50 monthly) | Views (calendar, timeline, table, dashboard, map), workspace views, unlimited runs, AI, workspace templates, observers, admin and security |
| Enterprise | $17.50 annually (≈ $210 per user per year) | Unlimited workspaces, org permissions, Atlassian Guard SSO, multi-board guests |

The 2026 Atlassian price rise and usage billing (automation steps and Rovo credits from 3 Dec 2026) do **not** apply to Trello.

## What users love

- **Instant comprehension.** "Lists of cards you drag" needs no onboarding; G2 and Capterra reviews say "ease of use" more than anything else (G2 ease of use about 9.0/10).
- **Drag-and-drop feel.** The tilt, lift and slot feel tactile, and moving work is satisfying.
- **Visual identity per board.** Backgrounds, covers and coloured labels let you recognise a board at a glance.
- **Flexibility.** A board can be a CRM, a content calendar, a wedding plan or a sprint board. Lists are just lists.
- **Hover shortcuts.** Power users praise `space`, `m`, `l` and `d` on hover, plus `,` `.` to move without dragging.
- **Butler in plain language**, and the "suggested automations" that come from your own repetition.
- **A generous free plan** (historically; the 10-collaborator cap from 2024 reduced this).
- **Mobile apps** with offline read and quick add.

## What users hate / limits

| Complaint | Evidence |
| --- | --- |
| **2025 redesign** | Rollout 22 May 2025; a forum thread of nearly 200 posts; "worst UI update I've ever seen, including Windows 8" (Reddit, via The Register). Adding a member takes more clicks; comments were briefly missing; fonts and layout changed. A developer published a script to restore the old UI. |
| **Repositioning away from teams** | A Trello PM said it is becoming "an entirely different product" and suggested Jira for teams. Users read this as an upsell to Jira ($7.53 vs $5 at the time). |
| **Inbox eats board space** | The fixed left pane shows fewer lists; some teams' methods reject "junk pile" inboxes; people asked to hide the bottom bar. |
| **Scales poorly** | Boards with 500+ cards get slow; there is no hierarchy (no epics or subtasks beyond checklists); reporting is weak without Premium or Power-Ups. |
| **Paywalled basics** | Views, unlimited Butler runs and collapsible lists sit behind Standard or Premium; the free plan has a 10-collaborator cap (2024). |
| **Butler quotas and debugging** | Rules stop silently at the quota; the run log is thin. |
| **No dependencies or real Gantt** | The timeline has no dependency arrows or critical path; people use Planyway or Placker instead. |
| **Filters hide instead of dim** | Context is lost; filters are not saved per view on lower plans. |
| **Card back too heavy (2025)** | The wide modal covers the board; many asked for a side panel. |
| **Undo cannot reverse deletes** | Archive is the safe path; delete is final. |
| **Cloud only** | No offline editing on the web, data sits in Atlassian's cloud, and the export (JSON/CSV) is lossy for attachments. |

G2 rates Trello about 4.4/5 (13k+ reviews) and Capterra about 4.5/5 (23k+). The recurring cons are "limited features for complex projects", "gets messy with many cards", "reporting" and "price of Premium for views".

## Interaction notes: what makes drag and drop and capture feel good

```mermaid
sequenceDiagram
    participant U as User
    participant C as Card
    participant L as List
    participant B as Board
    U->>C: pointer down + move > 5 px
    C->>C: lift: rotate(4deg), shadow 0 8px 16px, opacity 1, cursor grabbing
    C->>L: source slot collapses (smooth 200 ms)
    U->>L: hover over target list
    L->>L: placeholder slot (card height, grey) opens at nearest gap, neighbours slide
    U->>B: near edge (≤ 60 px)
    B->>B: auto-scroll, speed grows with proximity
    U->>L: drop
    L->>C: card animates into slot (~150 ms ease-out), rotation back to 0
    L-->>U: change saved optimistically, toast only on failure
```

1. **Threshold before drag.** A few pixels of movement must happen before the drag starts, so a click still opens the card. HTML5 `draggable` gives you a fixed OS ghost image; Trello renders its own lifted clone (it moved from react-beautiful-dnd to Atlassian's **Pragmatic drag and drop** in 2023–24, and keeps a custom drag preview).
2. **The lifted card is the real card, tilted.** About 4° rotation and a bigger shadow signal "in hand". Opacity stays at 100 %; no translucent ghost.
3. **Placeholder slot, not a drop line.** The gap opens at the insertion point with the dragged card's height, so you see the final layout before you let go. Neighbours animate aside (about 200 ms).
4. **Order is a first-class value.** Every card has a float `pos`, and a drop sets `pos` to the midpoint of its neighbours (no renumbering of the list).
5. **Lists drag too**, by the header, with the same lift.
6. **Auto-scroll** horizontally at the board edges and vertically inside a tall list.
7. **Optimistic UI.** The move is applied instantly; a network failure rolls it back with a message.
8. **Drop on a collapsed list** or on the "Move" popover is the alternative for distant lists; keyboard `,` and `.` is the third route.
9. **Capture stays in flow.** The composer is in place, the same size as a card, and stays open after ⏎. Tokens (`@`, `#`, `^`) let one line carry the metadata. Pasting several lines splits them into cards.
10. **The front reveals controls on hover only**: pencil, complete-tick, due chip checkbox. The resting state is clean, and the controls are one move away.
11. **Density comes from rhythm, not size.** The card is small (14 px text) but separated by 8 px gaps on a contrasting list background, and lists sit 12 px apart on a coloured canvas. Three levels of figure and ground (canvas → list → card) make even a full board readable.

## Gap vs UnboundSlate

Legend: ✅ have it, ◐ partly, ✗ missing. Our state is from `src/work/Board.tsx`, `docs/work.md` and `docs/work-automation.md`.

| # | Trello capability | Us | Notes on UnboundSlate today |
| --- | --- | --- | --- |
| 1 | Cards as separate tiles (radius, gap, surface vs list background) | ✗ | Cards are full-width rows separated by `border-t border-line` with no gap, no tile and no list surface, which is the main reason the board feels cramped. |
| 2 | Fixed readable column width (272 px) with horizontal scroll | ◐ | `minmax(176px, 1fr)`: columns shrink to 176 px before scrolling, and each column is a grid cell divided by a hairline. |
| 3 | Inline "+ Add card" per column, composer stays open, tokens | ✗ | Capture only through ⌥Space or ⌘K; there is no composer in a column, and the dropped column value is not prefilled. |
| 4 | Reorder within a column (persisted rank) | ✗ | Native HTML5 drop on a column only changes the column value; there is no order field. |
| 5 | Placeholder slot, lifted tilted card, neighbours animate | ✗ | The column background turns `bg-carbon` on dragover; the OS ghost image is used. |
| 6 | Auto-scroll at the edges during drag | ✗ | Native DnD auto-scroll only (unreliable in a WebView). |
| 7 | Hover quick edit and context menu | ✗ | A click opens the Inspector; there is no in-place title edit or quick actions. |
| 8 | Single-key hover/selection shortcuts (j/k, arrows, ⏎, e, t, space, m, l, d, `,` `.`) | ✗ | The Outline has arrow keys; the Board has no keyboard model. |
| 9 | Board filter bar (`f`, text, member, label, due, "my cards", `x` clear) | ✗ | Filters exist in the Table only. |
| 10 | Collapsible columns | ✗ | Hiding is only possible in Edit columns. |
| 11 | Column colours | ✗ | |
| 12 | Due chip states (soon yellow, overdue red, complete green) and tick-to-complete | ◐ | Amber text when overdue or blocked; no "due soon", no chip, no hover tick. |
| 13 | Badges for description, comments, attachments | ✗ | We show checklist, PR, points and assignee. |
| 14 | Labels collapsed/expanded toggle (`;`) | ✗ | Tags always show as square plus text, up to 4. |
| 15 | Covers (image) | ◐ | First local image, fixed `h-20`; no colour covers, no full covers, no cover picker. |
| 16 | Checklist badge and checklist editing | ✅ | Thin progress bar plus n/m; the Inspector edits items. |
| 17 | Members/assignee avatars | ◐ | Initials as text, no avatar chips, one assignee. |
| 18 | WIP list limits with colour | ✅ | Amber count; per machine. |
| 19 | Swimlanes | ◐ | Client or parent only; lanes cannot collapse or show counts; Trello itself has none, Jira does. |
| 20 | Mirror cards (one card on several boards) | ◐ | Notes are files, so a task can appear in several *views* naturally, but not in several boards with separate positions. |
| 21 | Card aging (fade stale cards) | ✗ | We know `updated_at` from the index; it is not used. |
| 22 | Butler rules | ✅ | Sentence rules, undo, audit. |
| 23 | Butler card/board buttons | ✗ | No one-click buttons on cards or board. |
| 24 | Butler scheduled commands ("every Monday 9:00") | ✗ | Only `due_passed` and recurrence. |
| 25 | Due date commands (n days before due) | ◐ | `due_passed` only. |
| 26 | Suggested automations from repeated actions | ✗ | |
| 27 | Undo/redo `z` / Shift+`z` | ✅ | ⌘Z per change (better: it also undoes deletes via trash). |
| 28 | Inbox (capture from anywhere) | ◐ | ⌥Space global capture is stronger for the desktop; no email/Slack sources, no Inbox column. |
| 29 | Planner (drag cards onto the calendar) | ◐ | Today/My Day and calendar exist; check whether board → calendar drag exists. |
| 30 | Views: table, calendar, timeline, dashboard, map | ◐ | Table, Gantt (stronger than Trello's timeline), Matrix; calendar in Calendar; no dashboard/charts for work, no map. |
| 31 | Templates (board, card) | ◐ | Page from template in rules; no "new card from template" in a column. |
| 32 | Smart link cards | ✗ | |
| 33 | Card merge by drag (2026) | ✗ | |
| 34 | AI: checklist, summary, board from goal, due date from title | ◐ | Rule-based capture parses dates; agents over MCP can do the rest, but nothing is in the board UI. |
| 35 | MCP server | ✅ | Ours is local, with dry run, audit and undo; Trello's has none of those. |
| 36 | Board config shared with the board | ◐ | `localStorage` per machine; Trello stores it on the board. |
| 37 | Background / visual identity per board | ✗ | Deliberately quiet palette, but the figure-ground (canvas → list → card) is missing. |
| 38 | Offline / local-first | ✅ | Ours is fully local; Trello is cloud only. |

## AI-native + local-first 10× ideas

1. **Ghost cards from agents.** Agent proposals (split this epic, triage the inbox, "these 6 cards look stale") appear as dashed *ghost tiles* in the target column and slot, with a one-line reason. ⏎ accepts, Esc rejects, ⇥ goes to the next ghost. Acceptance writes the file through the existing dry-run → apply → audit path, and the board is the review UI. Trello's AI writes directly; ours proposes in place.
2. **Composer that speaks capture.** The per-column composer runs `core/capture.rs` live (dates, `@client`, `#tag`, `!high`, `90m`) with a preview line under the textarea, and inherits the column's value (status, assignee, tag, field) and the lane's (client or parent). Pasting a paragraph or a meeting note proposes N ghost cards (local LLM optional; rule-based fallback by lines and bullets).
3. **Rank in the file, conflict-free.** Store order as a fractional index string (`rank: a0V`) in frontmatter, Jira LexoRank style. A drop changes one line of one file, so git merges and Obsidian edits stay clean, and agents can "send to top". Trello's `pos` is a server float; ours travels with the vault.
4. **Instant at 10,000 cards.** Rust-side filtering and virtualised columns; target under 16 ms per drag frame and under 50 ms per filter keystroke on a 10k-task vault, with no network. Trello gets slow at a few hundred cards and Jira takes seconds.
5. **Natural-language filter bar.** `f` opens a single line ("my overdue Acme cards without points", "blocked or stale > 2w"). Rules parse it locally into chips; matching cards stay bright and others **dim** (Trello hides, which loses context). The line can be saved as a view *file* in the vault (`.unboundslate/views/*.json`).
6. **Suggested rules from the audit log.** We already log every move. When the same manual sequence happens three times ("moved to Review, then added #needs-qa"), offer "Make this a rule?" with a dry-run preview of past runs it would have covered. This is Butler's best idea, done locally, with undo.
7. **Ambient staleness and flow.** Card aging from `updated_at`, plus "days in column" dots (Jira) computed from the git or audit history, with no Power-Up. Agents can read the same signal over MCP ("what stalled this week?").
8. **Merge and split as file operations.** Drag a card onto a card to merge: an agent drafts the merged body and frontmatter as a diff, and on accept one file goes to trash with backlinks rewritten. Split works the other way (one card into N). Undo restores both.
9. **Planner with real calendars, offline.** Drag a card onto the Today/Calendar strip to make a time block (an event file plus a link); the agent proposes focus blocks into free slots (Trello's 2026 AI) and explains why each task got its slot.
10. **Card buttons as tiny agent actions.** One-click buttons on cards (Butler) that can be a rule *or* an agent prompt ("Draft the client update from this card") with dry run. The output appears as a ghost note linked to the card.

## Sources

Documentation and product pages

- Trello pricing: https://trello.com/pricing
- Keyboard shortcuts: https://support.atlassian.com/trello/docs/keyboard-shortcuts-in-trello/
- Labels: https://support.atlassian.com/trello/docs/adding-labels-to-cards/
- Checklists and advanced checklists: https://support.atlassian.com/trello/docs/adding-checklists-to-cards/
- Butler / automation product page: https://trello.com/butler-automation (the support URL `support.atlassian.com/trello/docs/what-is-butler/`, cited in work-automation.md, now returns 404)
- Mirror cards: https://support.atlassian.com/trello/docs/mirroring-cards/
- Collapsed lists and list colours: listed as Standard features on https://trello.com/pricing
- Card Aging Power-Up: https://trello.com/power-ups/55a5d916446f517774210004/card-aging
- Trello views (table, calendar, timeline, dashboard, map): https://support.atlassian.com/trello/docs/trello-views/, https://trello.com/views
- Inbox and Planner announcement, "new Trello is here": https://www.atlassian.com/blog/trello/new-trello-is-here
- "The board should work for you": https://www.atlassian.com/blog/trello/the-board-should-work-for-you
- Trello developer changelog: https://developer.atlassian.com/cloud/trello/changelog
- OAuth 2.0 for Trello (roadmap): https://www.atlassian.com/roadmap/cloud/oauth-2-for-trello
- Pragmatic drag and drop (Atlassian): https://atlassian.design/components/pragmatic-drag-and-drop/about

Changelog and news

- Releasebot, Trello updates (MCP Jul 2026, AI Jul 2026, OAuth Sep 2026, Power-Up rendering Nov 2025): https://releasebot.io/updates/atlassian/trello
- Reworked, "Trello rolls out 7 AI features for paid plans" (30 Jul 2026): https://www.reworked.co/collaboration-productivity/trello-rolls-out-7-ai-features-for-paid-plans/
- Atlassian Community, "Let AI handle your board busywork": https://community.atlassian.com/forums/Trello-articles/Let-AI-handle-your-board-busywork-Introducing-new-AI-features-in/ba-p/3269628
- Atlassian Community, AI New Year's resolution board builder (Jan 2026): https://community.atlassian.com/forums/Trello-articles/Crush-your-2026-New-Year-s-Resolutions-with-Trello-s-new-limited/ba-p/3166750
- PricingSaaS diffs (AI to Standard; AI quick capture 2025 Q2): https://pricingsaas.com/companies/trello/diffs/2026W32, https://pricingsaas.com/companies/trello/diffs/2025Q2
- Computerworld, "Atlassian refocuses Trello on individual task management": https://www.computerworld.com/article/3832819/atlassian-refocuses-trello-on-individual-task-management.html

Complaints

- The Register, "Atlassian's Trello redesign may be 'worst in tech history'" (6 Aug 2025): https://www.theregister.com/2025/08/06/trello_redesign_as_bad_as/
- Atlassian Community, "Trello UPDATE 2025 WORST IN TECH History": https://community.atlassian.com/forums/Trello-questions/Trello-UPDATE-2025-WORST-IN-TECH-History/qaq-p/3056158
- Atlassian Community, "Board navigation changes based on community feedback": https://community.atlassian.com/forums/Trello-articles/Board-Navigation-changes-based-on-Community-feedback/bc-p/3067957
- Atlassian Community, "Bring back Trello Classic View": https://community.atlassian.com/forums/Trello-questions/Bring-back-Trello-Classic-View/qaq-p/3036688
- Atlassian Community, "Feedback about new Trello layout": https://community.atlassian.com/forums/Trello-questions/Feedback-about-new-Trello-layout/qaq-p/3064339
- Atlassian Community, "The new Trello is coming soon to everyone" (comments): https://community.atlassian.com/forums/Trello-articles/The-new-Trello-is-coming-soon-to-everyone/bc-p/3101147
- G2 reviews: https://www.g2.com/products/trello/reviews (blocks automated fetches; scores from earlier visits)
- Capterra reviews: https://www.capterra.com/p/72224/Trello/reviews/ (blocks automated fetches; scores from earlier visits)

YouTube walkthroughs

- "Trello Inbox & Planner Tutorial": https://www.youtube.com/watch?v=A8uoNAnv4To
- "Trello: How to Use Inbox (2025 Task Management & Productivity Tutorial)": https://www.youtube.com/watch?v=-J-S1KnTGXY
- "Trello: How to Hide or Close Inbox (2025)": https://www.youtube.com/watch?v=kl9I6awygXE
- "Trello Tutorial: How To Use Trello 2025 (Full In-Depth Guide)": https://www.youtube.com/watch?v=Ha1Cuu2FF7k
- "How To Use Trello 2025 (Full In-Depth Tutorial)": https://www.youtube.com/watch?v=IrXL2ANDr6U
- "How to Use Trello for Beginners (Step by Step) 2025": https://www.youtube.com/watch?v=caMtFeLu-H4
- "Trello Crash Course for Beginners 2025 (Complete Walkthrough)": https://www.youtube.com/watch?v=3iVNJ1v8lF8

No academic studies were used. Pixel values are *(observed)* measurements, not documented by Atlassian.
