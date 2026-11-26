# Miro: product teardown (research, 2026-11-26)

Research for the UnboundSlate canvas (Epic 2). It covers what Miro ships as of late November 2026, what users praise and complain about, what makes it feel the way it does, where UnboundSlate stands against it, and what a local-first, AI-native canvas can do that Miro structurally cannot.

**How to read this.** Every claim carries a source in section 8. Claims marked **(unverified)** come from a single third-party page, conflict between sources, or are the researcher's own observation of the product rather than something documented. help.miro.com returned HTTP 403 to the research fetcher, so several help-centre facts were taken from search-engine extracts of those pages and not read in full; they are marked **(extract)**.

---

## 1. Summary

- **Who and where.** Miro is the market-leading online whiteboard ("Innovation Workspace"): about $600 M ARR, roughly 90 % of it from business and enterprise customers, and 4 M paying / 100 M total users by one count. **Bending Spoons bought Miro**: the deal was announced on 10 September 2026 at a $1.355 B enterprise value (about 90 % below the 2022 valuation of $17.5 B) and closed on 26 October 2026. Bending Spoons has a record of raising prices and cutting staff after acquisitions (Evernote, WeTransfer, Vimeo). That is **an inference, not a fact about Miro**, but it is a real opening for a tool you own outright.
- **Strategy 2025–2026: "AI Canvas / Intelligent Canvas".** Canvas 25 (October 2025) introduced **Sidekicks** (conversational agents on the board), **Flows** (multi-step AI workflows drawn on the canvas) and **Insights** (customer feedback synthesis). January 2026 sold Flows + Sidekicks as the paid **AI Workflows** product on Enterprise. 2 February 2026 brought the **Miro MCP server** for Claude Code, Cursor, Codex, Copilot and others. Canvas 26 (May 2026) added **agentic Sidekicks** (plan, ask, then build whole boards; memory; voice), **Connectors** (Slack, Jira, Confluence, GitHub, Granola, Amplitude, Notion, read and write), **Code to Prototype**, multi-person **Talktrack** and **Miro Engage** (polls and word clouds over a QR code).
- **Formats on the canvas.** Beyond stickies and shapes, a board now holds **Docs, Tables (with Kanban and Timeline views), Slides, Diagrams (native Mermaid), Prototypes, Talktrack videos, Engage activities, uploaded video**. Miro is turning the board into a container for typed objects, much like UnboundSlate's live cards.
- **Pricing.** Free (3 editable boards, ~10 AI credits), Starter $8, Business $20 (per member per month, billed yearly), Enterprise custom from 30 seats. AI is metered in **credits** (25 or 50 per member per month) and **MCP calls per day** (100 / 500 / 2 000 / 10 000).
- **Weak spots users name most often:** price and plan gating, performance on large or image-heavy boards (Miro's own guidance: slowdowns from about 1 000 objects, keep it under 5 000), learning curve and clutter, no offline mode (a community request with 200+ replies), billing and support complaints on Trustpilot.
- **What this means for UnboundSlate.** Miro now does *agents on the canvas*, but every agent action runs in Miro's cloud, costs credits, and the board is a proprietary object behind an API with daily quotas. UnboundSlate's edge is that the board is **a file the user owns**, readable by any agent without a quota, with **dry run, audit log and undo** on every agent write. Miro has nothing equivalent in public docs. The biggest gaps on our side are real-time multi-user work, the breadth of formats (Docs, Tables as databases, Slides, Prototypes) and the facilitation layer (Follow / Bring to me, anonymous voting, Engage-style polls).

---

## 2. Feature inventory: Epic → Feature → Detail

### 2.1 Canvas basics

| Feature | Detail |
| --- | --- |
| Infinite board | Hard cap of **100 000 objects** per board; Miro says performance "can be impacted starting from 1 000 objects" and recommends staying below **5 000** **(extract)**. |
| Creation toolbar | Left toolbar that you can rearrange: drag tools in and out of a library. Undo/redo moved to the top in the redesign; two bottom bars, the left one for presentation and collaboration tools. A 2025 community thread complains that 4 rarely used tools are pinned and Text, Sticky and Pen were pushed down **(single-user feedback)**. |
| Design language | **Aura**, Miro's product design language; body font **Noto Sans**; visual refresh of the UI in April 2025. |
| Sticky notes | Square and rectangular, colour palette, tags, author display **(author display: observation, unverified)**; multi-language AI clustering (see 2.4). |
| Shapes and diagramming | Basic shapes on all plans; **4 700+ diagram shapes** (UML, AWS, BPMN, Mermaid…) on Business. January 2026 added **Electrical Engineering** shapes (circuits, schematics) and **Process Engineering** shapes (210 shapes for P&ID). |
| Connectors | Connection line tool (**L**); straight / elbow / curved, snapping to shapes **(styles: observation)**. |
| Frames | Frame tool (**F**); frames as containers, slides and presentation steps; keyboard focus in and out of frames with ⌘⇧↑/↓. |
| Cards | Card tool (**D**): task-like cards; app cards for Jira / Azure DevOps on paid plans. |
| Pen, eraser | **P**, **E**; reMarkable integration (March 2026) sends handwritten notes to a board, where Miro AI converts them into text, diagrams and stickies. |
| Comments | **C**; threads; on Tables, comments per row with @mentions and resolution (January 2026). |
| Images and files | Upload, embeds; **video upload (beta, January 2026)**: MP4/MOV/WebM up to 150 MB, uploading needs a paid plan. |
| Precise sizing | Pixel-precise width/height in Focus mode for text, images, icons, shapes and components (January 2026). |
| Grid, minimap, search | **G** toggles the grid, **M** the minimap, **⌘F** searches the board. |
| Command palette | **⌘K**. |
| Lock | ⌘⇧L lock / unlock; **⌘⇧P protected lock** (only owners can unlock). |
| Keyboard navigation (accessibility) | Tab / ⇧Tab walk objects top-left to bottom-right; ⌘+arrows move between neighbouring objects; ⏎ edits, Esc leaves; Tab/arrows across toolbars. Single-key shortcuts can be turned off for assistive technology **(extract)**. |

### 2.2 Keyboard shortcuts (Mac, from miro.com/shortcuts)

| Group | Shortcuts |
| --- | --- |
| Tools | V select · H hand · T text · N sticky · S shapes · R rectangle · O oval · L connection line · D card · P pen · E eraser · C comment · F frame · M minimap · ⌘K command palette |
| Navigation | Arrows move items / canvas · ⌘+ / ⌘− zoom · ⌘0 100 % · ⌥1 fit · ⌥2 zoom to selection · Space-drag pan · G grid · ⌘F search · F1 shortcut list |
| Objects | Tab / ⇧Tab next/previous object · ⌘+arrows neighbour · ⌘⇧↑/↓ into/out of a frame · ⏎ edit · Esc stop |
| Editing | ⌘C/⌘V/⌘X · ⌘D duplicate · ⌥-drag duplicate · **⌥+arrow duplicate in that direction** · ⌘-click multi-select · ⌘A · ⌘G / ⌘⇧G group · ⌘⇧L lock · ⌘⇧P protected lock · fn↑ / fn↓ front/back · ⌘Z / ⌘⇧Z |
| Mind map | Tab child / ⏎ sibling (from the mind map tool; a community idea asked for this on plain stickies, status unknown) **(unverified)** |

### 2.3 Diagramming

| Feature | Detail |
| --- | --- |
| Native Mermaid | Paste Mermaid code or drop a `.mmd` / `.mermaid` file: it becomes **editable Miro shapes and connectors, laid out automatically**, not an image. Flowcharts are native; **Sequence, Class and ER are "coming soon"** as native shapes; other Mermaid types render as SVG. Mermaid 10 and 11 shapes. |
| Code ↔ visual sync | A **code panel** in Focus mode shows the Mermaid source and updates when you edit the diagram visually. Visual edits are limited to what Mermaid can express; for anything else you **convert to free-form** and lose the sync. |
| Auto-layout | **Layout panel** in Focus mode: direction (top-down, left-right…), horizontal and vertical spacing sliders (narrow → wide), shape sizing (e.g. same width). |
| Create with AI (diagrams) | "Create with AI" above the creation toolbar: choose a format, describe a process or system → **flowchart, UML class, UML sequence, ER diagram, mind map** (marketing also claims org charts, architecture, journey maps, network diagrams). Miro's model table **(extract, may be outdated)**: Claude Sonnet 3.7 via AWS Bedrock for flowcharts and mind maps, GPT-5.4 mini for ERDs. |
| Smart diagramming | The brief asked for "Smart Diagramming". The current names are "Intelligent Canvas diagramming", Create with AI and the Mermaid diagram object; no separate product page called "Smart Diagramming" was found in this research **(unverified)**. |

### 2.4 Miro AI ("AI Canvas", "Intelligent Canvas")

| Feature | Detail |
| --- | --- |
| Cluster stickies | Select stickies → Miro AI → **Cluster → By keywords** (names each cluster; you drag notes between clusters; works across languages, even mixing languages) or **By sentiment** (Positive / Neutral / Negative containers). Free and all paid plans **(extract)**. |
| Summarise | Select stickies → Miro AI → **Document → Summary** → a Doc on the board. |
| Create with AI | Generate stickies, mind maps, diagrams, docs, tables, images, slides and prototypes from a prompt or from a selection. |
| Sidekicks | Conversational AI agents on the canvas that read selected board objects (stickies, formats, images…) as context. **Custom Sidekicks:** name, description, instructions, conversation starters, knowledge files (≤ 10 MB each, ≤ 50k tokens in total); can be shared in the organisation with instructions hidden. Business plan, or Enterprise with the AI Workflows add-on / "Accelerate" licence (sources conflict) **(extract)**. Example Sidekicks in Miroverse such as "Blank page helper"; a Roadmap Strategist Sidekick appears in a demo video. |
| Agentic Sidekicks (Canvas 26) | Interpret intent, **ask clarifying questions, build a step-by-step plan for approval**, then create docs, diagrams, frames, Kanbans, timelines and widgets; **remember preferences and past interactions**; **voice** input. Announced May 2026 as "rolling out"; Miro's own May post says **private beta**. |
| Flows | Multi-step AI workflows that **live visibly on the canvas** (each step is a node you can see and edit). Since May 2026 they generate frames, tables, diagrams and widgets from one prompt; recurring Flows (e.g. a standup) can be saved and rerun. GA as the paid **AI Workflows** product on Enterprise in January 2026. **Flows templates in Miroverse**: sprint planning, user journey mapping, pricing page analysis; users can publish their own. |
| Connectors | Read and write context in **Slack, Jira, Confluence, GitHub, Granola, Amplitude, Notion** ("and more") from Sidekicks and Flows; decisions written back. Announced May 2026. |
| Knowledge integrations | Microsoft Copilot, Gemini Enterprise, Amazon Q, Glean as context sources (Business and Enterprise, January 2026). |
| Insights | Customer feedback from CRM, call recordings and support tickets → recommendations. Announced October 2025; **no later source found, availability unverified**. |
| AI credits | Free ~10/month (trial), Starter 25 and Business 50 per member per month, Enterprise pooled from 2 500/month; extra credit packs for sale. Enterprise AI pricing simplified on 17 August 2026 ("more AI capabilities at no additional cost"; details not read). |
| AI governance (Enterprise add-ons) | Admin controls for AI, blocking Miro AI or MCP, **prompt blocking**, AI custom terms of service, Enterprise Guard (data classification, eDiscovery, key management). |

### 2.5 Agent and developer surface

| Feature | Detail |
| --- | --- |
| Miro MCP server | Launched **2 February 2026**, built with Anthropic, AWS, GitHub, Google and Windsurf. Clients: Claude Code, AWS Kiro, GitHub Copilot, Gemini CLI, Windsurf, Cursor, Lovable, Replit, OpenAI Codex, VS Code, Devin. Reads and writes boards the user names; generates diagrams, documents, tables and **code widgets** from board context; respects board permissions; **all plans incl. Free**. |
| MCP quotas | **100 / 500 / 2 000 / 10 000 tool calls per day** (Free / Starter / Business / Enterprise), reset at 00:00 UTC; some tools also spend AI credits. |
| Agent-friendly formats (Canvas 26) | Third-party agents can add content in **Mermaid, Markdown and HTML widget** formats; "the canvas is now readable and writable by third-party agents". |
| Community demand | A community idea asks to **expose Flows and Sidekicks as MCP tools**, i.e. today they are not callable from outside **(extract)**. |
| REST API, Web SDK, Marketplace | 250+ integrations on Free; Jira and Asana from Starter; Azure DevOps and two-way integrations on Business; CA Rally on Enterprise. |

### 2.6 Formats on the canvas

| Format | Detail |
| --- | --- |
| Docs | Rich-text documents as board objects; AI summaries land as Docs. |
| Tables | Data tables (Business) with custom fields and filtering. January 2026: **comments per row**, **search** (also in Timeline and Kanban views), **version history for 90 days**. **Kanban was rebuilt on Tables** with Table and Timeline layouts. |
| Timelines | Timeline layout of a table; roadmap templates. |
| Slides | A structured deck next to the canvas; turn existing frames into slides; **Focus mode** to add and arrange slides, **presenter notes**, PDF import. Slides lay out as a single horizontal row; "lanes" were added for multi-row layouts, but slides must be moved one by one **(community)**. |
| Presentation mode | Enhanced mode rolled out March–April 2026. The presenter can drop to the canvas mid-talk; participants can collaborate there and are **locked into the presentation** again when the presenter returns. Legacy users can still join. |
| Prototypes | Prototyping library on all plans (manual screens); interactive prototypes on Business/Enterprise; the **Prototypes add-on** adds **AI screen generation** from text, frames, stickies, screenshots or sketches (1–3 minutes), interactive navigation and preview. January 2026: show/hide connectors, an Advanced tab with **76 components** (calendars, tables, dialogs, nav bars) in light and dark, **20 prototype templates**, **600+ icons**, colours imported from an image, mobile frame sizes. Canvas 26: **Code to Prototype**: bring code from Claude Code, Cursor, Copilot, Replit onto the canvas as an interactive prototype, generate variants, apply Brand Center styling, hand off to a coding agent. Prototypes spend AI credits (~10 screens/slides per member per month on Business). Plan eligibility conflicts between pages. |
| Talktrack | Asynchronous video walkthroughs of a board. **Talktrack 2.0** records video (tab, window, full screen or camera only) instead of the earlier recording of board movements; a community thread asks why interactive board playback was dropped. Canvas 26: **multi-person recording** from any tab, app or desktop, editing afterwards, **Chrome extension**, share to Slack / Notion / Confluence or embed on a board. **Transcript, chapters and summary** on Business and Enterprise. Free: 5 Talktracks, paid: unlimited. "Talktrack quick tour" template. |
| Engage | Live activities: **polls, word clouds, ranking, scales, open questions**; join by QR code from any device without a Miro account; AI turns answers into reports, action plans and next steps. Beta January 2026, available May 2026; Business/Enterprise up to 50 participants. Planned: 2×2 matrix, quiz and Q&A. "Miro Engage Playground" template. |

### 2.7 Facilitation

| Feature | Detail |
| --- | --- |
| Timer | Shared countdown for the board (Starter and up). Sound and duration details not verified **(unverified)**. |
| Voting | Facilitator sets **votes per person (up to 99)**, duration (minutes, hours or days), optional **one vote per object**; **votes are always anonymous** (no toggle; a third-party blog claiming a toggle contradicts Miro's docs); facilitator sees progress and per-person vote counts; results shown at the end; voting can be **set up in advance**. Starter and up. |
| Private mode | Participants' new content is hidden from others until the facilitator turns it off; used for silent brainstorming together with the timer, then reveal and cluster. |
| Follow / Bring to me / Bring everyone to me | Send all collaborators to your viewport and turn on auto-following. Available to editors explicitly invited by email (incl. guests with edit rights); **not to view-only or comment-only visitors**. Community feedback: it breaks the focus of people working deeply, and you "can't keep them there against their will" (no lock-in outside presentations). |
| Attention management | The brief named it. In current Miro it appears as the presentation lock-in and "Bring everyone to me"; no separate help article was read **(unverified)**. |
| Reactions | Live emoji reactions in sessions **(observation, unverified)**. |
| Video and calls | In-board video calls; a Talktrack can record every stream in a call. |
| Engage | See 2.6. |

### 2.8 Sharing, access and administration

| Feature | Detail |
| --- | --- |
| Visitors | "Anyone with the link" can view on Free; **visitors can edit without signing in** on Starter and up. |
| Guests | Business and Enterprise. |
| Miro Lite / web whiteboard | Free, no sign-up. Boards live **24 hours**, are then **locked for 7 days**, and are **deleted** unless someone signs in and saves them (help-centre wording for the "Web whiteboard"; that it equals "Miro Lite" is not confirmed). Fewer features than full Miro; PDF export. Community reports of Lite boards not opening (January 2026). |
| Spaces | Group boards; January 2026 added **Can comment** and **Can edit** access levels for sharing Spaces. Blueprints (reusable board setups) from Starter. |
| Data residency | EU, US, Australia, **Japan (data residency programme announced 29 September 2026)**. |
| Enterprise | SSO, SCIM, audit trails, domain control, sandbox, eDiscovery, encryption key management, content lifecycle. |
| Offline | **No offline mode.** The community "Offline mode" idea has 200+ replies and asks for periodic sync. |

### 2.9 Templates (concrete names)

- **Most used in Miroverse:** Sailboat Retrospective (~48 k uses on one snapshot, also the most used template of 2021), "Midnight" Sailboat Retrospective, Retrospective in the Island of Golocans, Open the Box Team Retrospective, Beach Retrospective, Brainstorming Starter Guide (~2.1 k), Miro Basics: Guide for New Participants, Product Vision Canvas.
- **Miro's own (2026):** Miro Engage Playground, Talktrack quick tour, Create Prototypes With Miro AI, 20 prototype templates, Flows templates (sprint planning, user journey mapping, pricing page analysis).
- **Use-case areas Miro markets:** roadmapping, process mapping, technical design and documentation, customer journey mapping, research synthesis, design workshops, planning and delivery, goal planning, org design.

### 2.10 Pricing (miro.com/pricing, November 2026)

| | Free | Starter | Business | Enterprise |
| --- | --- | --- | --- | --- |
| Price | $0 | $8 / member / month, yearly | $20 / member / month, yearly | custom, from 30 members |
| Editable boards | 3 | unlimited | unlimited | unlimited |
| AI credits | ~10 / month trial | 25 / member / month | 50 / member / month | from 2 500 / month pooled |
| MCP calls / day | 100 | 500 | 2 000 | 10 000 |
| Visitors | view only | edit without sign-in | edit without sign-in | edit without sign-in |
| Notables | Docs/Tables/Slides/Kanban, MCP | timer, voting, high-res export, custom fonts | 4 700+ shapes, data tables, Engage (50), interactive prototypes, AI workflows, SSO | SCIM, audit, residency, AI admin |

Yearly billing saves 20 %; monthly per-seat prices are not shown on the page. Third-party pages give Business at $16 (Vendr) or $25 monthly (SaaS CRM Review) **(conflicting)**.

---

## 3. What users love (sourced)

1. **Ease of use and intuitive design.** The most frequent G2 theme (about 4 100 reviews mention it); G2 average **4.6 / 5 from 13 000+ reviews**, Capterra 96 % above 4 stars.
2. **Real-time collaboration** "enhancing teamwork and speeding up the creative process" (G2 summary).
3. **Template variety** that makes project planning "quick and easy" (G2 summary); Miroverse community templates (retros above all).
4. **Breadth.** TrustRadius reviewers who chose Miro over FigJam cite the broader feature set and that it suits people with less technical comfort.
5. **Facilitation toolkit.** Third-party comparisons (Teachfloor, AFFiNE) prefer Miro for structured, multi-phase enterprise workshops: voting, timer, private mode, presentation.
6. **Frequent updates and AI.** Individual G2 reviews praise "consistent updates, powerful AI".
7. **Mermaid as a bridge to engineers.** Miro's own pitch, but a real workflow: paste Mermaid from an AI chat and get editable shapes.

## 4. What users hate / limits (sourced)

| # | Complaint | Evidence |
| --- | --- | --- |
| 1 | **Price and paywalls.** Essential features locked behind paid plans; per-seat licences get expensive or confusing for large teams; free plan capped at 3 boards. | G2 summary ("limited features … costly upgrades"), Trustpilot AI summary, Capterra reviewers, ClickUp blog |
| 2 | **Performance on big boards.** Slow loading with embedded files and large boards; boards with ~2 300 elements "unusable" with 70 people; 5–6 seconds to respond; jittery pen on iPad; lag mostly when zoomed out and everything is painted. | G2 summary; Miro help (1 000 / 5 000 guidance); community threads 3513, 27247, 12191, 19156 |
| 3 | **Learning curve and clutter.** "Overwhelming and challenging at first". | G2 summary |
| 4 | **Billing and support.** Allegations of unexpected fees and a card that could not be removed; slow support. Trustpilot's summary says most of 44 recent reviewers were unhappy. | Trustpilot |
| 5 | **No offline mode.** Long-running request with 200+ replies. | community idea 925 |
| 6 | **Toolbar redesign friction.** Pinned tools nobody uses; Text, Sticky and Pen less reachable. | community thread 28790 (one user) |
| 7 | **Facilitation is disruptive.** "Bring to me" breaks deep focus; no way to keep people in a place outside presentations; voting cannot show who voted for what (some facilitators want that). | community threads 27984, 24785 |
| 8 | **Embeds look poor**, notably in Confluence. | G2 summary |
| 9 | **Mermaid sync is shallow.** Only flowcharts are native; visual edits limited to Mermaid syntax; free-form conversion breaks the link to code. | Miro help (extract) |
| 10 | **AI is metered twice:** credits *and* daily MCP call quotas; prototypes eat credits; Flows and Sidekicks are not callable over MCP. | pricing page, MCP FAQ, community idea 27923 |
| 11 | **Talktrack lost interactive playback** when it moved to video. | community thread 29533 |
| 12 | **Ownership risk.** Bought by Bending Spoons in October 2026 at a 90 % discount to its peak valuation; customers' boards live only in Miro's cloud. | TechCrunch, The Next Web, Business Wire |

Note: no relevant Reddit or Hacker News threads specifically about Miro surfaced in this research; the HN threads found were about local-first software in general (Ink & Switch) and a "Show HN" local whiteboard (Whitebloom). Reddit sentiment is therefore **not covered**.

---

## 5. Design and interaction notes

What makes Miro feel the way it does, and what we should beat rather than copy. Items without a source are the researcher's observation of the product **(observation, unverified)**.

**Strengths to beat**

- **Almost every tool is one key away** (V H T N S R O L D P E C F M) plus ⌘K. That is the bar: UnboundSlate already has S T F R P K L B I H C M; adding a command palette on the canvas is the obvious next step.
- **⌥+arrow duplicates in a direction**: a tiny, very fast way to lay out a row of stickies. Cheap to add.
- **Objects as formats with a Focus mode.** A Table, Slide deck, Diagram or Prototype opens into a dedicated editing view and closes back to the board. It keeps the board calm while letting dense objects have a proper editor. UnboundSlate's live cards already link to the note; a Focus mode on the canvas would be the equivalent.
- **Flows drawn on the canvas.** AI work is not hidden in a chat: each step is a visible, editable node. This is the most interesting design idea in Miro's AI and matches our "agents are auditable" stance.
- **Plan-then-build agents.** Agentic Sidekicks ask clarifying questions and show a plan for approval before writing. Our dry run is the stronger version of the same idea (the user sees the exact diff, not a plan in prose).
- **Calm, enterprise-neutral look.** Aura with Noto Sans, rounded panels, soft shadows; the canvas stays white and the colour comes from the content.
- **Accessible keyboard navigation of objects** (Tab through objects in reading order, ⌘⇧↑/↓ into frames). Rare among whiteboards and worth matching.

**Weaknesses to avoid**

- **Clutter and mode overload.** Each new format (Docs, Tables, Slides, Prototypes, Talktrack, Engage, Flows, Sidekicks) adds panels and buttons; users name the learning curve as the second biggest complaint.
- **Latency under load.** Browser rendering plus network sync: lag when zoomed out, slow loading with images, jitter with the pen. A native Tauri/WebKit app with local files and level-of-detail rendering should feel instant by comparison. That is our clearest quality win, if we measure it (see the 3 000-node benchmark in `canvas.md`; the goal is 10 000+ nodes at 60 fps in the real window).
- **Facilitation that grabs control.** Summoning people's viewports is abrupt. Softer alternatives: a "come here" request that participants accept, a breadcrumb back to where they were, an outline everyone can follow on their own.

---

## 6. Gap vs UnboundSlate (✅ have · ◐ partly · ✗ missing)

Our status from `docs/canvas.md` and the Epic 2 table in `docs/parity.md` (26 November 2026).

| Miro capability | Us | Notes |
| --- | --- | --- |
| Infinite board, stickies, text, frames, shapes, connectors, pen | ✅ | 17 shapes with flowchart roles; curved/straight/elbow; click-to-add-next-step |
| 4 700+ shape library (AWS, BPMN, UML, P&ID, electrical) | ◐ | 17 shapes + 194 lucide icons; no cloud/BPMN/UML packs |
| Native Mermaid **import** → editable shapes with auto-layout and code panel | ◐ | We **export** Mermaid and agents draw via `edit_canvas`; no Mermaid paste → native diagram, no code ↔ visual sync |
| Diagram auto-layout (direction, spacing, same width) | ✗ | Align/distribute and smart guides only |
| Mind map Tab/⏎ | ✅ | |
| Grid, minimap, zoom to fit/selection, shortcut overview | ✅ | |
| Command palette on the canvas (⌘K) | ◐ | App has ⌘K; canvas actions not verified in it |
| Keyboard navigation through objects (Tab order) | ✗ | |
| ⌥+arrow duplicate in direction | ✗ | ⌥-drag and ⌘D exist |
| Protected lock | ◐ | ⌘L lock; no owner-only lock (single user) |
| Comments with threads | ✅ | No @mentions/notifications |
| Reactions | ✅ | Four monochrome glyphs on purpose |
| Tables on the board | ◐ | Grid tables; no typed fields, Kanban/Timeline views, row comments or 90-day history (our databases live in Epic 5, not on the canvas) |
| Docs on the board | ✅ | Live note cards and Doc ↔ Canvas toggle; stronger than Miro because it is the same file |
| Slides / presentation mode | ◐ | Frames as slides with ← →; no presenter notes, no deck view, no PDF import |
| Prototypes (interactive screens, AI screens, code → prototype) | ✗ | Out of scope today |
| Talktrack (async video walkthrough, transcript, chapters) | ✗ | We have time-synced audio in notes (E1.3) but nothing on boards |
| Engage (polls, word clouds via QR) | ✗ | |
| Timer | ✅ | 3/5/10/15 min |
| Voting with settings (votes per person, one per object, duration, anonymous) | ◐ | Dot voting and ranking; not anonymous per person, no limits |
| Private mode + reveal | ✅ | |
| Follow / Bring everyone to me | ✗ | Needs real-time sync |
| Real-time multi-user editing, cursors | ✗ | CRDT sync planned (Phase 8 foundation) |
| Visitors without sign-in | ✗ | |
| AI cluster by keyword / sentiment | ◐ | Clusters exist in the topology for agents; no button |
| AI summary of a selection into a Doc | ◐ | Agents can do it via MCP; no in-app action |
| Create with AI (diagram from prompt) | ◐ | Any MCP agent can draw with `edit_canvas`; no in-app prompt |
| Sidekicks with custom instructions and knowledge | ◐ | Any external agent with our MCP and the vault as knowledge; no in-app agent UI |
| Flows (visible multi-step AI on canvas) | ✗ | Automations exist in Work (`automations.json`) but not as canvas nodes |
| Connectors (Slack, Jira, GitHub…) | ◐ | GitHub issues as cards; no Slack/Jira |
| MCP server | ✅ | Plus **dry run, audit log, undo**, scoped tokens, no daily quota; Miro documents none of these |
| Agents write Markdown / Mermaid / HTML into the board | ◐ | Structured ops via `edit_canvas`; no Mermaid/Markdown bulk import op |
| Board description for agents (layout, flows, tables) | ✅ | Markdown description with positions, process flows and branches; Miro exposes objects, not a reading |
| Export PNG / SVG / PDF / Markdown / JSON Canvas | ✅ | Open format; Miro is proprietary |
| Video on the board | ✗ | Images only |
| Handwriting (reMarkable) → stickies | ✗ | Image OCR exists (photo of a whiteboard is searchable) |
| Offline | ✅ | Local-first: this is Miro's most-requested missing feature |
| Performance (Miro: lag from 1 000 objects) | ✅ / ◐ | 60 fps panning with 3 000 nodes in the preview; dragging hundreds of nodes slower; not yet measured in the real window at 10 000 |

---

## 7. What AI-native + local-first enables (concrete 10× ideas)

Each idea is something Miro cannot do cheaply because its board is a proprietary cloud object, its AI is metered, and its agents act without a reviewable diff.

1. **Agent edits as reviewable diffs on the board ("ghost layer").** Every `edit_canvas` dry run renders as translucent ghost items and dashed connectors on the live board, with Accept / Reject per item and a one-key Accept-all. Miro's agentic Sidekicks show a plan in prose; we show the exact change, in place, and keep it in the audit log with undo. This turns "AI wrote over my board" into a pull request on a canvas.
2. **Mermaid / Markdown round trip that never breaks.** Paste Mermaid (or Markdown outlines, or a PlantUML/D2 block) → native, editable items with auto-layout, and keep a two-way link: free-form moves are stored as layout hints next to the code, so there is no "convert to free-form and lose the code" moment. Miro limits visual edits to what Mermaid can express. Because the board is a JSON Canvas file next to the `.md`, the code can live in the note and the board stays a view of it.
3. **Cluster, summarise and dedupe without credits, offline.** Local embeddings (on-device model) cluster stickies by meaning, tag, author or votes; a one-click "Synthesise" produces a frame with themes, quotes as live links to the source stickies, and a Markdown summary written into the linked note. No 25-credit monthly budget, works on a plane, and the data never leaves the Mac.
4. **Board → backlog → back.** "Make tasks" turns a selected cluster into real tasks in Work (with client, assignee, due), and the stickies become **live task cards** that show status as the work moves. Miro writes to Jira through connectors; we write to files the user owns and keep the board live, and undo removes both.
5. **Time travel and blame for boards.** Since boards are files with an audit log, show a scrubber: replay how a workshop board grew, who (human or which agent) added what, and branch from any point. Miro's Talktrack had to become video to explain a board; our history *is* the replay, and a Talktrack-like voice-over can be stored as audio with timestamps tied to board events (we already have time-synced audio in notes).
6. **Agents as visible collaborators with their own cursor and lane.** An MCP agent appears as a named cursor that draws live, confined to a frame it has been given (scoped tokens already restrict paths; extend scopes to frames). Miro agents write from a side panel; ours would be watched, paused, and reverted per frame.
7. **Workshop recipes as files ("Flows you can read").** A Flow is a Markdown file of steps (prompt, which frame to read, which frame to write, timer, private mode on/off, vote). The facilitator runs it step by step; any agent can run it headless over MCP with dry run. Shareable as a file, diffable in Git, no Enterprise add-on.
8. **Exact board reading for agents at zero cost.** Our Markdown description of a board (positions, process flows, branches, tables, comments) is already richer than an object list. Add **"answer from the board"**: any question in ⌘K is answered by a local model over that description with citations that zoom to the items. Miro charges per call and per credit for the same.
9. **Big-board speed as a feature.** A native renderer with level-of-detail and culling, measured at 10 000+ objects at 60 fps in the real window, plus image tiles generated locally. Miro tells users to stay below 5 000 objects and to split boards. Publish the benchmark.
10. **Own your board after the acquisition.** One-click import of a Miro board export (or via the Miro REST API with the user's token) into JSON Canvas with stickies, frames, connectors and comments, so teams worried about Bending Spoons' pricing can leave with their history. **(Feasibility of a complete import via the Miro API not verified.)**

---

## 8. Sources

Official (Miro)

- Pricing (plans, credits, MCP quotas, visitors, add-ons): https://miro.com/pricing
- Enterprise pricing change, 17 August 2026: https://miro.com/blog/enterprise-pricing-miro
- What's new, January 2026: https://miro.com/blog/whats-new-january-2026/
- What's new, May 2026 (Canvas 26 launches): https://miro.com/blog/whats-new-may-2026/
- Canvas 26 product highlights: https://miro.com/blog/canvas-26-product-highlights/
- Canvas 26 press release, 19 May 2026: https://miro.com/newsroom/miro-takes-aim-at-the-gap-between-ai-potential-and-organizational-reality and https://secure.businesswire.com/news/home/20260519060858/en/Miro-Takes-Aim-at-the-Gap-Between-AI-Potential-and-Organizational-Reality
- What's new, October 2025 (Canvas 25: Sidekicks, Flows, Insights): https://miro.com/blog/whats-new-october-2025/
- AI Workflows launch, 12 January 2026: https://miro.com/ar/newsroom/miro-launches-ai-workflows/
- "What's new" hub: https://miro.com/whats-new/
- Changelog (redirects to help-centre announcements, 403 to the fetcher): https://miro.com/changelog
- Shortcuts: https://miro.com/shortcuts/ and help article https://help.miro.com/hc/articles/360017731033 (extract), keyboard navigation https://help.miro.com/hc/articles/11997028019858-Keyboard-navigation-while-working-on-boards
- Mermaid diagrams (help, extract): https://help.miro.com/hc/en-us/articles/7004628130962-Create-Mermaid-diagrams and https://miro.com/diagramming/what-is-mermaid/
- AI diagramming: https://miro.com/blog/ai-diagramming-miro, https://miro.com/blog/introducing-intelligent-canvas/, https://miro.com/intelligent-canvas/, help (model table, extract) https://help.miro.com/hc/articles/28765406244498
- Cluster and summarise stickies (help, extract): https://help.miro.com/hc/articles/28781881506834 and community https://community.miro.com/product-news-31/cluster-by-keyword-an-easy-intelligent-way-to-analyze-input-11735
- Sidekicks (help, extract): https://help.miro.com/hc/en-us/articles/29902701849618-Sidekicks-overview, https://help.miro.com/hc/articles/30139627329042, https://miro.com/ai/sidekicks/
- MCP server: https://developers.miro.com/docs/miro-mcp, FAQ https://developers.miro.com/docs/miro-mcp-server-frequently-asked-questions, clients https://developers.miro.com/docs/connecting-miro-mcp-to-ai-coding-tools, help https://help.miro.com/hc/en-us/articles/31624028247058, launch 2 February 2026 https://miro.com/it/newsroom/miro-launches-mcp-server-to-connect-visual-collaboration-with-ai-coding, blog https://miro.com/blog/bringing-organizational-context-to-ai-with-miro-mcp/
- Slides and presentation mode (help, extract): https://help.miro.com/hc/articles/25542531289234-Slides-BETA, https://help.miro.com/hc/articles/34307373858450-Presentation-mode
- Talktrack: https://help.miro.com/hc/articles/35405180333202 (extract), https://miro.com/talktrack, https://chromewebstore.google.com/detail/miro-talktrack-recordings/dpdiefbbfngknhncipbjkehekbdomced
- Prototypes: https://help.miro.com/hc/articles/26654102601874 (extract), https://miro.com/ai/prototype-ai/, https://miro.com/blog/introducing-miro-prototyping/
- Facilitation: Follow / Bring to me (help, extract) https://help.miro.com/hc/articles/360013358479; voting (help, extract) https://help.miro.com/hc/articles/360017572274; https://miro.com/online-meetings/facilitation/; https://miro.com/blog/remote-meetings-software-tips
- Board performance limits (help, extract): https://help.miro.com/hc/articles/360013588560
- Web whiteboard / Lite (help, extract): https://help.miro.com/hc/articles/360017557699 and https://help.miro.com/hc/articles/360012524559; Oxford guide https://ctl.ox.ac.uk/miro; Melbourne guide https://msd.unimelb.edu.au/belt/home/learning-technologies/miro-guide
- UI redesign and Aura: https://help.miro.com/hc/articles/20967864443410, https://miro.com/blog/introducing-aura/, https://miro.com/blog/what-we-launched-april-2025
- Templates: https://miro.com/templates/popular/, https://miro.com/blog/best-of-miroverse-10-favorite-templates-from-2021/
- Miro vs FigJam (vendor claims): https://miro.com/compare/miro-vs-figjam
- Japan data residency, 29 September 2026: https://miro.com/newsroom/

Acquisition

- TechCrunch, 10 September 2026: https://techcrunch.com/2026/09/10/bending-spoons-to-buy-collaboration-tools-maker-miro-for-1-36b-90-less-than-its-2022-valuation/
- The Next Web: https://thenextweb.com/news/bending-spoons-miro-acquisition-1-355bn and https://thenextweb.com/news/bending-spoons-completes-miro-deal
- Completion, Business Wire 26 October 2026: https://finviz.com/news/407788/bending-spoons-completes-the-acquisition-of-miro
- Miro's statement: https://miro.com/blog/miro-bending-spoons/

Reviews and community

- G2: https://www.g2.com/products/miro/ and https://g2.com/products/miro/reviews?page=3
- Capterra: https://www.capterra.com/p/128955/Miro/reviews/ and pricing https://capterra.com/p/128955/Miro/pricing/
- Trustpilot: https://uk.trustpilot.com/review/miro.com
- TrustRadius FigJam vs Miro: https://www.trustradius.com/compare-products/figjam-vs-miro
- Third-party pricing: https://www.vendr.com/marketplace/miro, https://saascrmreview.com/miro-pricing/, https://www.withorb.com/pricing-atlas/miro, https://usagepricing.com/blueprint/miro, https://www.casrai.org/guides/miro-pricing
- Community: lag https://community.miro.com/ask-the-community-45/is-the-board-too-big-lagging-3513, https://community.miro.com/ask-the-community-45/i-wish-miro-wasn-t-lagging-27247, https://community.miro.com/ask-the-community-45/miro-boards-are-laggy-any-fixes-19156; offline mode https://community.miro.com/ideas/offline-mode-925; facilitation https://community.miro.com/ask-the-community-45/the-most-essential-facilitation-feature-miro-is-still-missing-27984; who voted https://community.miro.com/ask-the-community-45/how-to-see-who-voted-for-what-24785; Flows/Sidekicks as MCP tools https://community.miro.com/ideas/expose-flows-sidekicks-as-mcp-server-tools-27923; Talktrack playback https://community.miro.com/ask-the-community-45/does-the-new-talktrack-keep-interactive-board-playback-and-why-the-switch-29533; toolbar https://community.miro.com/ask-the-community-45/home-and-spaces-update-feedback-28790; slides rows https://community.miro.com/ideas/slides-format-allow-for-multiple-rows-of-slides-23754
- Alternatives and local-first context: https://alternativeto.net/software/miro--formerly-realtimeboard/, https://affine.pro/blog/miro-alternatives (vendor), https://hnshowcase.com/post/47733097/whitebloom-local-whiteboard, HN "Local-first software" https://news.ycombinator.com/item?id=44473135
- Facilitation guide (third party): https://www.gend.co/blog/miro-sidekicks, https://www.gend.co/en-ca/blog/miro-workshop-facilitation

YouTube walkthroughs (titles as listed; content not watched in full for this research)

- "Advanced tips and features: 10 things you don't know about Miro": https://www.youtube.com/watch?v=-btrREcTBPc
- "Miro Shortcuts Tutorial (Advanced): Command Palette, Layers, Zoom and Navigation": https://www.youtube.com/watch?v=RR_3NdJO3kc
- "MIRO tips & tricks: THE BEST SHORTCUTS": https://www.youtube.com/watch?v=WKAVQqccAMg
- "5 Advanced Mind Mapping Tips for Power Users": https://www.youtube.com/watch?v=NIakfemRbno
- "The COMPLETE MIRO Board Tutorial 2022 – Beginners to Advanced": https://www.youtube.com/watch?v=E2pStKSgmUA
- Playlist "How to Use Miro (Updated 2026)": https://www.youtube.com/playlist?list=PLmiHe0R4hbzSkOo2FWVaBQE9WlHRr3a92
- Playlist "How to Use Miro AI: From Beginner to Advanced": https://www.youtube.com/playlist?list=PLmiHe0R4hbzT86yV-8m90iM5Sw8uo36-I
- "Meet Your AI Sidekicks in Miro": https://www.youtube.com/watch?v=cPL2Xe2k4zE
- "Miro Flows Tutorial": https://www.youtube.com/watch?v=n1JzeddLwWE
- "How to use Miro Flows & Sidekicks for Product Development": https://www.youtube.com/watch?v=8rmTSbHzWR0
- "How to use Miro Flows & Sidekicks for Rapid Prototyping": https://www.youtube.com/watch?v=ZLie2J0J7Uc
- "Stop Using Miro Like a Beginner" (TeamRelated): https://teamrelated.com/videos/stop-using-miro-beginner
- "100 Miro tips in 35 minutes" (community post linking the video): https://community.miro.com/inspiration-and-connection-67/100-miro-tips-in-35-minutes-15597

No studies were used. The design observations in section 5 that carry no source are the researcher's own and were not checked against Miro's design documentation beyond the Aura announcement.
