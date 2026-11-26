# FigJam: product teardown (research, 2026-11-26)

Research for the UnboundSlate canvas (Epic 2). FigJam is Figma's online whiteboard. This file covers what it ships as of late November 2026, what users praise and complain about, why it *feels* so good, where UnboundSlate stands against it, and what a local-first, AI-native canvas can do that FigJam cannot.

**How to read this.** Every claim carries a source in section 8. Claims marked **(unverified)** come from a single third-party page, conflict between sources, or are the researcher's own observation of the product rather than something documented. Statements about look and motion in section 5 are observations unless a source is given.

---

## 1. Summary

- **Position.** FigJam is the whiteboard inside Figma: included in every Figma seat, cheapest as a **Collab seat ($3 / month on Professional)**, aimed at design and product teams who already live in Figma. It is narrower than Miro by design (no docs, no data tables beyond simple grids, no prototypes) and wins on **feel**: playful social presence (stamps, emotes, cursor chat, high fives, music), clean visual design, and a very low learning curve. G2 4.6 from ~460 reviews; Capterra 4.8 from 37.
- **AI in 2026.** On **19 November 2026 the Figma agent became the main way to use AI in FigJam** (GA on all paid plans, announced in the release notes on 23 November): one prompt creates boards and diagrams, organises or summarises board content, and turns a messy board into a **"Spec" with summary and next steps**, pulling context through connectors (Hex, Slack, Asana, Dovetail, Notion). The older FigJam AI tools stay: generate boards, **sort stickies** (by topic, colour, author, stamp count or stamp type, into a new section), **summarise**, rewrite/translate/shorten, image generation and editing, and the **Jambot** widget. All are powered by **OpenAI**.
- **Agents from outside.** "FigJam is now your coding agent's whiteboard too" (28 April 2026): the Figma MCP server's `generate_diagram`, `get_figjam` and `use_figma` tools plus the **`figma-use-figjam`** skill let Claude Code, Codex, Cursor and others read and write FigJam boards (architecture diagrams, ERDs from Markdown plans). Free during the beta.
- **Hard limits.** The canvas is **not infinite**: a Figma staff member says boards need bounds because canvas coordinates reserve memory, against a ~2 GB per-tab browser memory limit; the workaround is **Pages**. Large boards with hundreds of assets get sluggish. The free Starter plan allows **3 FigJam files** in its team folder. Visitors without an account only get **24-hour open sessions**.
- **Complaints.** Too simple for complex work (two line thicknesses, shapes that cannot be flipped, simplistic tables that cannot be connected row to row, limited wireframing), finicky connectors after 2025 updates, few advanced templates, lag on big boards, and sharing with people who have no Figma account.
- **What this means for UnboundSlate.** FigJam sets the bar for **how a whiteboard should feel**, not for what it can hold. UnboundSlate already exceeds it in structure (17 flowchart shapes with roles, tables, comments, Doc ↔ Canvas, export to open formats, agent-readable descriptions). The gaps are social presence (multiplayer, cursors, emotes, spotlight), a few beloved micro-interactions (Tidy up, quick-create next sticky, stamps wheel), built-in sorting/summarising, and AI-to-deck. FigJam's AI is cloud-only, metered in credits and blind to anything outside Figma unless a connector exists; ours can run on the user's files and keep a reviewable diff.

---

## 2. Feature inventory: Epic → Feature → Detail

### 2.1 Board and objects

| Feature | Detail |
| --- | --- |
| Board and pages | A FigJam file has **pages** (since Config 2024), because a single canvas is bounded. A November 2025 request complains that horizontal scrolling on a page is restricted and asks for a storage-based limit instead of a fixed pixel size. |
| Stickies | **S** places a sticky; colours; author name can be shown on stickies **(observation)**; **⌘⏎ quick-creates the next sticky** next to the selected one; ⌘D and ⌥-drag duplicate; wide sticky option **(observation)**. Themed sticky colours in the Hello Kitty and Friends collaboration (Sanrio). |
| Shapes | Basic and flowchart shapes; a 2025 user tied "more colours and shapes" updates to worse alignment. Users report shapes cannot be flipped (e.g. a speech bubble for a two-person conversation, September 2026). |
| Connectors | **X** bent (elbow) connector, **L** straight. A second help article gives **⇧C** for the elbow connector **(conflicting; may be a layout or version difference)**. Snap-to-grid connectors for diagramming. Only **two line thicknesses** (user complaint, September 2026). |
| Sections | Named areas that group content; used as the output container of AI sort; can be auto-resized to content on demand, but there is **no setting to keep them auto-sized** and **no auto-layout inside sections** (community requests 2023–2026; a community plugin applies Figma Auto Layout to sections). Mobile: share links to a specific section, export a section (November 2026). |
| Tables | Simple tables; reviewers call them "very simplistic"; rows cannot be connected with arrows (so no ER-style modelling); a request asks for shortcuts to add rows/columns. |
| Text, marker, highlighter, washi tape | Drawing tools including washi tape (themed in the Sanrio collaboration). |
| Stamps | Emoji stickers placed on the board or on objects for feedback and lightweight voting. A **stamp wheel** shows recent and frequent stamps; **+** opens more. **Custom stamps are not possible** (use sticker packs from libraries instead). **Team face stamps** (assign people to objects) need a Figma Organization. Resize by holding or dragging handles. K-12 accounts get a limited set. |
| Emotes | Temporary emoji bursts that do not persist: click for a burst, click-and-hold for a stream. Open the stamp picker, pick an emoji, hold ⇧ and click. **E** selects the emote tool. Available with view or edit access. |
| Cursor chat | **/** opens a temporary message bubble attached to your cursor; Esc closes. One of the features the team added late "to delight users". |
| High five | Shake the cursor left-right or hold **H**, then bump into another person's high-five cursor. Exits on release, Esc, click, another shortcut or a menu; fades when idle. "Shake cursor for high five" can be turned off in Preferences. |
| Widgets | Interactive community objects on the board (Figma's open platform). Popular: **Photo Booth** (webcam selfies on the board), **Bitmoji** avatars, **Asana** widget, **Simple Vote** (anonymous or named votes), polling widgets, **Jambot** (AI, see 2.4). Widget samples on GitHub. |
| Plugins | Figma Community plugins run in FigJam (e.g. section auto-layout plugin). |
| Embeds | Embedding Figma frames is **not linked back to the source file**; users paste URLs separately (February 2025 complaint). |
| Images | Upload; AI image tools (2.4). |
| Mobile and iPad | iPad app for sketching and collaboration. **November 20, 2026:** mobile comment indicators, frame preview slider, page dropdown, share links for pages or sections, export of sections and images, resume where you left off. |

### 2.2 Layout helpers

| Feature | Detail |
| --- | --- |
| Tidy up | Arranges stickies and shapes into a **uniform grid of rows and columns**; adjust horizontal and vertical spacing and **reorder while keeping the spacing**. Not for connectors. |
| Smart selection | For three or more items with equal spacing: drag handles to change spacing for all at once, drag an item to swap order (a Figma-wide feature). |
| Auto-layout of stickies | No auto-layout container in FigJam; Tidy up plus AI sort into sections is the substitute. Community threads ask for auto layout in sections and "drag to reflow" (2023–2026). |
| Alignment | Users in 2025 reported half-unit spacing inaccuracies and shapes inside sections not aligning; Figma support could not reproduce it. |

### 2.3 Keyboard shortcuts (documented in Figma's help)

| Action | Mac |
| --- | --- |
| Sticky | S |
| Quick actions bar (type a tool, e.g. "sticky") | ⌘/ |
| Quick-create next sticky from the selected one | ⌘⏎ |
| Duplicate / duplicate by drag | ⌘D / ⌥-drag |
| Bent connector / straight connector | X (or ⇧C, conflicting) / L |
| Multi-select | ⇧-click |
| Emote tool | E |
| Emote burst with a chosen emoji | ⇧-click |
| High five | hold H |
| Cursor chat | / |
| Shortcut panel | in the Help menu; custom shortcuts are **not** possible |

Other single-key tools (sections, shapes, text, marker) exist in the shortcut panel but were **not verified** in this research. A forum thread titled "Keyboard shortcuts for FigJam suck" and another asking for Tab to create a new note show that keyboard-first users feel underserved.

### 2.4 AI

| Feature | Detail |
| --- | --- |
| **Figma agent in FigJam** (GA 19 November 2026) | Prompt-driven agent: creates boards and diagrams, organises or summarises board content, turns ideas into next steps, and accepts follow-ups. **Connectors and attachments**: pulls context from Hex, Slack, Asana (release note) and Dovetail, Notion (product page). Turns a cluttered board into an organised **Spec** with summary and next steps. All paid plans. At Config 2026 (23–25 June) it was "coming soon"; an AI-credit overview from July 2026 still called the agent beta with gradual rollout. Credit use of the agent in FigJam: **not verified** (the agent page said it did not consume credits during the open beta). |
| Generate boards and diagrams (FigJam AI) | From a prompt or a suggested template ("Let's make a…" field): meeting and team-exercise boards, diagrams and flowcharts, **timelines and Gantt charts**, team project plans. Shorts show a meeting board and a sitemap generated in seconds. |
| Sort stickies | Select stickies → **Organize → Sort stickies**: by **Topic, Colour, Author, Stamp count, Stamp type**. FigJam AI **creates a copy** of the stickies in a **new section**, categorised; you adjust manually. A community request asks to organise more than stickies. |
| Summarise | Select two or more stickies → Organize → **Summarize**: a new board object with the written summary, copyable or shareable by link; labelled as AI-generated. |
| Rewrite, translate, shorten, adjust tone | Text tools on selected text. |
| Image tools | Make image, edit image, remove background, boost resolution, expand beyond borders, isolate objects, erase objects or text. **18 November 2026:** generate **2, 4 or 6 images** from one model, or run one prompt across **up to 3 models** at once. |
| Jambot | ChatGPT-powered widget (open beta): brainstorm, summarise stickies, mind maps, reframe text, answer questions, generate code; 11 features. |
| Board → slide deck | "**Turn FigJam board into deck**" (File menu, page menu, Share, or right-click on stickies): Figma AI sorts and summarises the board into a draft Figma Slides deck. From Slides: New slide → "Make Slides with an outline" → choose a FigJam board. Paid plans. Users report empty picture frames in converted decks, and ask for "one section → one slide" (April 2026). |
| Model and data | Inputs are sent to the **OpenAI API**; not used for training; OpenAI retains data temporarily. AI can be switched off by admins. |
| Credits | Starter: **150 per day, up to 500 per month**; Collab and Dev seats **500 / month**; Full seats **3 000 / 3 500 / 4 250** (Professional / Organization / Enterprise). Seat credits do not roll over; admins buy more by subscription or pay-as-you-go. Enforcement of seat limits started **18 March 2026**. A forum thread asks why one AI credit costs "6× more than a full seat credit" **(title only, unverified)**. |

### 2.5 Agent and developer surface

| Feature | Detail |
| --- | --- |
| Figma MCP server + FigJam | Blog post 28 April 2026. Tools: `generate_diagram` (extended for architecture and ERD layouts), `get_figjam` (pull diagrams and decisions back into the coding environment), `use_figma` (create or edit on the canvas, shipped March 2026), `create_new_file`, `upload_assets` (images). |
| Skills | **`figma-use-figjam`** (foundational: read and write boards; needs a FigJam file URL or selection link and edit access; source in `figma/mcp-server-guide` on GitHub), **`generate-project-plan`** (docs, codebases or conversations → a visual board), `figma-generate-diagram` as a base for custom skills. A registry review calls the skill description vague. |
| Clients | Augment, Claude Code, Codex, Copilot CLI, Copilot in VS Code, Cursor, Factory, Kiro, Warp. "FigJam diagramming in Claude" Figma Live session. |
| Price | "A paid API, but free during the beta" while Figma works out seat accounting for agents. |
| Widget and plugin APIs | Public; widget code generator; community distribution. |

### 2.6 Facilitation and meetings

| Feature | Detail |
| --- | --- |
| Timer | Anyone in the file can start, pause, **add time** and stop; lives in the "Timer, voting and music" panel; can be minimised to the top bar. All plans. |
| Music | Preset tracks played to **everyone in the file**; each person sets or mutes their own volume. |
| Voting | Paid teams: anyone can start a session on a prompt; anyone with edit access votes (also visitors in open sessions); **votes are anonymous** and others' votes are visible only **after the session ends**. Launched October 2022. A request asks for vote-setting options. |
| Spotlight | Gather collaborators to follow your view of the board. |
| Audio and chat | Built-in audio conversations; not available to open-session visitors (help page, June 2025) **(sources conflict)**. |
| Open sessions | Invite anyone **without an account** to edit for **24 hours**; renewable by starting a new session. Visitors can add stickies and shapes, use the timer and vote, but cannot start votes, open the main menu or end the session. Professional and up. |
| Stamps as votes | Stamp count is a sort key for AI sort (above). |
| Education | Requests for admins to switch features off for students. |

### 2.7 Templates

- **300+ templates** plus custom templates; the Figma Community hosts many more.
- Named on the product page: **Project kickoff, Flow chart, Weekly team meeting, Customer journey map, Standup, Retrospective, Roadmap review, Project timeline (Gantt chart)**.
- AI-generated templates from a prompt (2.4). G2 reviewers still name "limited selection of templates" and "finicky templates" (the latter quoted on Miro's comparison page, so selected by a competitor).

### 2.8 Pricing (figma.com/pricing, November 2026)

| Plan | Full seat | Dev seat | Collab seat (FigJam + Slides) |
| --- | --- | --- | --- |
| Starter | free | free | free; **3 FigJam files** in the team folder (drafts unlimited); 150 AI credits / day up to 500 / month |
| Professional | $16 / month | $12 | **$3** |
| Organization (annual) | $55 | $25 | $5 |
| Enterprise (annual) | $90 | $35 | $5 |

Third-party pages give Professional Collab at $3 annual / $5 monthly **(unverified)**. The Collab seat makes FigJam far cheaper than Miro Business ($20).

### 2.9 Figma Slides relation

- Figma Slides is a separate file type in the same suite, included with Collab seats. FigJam boards can be turned into a deck by AI summarisation (2.4); there is no structural "frames as slides" in FigJam itself, and copying a FigJam section into Slides creates a section, not a slide (community, April 2026).
- The Figma agent is GA in both FigJam and Slides since November 2026.

---

## 3. What users love (sourced)

1. **Ease of use.** G2 reviewers call it "incredibly easy to use, enhancing collaboration without overwhelming with features"; it is the most frequent positive theme.
2. **Delight and social presence.** Figma's team added cursor chat and other "delightful moments" on purpose late in development; Photo Booth is repeatedly named a favourite widget; collaborations like Hello Kitty cursors and washi tape and April Fun Day retro cursors show that play is part of the brand.
3. **Figma integration.** A natural choice for design teams already in Figma (comparison sites); TrustRadius reviewers prefer it for design-based ideation workshops.
4. **Price.** Included in every seat; $3 Collab seat.
5. **Low-friction guests.** 24-hour open sessions without login.
6. **Fast AI starts.** Meeting boards, sitemaps and diagrams "in seconds" (Figma shorts and tutorials); sort by theme into sections.

## 4. What users hate / limits (sourced)

| # | Complaint | Evidence |
| --- | --- | --- |
| 1 | **Too limited for complex work**: advanced tools and templates missing, more advanced diagramming wanted, architecture-specific components missing. | G2 summaries and reviews |
| 2 | **Visual constraints**: only two line thicknesses, shapes cannot be flipped, "over-optimised" for simplicity; user considers moving to Miro. | forum, 16 September 2026 |
| 3 | **Tables are simplistic**; rows cannot be connected; one user pays for Lucidchart only for ER modelling. | G2; forum, 4 February 2025 |
| 4 | **Stamps favour novelty over function**: no "priority" or "insight" marker. | forum, 4 February 2025 |
| 5 | **Connectors and alignment degraded** after 2025 updates ("finicky" lines, shapes in sections misaligned, half-unit spacing). | forum, 27 April 2025 |
| 6 | **Performance on large boards** "a bit sluggish" with hundreds of assets; sluggish panning, poor when screen-sharing in Teams; staff advice: split files, compress images. | G2; Figma forum threads |
| 7 | **Bounded canvas**: boards are not infinite (memory reserved for coordinates); Pages as a workaround; restricted horizontal scroll. | Figma forum (staff reply), November 2025 request |
| 8 | **Weak link to Figma**: cannot transfer exactly what was made in FigJam to Figma; embedded frames not linked to source. | G2; forum February 2025 |
| 9 | **Sharing with people without a Figma account** is awkward beyond 24-hour sessions. | Capterra |
| 10 | **Keyboard support**: "Keyboard shortcuts for FigJam suck"; no custom shortcuts; no Tab for a new sticky. | forum threads |
| 11 | **Board → Slides is lossy**: empty image frames, no section-to-slide mapping. | forum 2026 |
| 12 | **AI is cloud-only and metered**: OpenAI processing, credits enforced since March 2026, no AI on the free plan's FigJam tools beyond the credit allowance. | Figma help, Figma blog |

No relevant Reddit or Hacker News threads about FigJam surfaced in this research; Reddit sentiment is therefore **not covered**.

---

## 5. Design and interaction notes

FigJam is the quality bar for **feel**. These notes describe *why* it feels good so that we can exceed it with our own visual language (Signal, Amber, hairlines, Geist; see `docs/ui-shell.md`), not imitate its look. Unless a source is given, these are **observations of the product (unverified)**.

**Presence and play**

- **Other people are visible as people, not as boxes.** Coloured cursors with name labels, smoothly interpolated between network updates, so motion looks continuous rather than jumping. Cursor chat puts words *at the cursor* instead of in a side panel. Emotes are ephemeral: they say "I like this" without leaving litter on the board. High five is pure social glue and can be switched off (sourced).
- **Play is bounded.** Delight features are temporary (emotes, cursor chat) or opt-out (shake-to-high-five), and the serious content (stickies, sections) stays calm. This separation is the lesson: delight at the edges, clarity at the centre.
- **Shared ambient state.** Music everyone hears with a personal volume (sourced), a timer anyone can extend (sourced). These make a remote session feel like a room.

**Objects**

- **Stickies feel like paper**: soft pastel fills, a subtle drop shadow that lifts them off the board, generous padding, text that auto-shrinks to fit, the author's name in small type at the bottom. The quick-create (⌘⏎) places the next sticky exactly beside the last one, so brainstorming is typing, not placing.
- **Big, friendly bottom toolbar** with tools that look like the objects they create (a stack of stickies, a marker), opening into small trays. Hover states and tray openings animate quickly with a slight overshoot.
- **Stamps wheel**: a radial picker near the pointer with recent stamps first (sourced); placing a stamp is one gesture.

**Motion**

- Short, springy transitions (selection handles, trays, emote bursts); zoom is smooth and anchored at the pointer. Nothing waits on the network to show local changes.

**Where FigJam's design falls short (and where we can win)**

- **Simplicity as a ceiling**: two line weights, no flip, simple tables (sourced). UnboundSlate already has four widths, three dash styles, elbow routing, rotation and real tables; we should keep the calm look while offering depth on demand (progressive disclosure in the style bar).
- **Keyboard users are second-class** (sourced complaints). We already have Tab/⏎ mind mapping and a full shortcut sheet; extending this is cheap differentiation.
- **Cute over meaningful markers**: no "priority" or "insight" stamp (sourced). Our deliberately monochrome reactions (+1, ✓, ?, !) carry meaning that agents read; this is the better design for work, as long as presence (emotes, cursors) supplies the warmth.
- **Bounded canvas and memory ceiling** in the browser; a native app with local files can offer a truly unbounded board.

**Lesson for UnboundSlate:** the target is "FigJam's warmth + Miro's depth + native speed". Concretely: interpolated cursors (for humans *and* agents), an ephemeral reaction burst that never writes to the file, quick-create of the next sticky, Tidy up, and spring-based motion tuned to 120 Hz ProMotion displays.

---

## 6. Gap vs UnboundSlate (✅ have · ◐ partly · ✗ missing)

Our status from `docs/canvas.md` and the Epic 2 table in `docs/parity.md` (26 November 2026).

| FigJam capability | Us | Notes |
| --- | --- | --- |
| Stickies, colours, author on sticky | ✅ | Author from display name; tags |
| Quick-create next sticky (⌘⏎) | ◐ | Tab/⏎ mind map and click-a-side-dot "next step" do the same for connected items; no unconnected "next sticky" key |
| Shapes, connectors (bent, straight) | ✅ | More than FigJam: 17 shapes with roles, curved/elbow/straight, 4 widths, 3 dash styles, arrowheads |
| Flip shapes | ✗ | Rotation exists, flip does not (FigJam also lacks it) |
| Sections | ✅ | Frames, with template name for agents |
| Section auto-resize / auto-layout | ◐ | Frames grow when agents add items; no auto-layout |
| Tidy up (uniform grid, spacing, reorder) | ✗ | Align and distribute only |
| Smart selection (drag spacing for all) | ✗ | |
| Tables | ✅ | Hairline grid, Tab between cells, paste from Excel |
| Connect table rows | ✗ | (FigJam also lacks it) |
| Pages in a board | ✗ | Separate boards instead; our canvas is not bounded by a fixed size |
| Stamps (emoji stickers) | ◐ | Four monochrome reactions with counts, by design; no free emoji picker |
| Emotes (ephemeral bursts) | ✗ | Needs multi-user presence to matter |
| Cursor chat | ✗ | Needs real-time presence |
| High five | ✗ | Needs real-time presence |
| Multiplayer cursors, spotlight | ✗ | CRDT sync needed (planned) |
| Timer | ✅ | Add-time and pause not verified in our implementation |
| Music | ✗ | |
| Anonymous voting session with prompt | ◐ | Dot voting and ranking; not anonymous per person; no session prompt |
| Open sessions for visitors | ✗ | |
| Audio | ✗ | |
| Widgets / plugin platform | ✗ | Live cards (notes, tasks, GitHub issues) are our built-in "widgets"; no third-party API on the board |
| AI generate board / diagram from prompt | ◐ | Any MCP agent can build boards with `edit_canvas` (with dry run); no in-app prompt |
| AI sort stickies into sections by topic / colour / author / votes | ◐ | Colour and frame clusters exist in the topology; no action |
| AI summarise selection | ◐ | Via external agents; no in-app button |
| Board → Spec / next steps | ◐ | Board → Markdown description and Doc ↔ Canvas exist; no one-click spec |
| Board → slide deck | ◐ | Frames present as slides and export to vector PDF per frame; no deck editor |
| AI image generation and editing | ✗ | OCR of images only |
| MCP read/write | ✅ | Plus dry run, audit log, undo, scoped tokens; FigJam's MCP is a paid API after beta |
| Agent skills (`figma-use-figjam`) | ◐ | `get_schema` documents canvas ops; no packaged skill file |
| Export | ✅ | PNG/SVG/PDF/Markdown/JSON Canvas (FigJam: proprietary file) |
| Comments | ✅ | |
| Mobile / iPad | ✗ | macOS only |
| Offline | ✅ | |
| Big boards | ✅ / ◐ | 60 fps panning at 3 000 nodes in preview; FigJam is bounded by browser memory |

---

## 7. What AI-native + local-first enables (concrete 10× ideas)

1. **Sort, cluster and synthesise as an undoable diff, on device.** FigJam sorts a *copy* of the stickies into a new section, in the cloud, for credits. We can sort **in place** (or as a copy) by topic, colour, author, tag, votes or reactions, show the result as a ghost preview, and accept or undo it, all with a local embedding model. Agents get the same action over MCP with `dry_run`.
2. **"Board → Spec" that lands in the vault, linked both ways.** FigJam's agent turns a board into a Spec object on the board. Ours writes a real Markdown note (decisions, open questions, next steps as real tasks in Work) whose paragraphs are block references to the stickies (we already have `card_to_doc` and `^block` cards). Edit the note and the board updates; move work forward and the stickies show status.
3. **Agent presence that feels like FigJam's people presence.** An agent working over MCP shows up as a named, interpolated cursor with a cursor-chat bubble saying what it is doing ("Grouping 14 stickies by theme…"), works inside the frame it was scoped to, and can be paused with Esc. Delight plus control, without any multiplayer backend: it is a local process writing a local file.
4. **Ephemeral reactions that agents can still read.** Emote bursts never write to the file (like FigJam), but our monochrome reactions do and carry meaning (+1, ?, !). Add a "pulse" summary for agents: which items drew the most `?` in the last session, so an agent can propose answers. FigJam's stamps are emoji with no semantics.
5. **Keyboard-first whiteboarding.** FigJam users complain about shortcuts. Make the board fully drivable from the keyboard: ⌘⏎ next sticky, Tab/⏎ mind map (have), arrow-key navigation between items in reading order, ⌘K with every canvas action and every agent recipe, custom key bindings (FigJam allows none).
6. **Unbounded board with native speed.** No 2 GB tab limit and no pages-as-workaround: a native renderer with level of detail, image tiles and spatial index, published benchmarks at 10 000+ items. One board per workshop, not per page.
7. **Deck from frames, no lossy AI step.** Frames are already slides. Add presenter notes as a field on frames, a deck view, and export to PDF/Keynote with vector content. Optional AI only for speaker notes. FigJam's board → deck is a lossy summarisation with empty picture frames.
8. **Coding-agent whiteboard without a paid API.** FigJam's MCP will become a paid API; ours is local and free. Ship an **UnboundSlate skill file** (like `figma-use-figjam`) that teaches Claude Code / Codex our `edit_canvas` ops, process roles and dry-run workflow, plus `generate-project-plan` equivalents: "repo → architecture board", "PR → review board", and `get_canvas_topology` back into the agent for implementation.
9. **Privacy-grade AI for client workshops.** FigJam sends sticky text to OpenAI. For consultants with client data (our users), offer local models by default and cloud models per board with consent and a visible "AI saw this" footprint in the audit log.
10. **Workshop memory across boards.** Because every board is a file in one vault, an agent can answer "what did we decide about hosting across the last five Acme workshops?" from all boards and notes at once, citing items that zoom on click. FigJam files are isolated in Figma's cloud and need connectors even to see Slack.

---

## 8. Sources

Official (Figma)

- Release notes (Figma agent in FigJam and Slides, 23 November 2026; mobile, 20 November 2026; multiple images, 18 November 2026): https://www.figma.com/release-notes/
- Use AI tools in FigJam (agent from 19 November 2026, tools, OpenAI, plans): https://help.figma.com/hc/en-us/articles/16822138920343
- Generate boards and diagrams with FigJam AI: https://help.figma.com/hc/en-us/articles/18706554628119
- Sort and summarise stickies with FigJam AI: https://help.figma.com/hc/en-us/articles/18711926790423
- FigJam AI page: https://www.figma.com/figjam/ai/
- FigJam product page: https://www.figma.com/figjam/
- Pricing: https://www.figma.com/pricing/ and FAQ https://www.figma.com/pricing-faq/
- AI credits: https://help.figma.com/hc/en-us/articles/33459875669015 and https://www.figma.com/blog/updates-to-ai-credits-in-figma/
- Starter plan (3 FigJam files): https://help.figma.com/hc/en-us/articles/13838684089751-Starter-plan-overview and https://www.figma.com/blog/about-figmas-new-starter-plan/
- FigJam is now your coding agent's whiteboard too (28 April 2026): https://www.figma.com/blog/figjam-your-coding-agents-whiteboard/
- `figma-use-figjam` skill (help): https://help.figma.com/hc/en-us/articles/39166810751895 and registry https://tessl.io/registry/skills/github/figma/mcp-server-guide/figma-use-figjam
- 4 ways we're using our MCP server at Figma: https://www.figma.com/blog/4-ways-were-using-our-mcp-server-at-figma/
- Config 2026 recap: https://www.figma.com/blog/config-2026-recap/ and forum https://forum.figma.com/product-updates-3/everything-announced-at-config-2026-55221; third-party recap https://dev.classmethod.jp/en/articles/figma-config-2026-recap/
- Figma agent page: https://www.figma.com/solutions/ai-design-agent/
- Stamps, emotes and high fives: https://help.figma.com/hc/en-us/articles/1500004290981
- Explore FigJam files (cursor chat, emote shortcut): https://help.figma.com/hc/en-us/articles/15300412458647
- Stickies and shortcuts: https://help.figma.com/hc/en-us/articles/1500004414322 and connectors https://help.figma.com/hc/en-us/articles/1500004291601
- Tidy up: https://help.figma.com/hc/en-us/articles/1500004292221 and Smart selection https://www.figma.com/blog/introducing-smart-selection/
- Timer: https://help.figma.com/hc/en-us/articles/4402269549591-Stay-on-track-with-the-timer-in-FigJam
- Voting, music, spotlight (help, extract): https://help.figma.com/hc/en-us/articles/8538436879767 and https://help.figma.com/hc/en-us/articles/9359912208663
- Open sessions: https://help.figma.com/hc/en-us/articles/4410786053911
- Board → deck: https://help.figma.com/hc/en-us/articles/25968453273495-Generate-a-slide-deck-outline-from-a-FigJam-board-using-Figma-AI
- Widgets and open platform: https://www.figma.com/blog/bringing-the-power-of-our-open-platform-to-figjam/ and https://github.com/figma/widget-samples
- Hello Kitty and Friends: https://www.figma.com/blog/hello-kitty-and-friends-in-figma/
- April Fun Day cursors: https://www.figma.com/blog/april-fun-day-cursors/
- Inside Figma: tips from the team: https://www.figma.com/blog/inside-figma-tips-from-the-team-that-builds-figma/

Design background

- How FigJam's dedication to delight helped build a thriving design community (productboard): https://www.productboard.com/blog/how-fig-jams-dedication-to-delight-helped-build-a-thriving-design-community/ (the page returned 404 to the fetcher; content from the search extract)
- The inside story of how Figma made FigJam (Asana blog, 2022): https://blog.asana.com/2022/11/how-figma-made-figjam-brainstorm
- Fast Company on FigJam: https://www.fastcompany.com/90707015/figma-figjam-whiteboard

Reviews and community

- G2: https://www.g2.com/products/fig-jam/reviews and https://g2.com/products/fig-jam/reviews?page=3
- Capterra: https://www.capterra.com/p/265222/FigJam/reviews/
- TrustRadius FigJam vs Miro: https://www.trustradius.com/compare-products/figjam-vs-miro
- Comparisons (vendor-influenced): https://miro.com/compare/miro-vs-figjam, https://affine.pro/vs/miro-vs-figjam, https://www.teachfloor.com/blog/miro-vs-figjam, https://clickup.com/blog/figmajam-vs-miro/
- Forum: "FigJam is overly constrained" (16 September 2026) https://forum.figma.com/share-your-feedback-26/figjam-is-overly-constrained-58058; "Has FigJam gotten worse?" (27 April 2025) https://forum.figma.com/report-a-problem-6/has-figjam-gotten-worse-39942; "Why is FigJam basically useless to me" (4 February 2025) https://forum.figma.com/ask-the-community-7/why-is-figjam-basically-useless-to-me-37257; canvas bounds https://forum.figma.com/ask-the-community-7/i-ve-run-out-of-free-space-on-the-board-in-figjam-17185 and https://forum.figma.com/suggest-a-feature-11/expand-figjam-pages-canvases-47439; performance https://forum.figma.com/archive-21/performance-is-slow-and-it-feels-sluggish-32541; shortcuts https://forum.figma.com/suggest-a-feature-11/keyboard-shortcuts-for-figjam-suck-15065 and https://forum.figma.com/suggest-a-feature-11/figjam-post-it-tab-for-new-note-13896; section auto-layout https://forum.figma.com/suggest-a-feature-11/auto-layouts-for-figjam-sections-23174 and https://forum.figma.com/suggest-a-feature-11/figjam-setting-to-auto-resize-sections-to-their-contents-without-regular-interaction-51456; AI organise more than stickies https://forum.figma.com/share-your-feedback-26/suggestion-allow-ai-organization-of-more-than-sticky-notes-in-figjam-40029; section → slide https://forum.figma.com/suggest-a-feature-11/select-sections-in-figjam-turn-into-slides-in-figma-slides-53017; FigJam → Slides images https://forum.figma.com/suggest-a-feature-11/convert-figjam-to-images-when-importing-it-to-slides-39720; voting launch https://forum.figma.com/archive-21/launched-voting-functionality-33912; vote settings https://forum.figma.com/suggest-a-feature-11/would-like-to-have-the-option-to-have-vote-settings-options-18836; AI credit cost https://forum.figma.com/share-your-feedback-26/why-is-1-ai-credit-6x-more-expensive-than-a-full-seat-credit-49944
- Third-party pricing: https://usagepricing.com/blueprint/figma, https://www.activepieces.com/blog/figma-pricing-2026-plans-seats-and-billing-costs.md
- Widgets roundup: https://mockuuups.studio/blog/post/best-figma-widgets/, Jambot https://uxplanet.org/figma-jambot-2b99f25499e7

YouTube walkthroughs (titles as listed; not watched in full for this research)

- "FigJam 101: Introduction tutorial for creating flows & brainstorming": https://www.youtube.com/watch?v=HGsMNYq889U
- "Navigating a FigJam file" (Figma): https://www.youtube.com/watch?v=UcQGncruW_w
- "How to Use FigJam for Diagramming (2026)": https://www.youtube.com/watch?v=Ygyd6HPH_9M
- "HOW TO USE FIGJAM (STEP-BY-STEP GUIDE 2026)": https://www.youtube.com/watch?v=rWfrKXXorl4
- "How to start jamming in FigJam (Full 2026 Guide)": https://www.youtube.com/watch?v=racvdbsMxqU
- "FigJam Tutorial for Beginners": https://www.youtube.com/watch?v=jjvA_r-5pFU
- "FigJam AI Demo": https://www.youtube.com/watch?v=dNJmTqHLZH8
- "Generate a meeting board in seconds with FigJam AI": https://www.youtube.com/watch?v=fIXHpGmlG88
- "Generate a diagram in seconds with FigJam AI": https://www.youtube.com/watch?v=p79DeadAU5I
- "Automatically generate a sitemap with FigJam AI": https://www.youtube.com/watch?v=IpsxoocDcL8
- "Figma Live: FigJam diagramming in Claude": https://www.youtube.com/watch?v=ptb-UOzgtQQ

No studies were used. Section 5's descriptions of look and motion are the researcher's own observations and were not checked against Figma design documentation.
