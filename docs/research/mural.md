# Mural teardown: what we would buy, and what UnboundSlate must beat

Research date: 2026-11-26. Scope: Mural (mural.co), the digital whiteboard, studied as if we wanted to acquire it. Priority 1 for UnboundSlate: client brainstorming fullscreen on a big infinite board that feels inviting, calm, premium and effortless.

**How to read this file.** Every claim carries a source tag like `[S12]`; the numbered list is in section 8. Claims marked **(unverified)** come from third-party guides, old material or could not be checked against an official Mural page. Mural's help centre (`support.mural.co`) answered every automated request with HTTP 401 or an empty "Loading / CSS Error" shell during this research, so official help articles could **not** be read directly; the details below come from Mural's feature pages, release notes, blog, the official learning portal (`learning.mural.co`), the pricing page and third-party walkthroughs. G2, Capterra and Software Advice answered 403; their figures come from search-engine snippets of those pages.

---

## 1. Summary

1. Mural is the facilitator's whiteboard: its moat is not the canvas but the "Facilitation Superpowers" (Summon, Take control, Timer, anonymous Voting sessions, Private mode, Outline with hide/reveal, Facilitator lock, Laser pointer, Celebrate, Hide cursors, Custom toolbar), most of them available even on the Free plan [S1][S2][S30].
2. In 2025–2026 Mural shipped a steady stream of AI (clustering with preview, summarise, ideas, mind maps, sentiment, rewrite/translate, AI diagrams, a redesigned guided "Mural AI" in July 2026) and, from September 2026, an official **MCP server** (public preview, headless since Nov 2026) that lets Claude, ChatGPT, Cursor, Copilot and Gemini read and write boards [S5][S6][S7][S8].
3. Users love ease of use for workshops, template guidance and the facilitation controls; they complain about lag on busy boards, billing/support, a learning curve for the full feature set, weak drawing, and frequent UI changes [S9][S10][S11][S12].
4. UnboundSlate already beats Mural on agent readability (topology + Markdown + Mermaid, dry run, audit log, undo), Doc ↔ Canvas, export fidelity and local performance, but is **single-user**: Summon, Follow, Take control, visitor links, cross-person anonymous voting and live presence are all missing.
5. The winning move is not to clone Mural's multi-tenant SaaS but to own the **in-room and screen-shared client workshop** first (fullscreen presenter + facilitator HUD, timer with music, laser, celebrate, voting sessions, AI clustering with dry run), then add LAN/QR guest joining and CRDT presence.

---

## 2. Feature inventory (Epic → Feature → Detail)

### Epic A. Canvas and navigation

| Feature | Detail | Source |
| --- | --- | --- |
| Canvas types | Infinite canvas or fixed/custom-size canvas, chosen in Mural settings | [S13] (unverified, third-party) [S3] |
| Navigation | Arrow keys pan, Shift+arrows pan faster, Space+drag pans; Z + marquee zooms in; fit to content; +/- zoom without Cmd/Ctrl (Dec 2025), centres on selection | [S14][S4] |
| Mouse vs trackpad | Switchable "Mouse settings" (Mar 2026), marquee selection by default, new Select and Hand tool | [S5][S15] |
| Zoom smoothness | Smoother wheel and pinch zoom (Sep 2025); finer +/- steps (Nov 2025); streamlined zoom/navigation (Mar 2026) | [S4][S5] |
| Performance work | Rebuilt mouse interaction system, lower browser memory (Jul 2026); faster loading of text-heavy murals (Apr 2025) | [S5][S4] |
| Minimap | Toggle on/off to free space | [S16] |
| Search | Ctrl/Cmd+F searches elements in a mural; Ctrl/Cmd+K searches murals and rooms; filter by object type (e.g. "Profile") | [S17] (unverified) [S4] |
| Capacity | "Mural is almost full" messaging exists (May 2025), i.e. a per-mural object/size cap; the number is not published | [S4] (limit unverified) |
| Activity log / object history | Activity log with restore; object activity history from the context menu (Mar 2026) | [S4][S5] |
| Version history | Preview past versions, copy content or create a new mural from them; **Business and Enterprise only**, Nov 2026 | [S5] |
| Tablet | Long-tap menus, Apple Pencil drawing mode, touch rotation (Sep 2026); redesigned iOS/Android apps (Mar 2025) | [S5][S4] |

### Epic B. Content types

| Feature | Detail | Source |
| --- | --- | --- |
| Sticky notes | Presets: 3×3 square (Ctrl+Alt+N), 5×3 rectangle (Ctrl+Alt+M), circle (Ctrl+Alt+X); "Switch type" changes shape; resizable; rounded corners and drop shadows since the 2022/2023 redesign | [S17][S18][S16][S19] |
| Sticky creation flow | Double-click canvas = new sticky; **Tab** adds the next sticky; drag-to-add from the toolbar, which remembers the last object (May 2025) | [S14][S4] |
| Sticky formatting | Bold, italic, underline, strikethrough, bulleted and numbered lists (shortcuts or "T" menu); several hyperlinks per sticky (Mar 2025); Shift+Enter soft break | [S16][S4][S17] |
| Sticky colours | Palette widened for WCAG AA (2022); updated palette with separate yellow and orange columns (Mar 2026); Enterprise company colours and themes (Jan 2026) | [S19][S5] |
| Copy formatting | Copy style from one sticky/shape/connector/text and apply to others of the same type | [S20] |
| Text | Title (Ctrl+Alt+H), text box (Ctrl+Alt+T); rich-text paste from Word/Google Docs keeps formatting | [S17][S4] |
| Shapes | Rectangle (Ctrl+Alt+R), oval (Ctrl+Alt+O), plus shape library; **AWS, Azure, Google Cloud** architecture icon libraries (Mar 2026); hyperlinks on shapes and images | [S17][S5][S4] |
| Connectors and lines | Hold **C** and drag to draw an arrow; line Ctrl+Alt+L, connector Ctrl+Alt+C; Shift snaps rotation; endpoints turn blue when attached to areas, widgets or table cells | [S14][S17][S4] |
| Icons | The Noun Project integration (very large icon catalogue) | [S3][S21] |
| Images, GIFs, emoji | Unsplash images, GIPHY GIFs; unified **Images panel** for emojis, GIFs and images (Feb 2026; Bing image search retired); image upload Ctrl+Alt+U; HEIC support; in-tab image viewer with full screen and zoom | [S3][S5][S16] |
| Files and PDFs | Documents, spreadsheets, Dropbox, OneDrive; **PDF → mural** import (Aug 2025); PowerPoint add-in imports decks | [S21][S4] |
| SVG | Pasted SVG stays vector (Jul 2026) | [S5] |
| Tables | Tables with row/column resize, auto-save, multi-cell formatting (Jun 2026); spreadsheet paste options: table, sticky grid, paragraphs, text box (Apr 2026); single Excel cell → sticky (May 2026); **Live tables** with spreadsheet controls and a **board view** (Nov 2026) | [S4][S5] |
| Mind maps | Enter creates a node; collapse/expand individual nodes (Jul 2025); AI generation and expansion; bulk AI actions on many nodes (Oct 2025) | [S4] |
| Diagrams | Mapping/diagramming for flows, journeys, hierarchies; AI flowcharts and diagrams | [S3][S4] |
| Drawing | Draw mode (D); Apple Pencil on tablet; reviewers rate drawing weaker than Microsoft Whiteboard (G2 8.3 vs 9.0) | [S17][S5][S10] |
| Areas | Containers that "absorb" objects; tiled areas (usable as voting scope); white default background (Dec 2025); **nested areas** for all users (Mar 2026), flexible areas (Feb 2026); groups and connectors absorbed with content | [S4][S5][S22] |
| Groups | Ctrl+G / Ctrl+Shift+G; drag a group from empty space inside it (Dec 2025) | [S17][S4] |
| Live embeds | Live, interactive embeds on the canvas on all plans (Sep–Oct 2026); link thumbnails | [S5][S4] |
| Integration cards | Jira / Azure DevOps interactive work-item cards, Linear issues, GitHub PR cards, Salesforce and LinkedIn profile/company cards, Microsoft Planner, Asana, Rally (two-way sync) | [S4][S5] |
| Smart planner | Plan and track work on the canvas with views, pairs with Jira and Azure DevOps (Mar 2025) | [S4] |
| Content library | Personal library of reusable object groups across murals and workspaces | [S20] |
| Comments | Commenting on content (G2 rates commenting 8.7) | [S3][S10] |

### Epic C. Facilitation ("Facilitation Superpowers")

| Feature | Detail | Source |
| --- | --- | --- |
| Facilitator role | Mural creators are facilitators automatically; facilitation rights can be given to any member before or during a session from the members icon; facilitators carry a star/badge on their avatar | [S20][S23][S24] |
| Summon | Avatar menu → **Summon everyone**: all collaborators jump to your view; you see who was summoned; they can move away afterwards. Learning content advises announcing it first, because a sudden jump is alarming | [S25] |
| Follow / Ask to be followed | Hover your avatar → "Ask to be followed" (collaborators may decline); click someone's avatar → Follow; moving away unfollows | [S25] |
| Take control | Locks collaborators to the facilitator's view until released | [S2][S25][S26] |
| Timer | Defaults to 5 min; +/- or typed minutes; pause, **+1 min, +5 min**, end; visible to all; end tone with "time is up" bar; sound selectable or off; uses server time (Nov 2025); works in Presentation mode (Apr 2026). **No background music found** in any Mural source (Miro and FigJam do have timer music) | [S24][S27][S4][S5] |
| Voting sessions | Start from the voting button next to the timer: session **name/topic**, **votes per participant** (+/-), **who can end** (any member vs. only me and facilitators), **where to vote** (entire canvas or a specific area), **what can be voted on** (e.g. only sticky notes, icons, files, headings/paragraphs, tiled area). Click to vote, several votes per object allowed, Shift+click removes; remaining votes shown at top; facilitator sees live who is voting and votes left; **anonymous**; ending warns if votes remain; **results page** ranks objects with total votes and unique voters, re-openable later; **CSV export** of results (Oct–Nov 2026) | [S28][S29][S5] |
| Private mode | Hides everyone's new content from each other to avoid groupthink; on ending, option to **show authors**, then "End private mode and reveal content"; private stickies stay editable for their authors (Sep 2026) | [S2][S31][S5] |
| Outline | Ordered sections/steps of a session; facilitator tips and instructions in the outline; two-level nesting (Jun 2026); closed by default | [S2][S32][S5][S4] |
| Hide & reveal | Hide outline steps and their content until you are ready | [S2][S3] |
| Presentation mode | Launch from toolbar or Outline; default **full screen** with a hover menu holding **Timer, Laser, Celebrate**; Outline thumbnails; works even with an empty outline; arrow keys (incl. Up/Down since Jul 2026); toolbar hidden | [S4][S33][S5] |
| Laser pointer | Highlight areas while presenting | [S2][S30] |
| Hide cursors | Facilitator hides non-facilitator cursors for everyone; facilitators' cursors stay visible | [S20] |
| Facilitator lock / Super lock | Objects only facilitators can move; bulk lock/unlock from the Facilitation menu with unlock limited to facilitators or open to all (Mar–Apr 2026); Ctrl+Shift+A selects including locked | [S2][S3][S5][S17] |
| Custom toolbar | Facilitator decides which tools participants see | [S2][S34] |
| Custom avatars | Theme for anonymous visitor avatars (animals in the demos) | [S2][S25] |
| Reactions | Five emoji in the bottom bar float across everyone's screen; quick picks include a green check (Apr 2026); hover details for reactions on objects (Nov 2026) | [S16][S5] |
| Celebrate | Confetti burst from the avatar menu or presentation hover menu | [S20][S4] |
| Quick Talk | In-mural voice call (Dolby.io), voice-only possible (2020; current status **unverified**) | [S20] |
| Templates with guidance | Templates show prep time, collaboration time and recommended participants; tool-tip/tutorial sections on canvas; how-to videos on 117–130 popular templates; redesigned **50-minute templates** for one-hour meetings | [S26][S4] |
| Session planner / LUMA | LUMA Workplace: 36 human-centred design methods with AI guidance, session picker, one-click launch into a canvas (2025–2026, Business+) | [S5][S30] |

### Epic D. Templates (concrete names seen)

The template gallery shows 30 per page with "Show more"; Mural claims "hundreds" [S3][S35]. Categories: Mural AI, Remote & hybrid work, Facilitation, Human-centred design, Thought leadership, Integrations & ecosystem, Marketing & campaigns, Sales & revenue, Product, Ideation & innovation, Research & insights, Strategy & planning; audience filters Consulting, R&D, Sales, Marketing; browse by role (incl. Agile coach / Scrum master) [S35][S4][S5].

- **Facilitation / ideation:** Brainstorm grid, Brainwriting, Crazy eights, Tournament bracket, Tier list, Priority bullseye, Timing bullseye, Pain point heatmap, Design principles critique.
- **Icebreakers / connection:** Secret superpower icebreaker, Energy check-in icebreaker, Potato icebreaker, two further icebreakers (May 2025).
- **Strategy:** SMART goals, Red ocean and blue ocean strategy, Dependency mapping, Project kickoff radar, Community ecosystem map, Simple stakeholder map, Phased release plan, Product roadmap, Go-to-market (GTM) strategy, Quarterly business review (QBR).
- **Research:** Research synthesis, User interviews, Stakeholder interviews, Simple feedback, Discovery session, Win-loss analysis.
- **Sales:** Strategic account planning, Sales funnel, Sales account planning using MEDDIC.
- **Marketing:** Content planning, Content strategy, Marketing strategy.
- **Product / tech:** Sitemap, Simple architecture diagram (UML), Simple presentation slide deck, sprint planning, retro and standup templates (Mar 2026), 2027 calendars.

Sources: [S35][S4][S5]. Publishing your own templates and company collections (up to 100 templates) is supported [S2][S4].

### Epic E. Mural AI

| Feature | Detail | Source |
| --- | --- | --- |
| Availability | Team+, Business, Enterprise; off by default, a company admin must enable it; "may be subject to change" | [S6][S36] |
| Cluster by topic | Select stickies → AI menu → "Cluster by topic"; **Preview mode** to move, accept or discard; refine titles or cluster count in AI chat; user-written titles preserved; works best above ~10 notes; vague notes cluster poorly | [S7][S4] |
| Classify by sentiment | Positive / negative / neutral | [S7][S36] |
| Summarise | Key points and next steps from stickies/text; preview, regenerate or discard (Jul 2025) | [S36][S4] |
| Generate ideas | e.g. "10 icebreaker ideas" become stickies | [S36] |
| Suggest heading | Titles for selections and groups; matches language (Jun 2026) | [S4][S5] |
| Rewrite, fix grammar, translate | Also in bulk on mind-map nodes; translations stream in | [S4] |
| AI diagrams / flowcharts / mind maps | Generate and expand | [S4][S6] |
| AI chat | Acts on the canvas ("lock everything except stickies"), asks before deleting, answers in prompt language | [S4] |
| Guided AI (Jul 2026) | Redesigned into structured actions for ideas, diagrams, summaries, rewrites, with chat for refinement | [S5] |
| Attribution and insights | "with AI" attribution persists in Show info; admin insight into AI-generated content and adoption | [S5] |
| One-step AI undo | Undo icons, tables, tags added by AI in one step | [S4] |
| Mural MCP | Public preview Sep 2026 (paid workspace + open tab at first), Free plan in Oct 2026, **headless** (no open tab) Nov 2026; create/edit stickies, shapes, text, connectors, diagrams; search templates incl. LUMA methods; reads of ~100 items per request; daily limit; OAuth for Glean, Cloudflare, Figma, Postman, Gemini and more; admins allowlist clients and see audit logs | [S5][S8] |
| Microsoft Copilot | Mural Copilot agent; create/edit murals from Copilot when both are enabled | [S5][S6] |
| Data | No training on customer content; SOC 2 Type 2, ISO 27001, ISO 42001 | [S6] |

### Epic F. Sharing, rooms and permissions

| Feature | Detail | Source |
| --- | --- | --- |
| Members, guests, visitors | Members = your company; **guests** = registered outside users with ongoing access (Business+); **visitors** = one-time link users, no account needed | [S37][S38] |
| Visitor links | Owner generates a link with Edit or View-only; no email invites for visitors; view-only visitors see live changes but cannot edit, comment, vote or export; on Free, visitors can only view | [S38][S37] |
| Visitor names | Visitors may enter a name; admins switch this per workspace | [S20] |
| Rooms | Open, Private and Confidential (Enterprise); switch type any time (Aug 2025); rooms are shared by invitation, no visitor links | [S37][S4][S38] |
| Workspaces | 1 on Free/Team+/Business, multiple on Enterprise; self-serve consolidation | [S37][S5] |
| Admin | SSO/SAML (Business+), SCIM, audit logs, 2FA, data residency, BYOK, data classification labels, retention, eDiscovery (Enterprise) | [S37][S5] |

### Epic G. Pricing (as of 2026-11-26)

| Plan | Price | Key limits |
| --- | --- | --- |
| Free | $0 | 3 editable murals at a time (others view-only, since Jun 2026), open rooms, visitors view-only, Facilitation Superpowers included, no AI |
| Team+ | $9.99/member/month annual, $12 monthly | Unlimited editable murals, private rooms, visitors can edit, Mural AI, basic integrations |
| Business | $17.99/member/month annual | SSO, unlimited guests, advanced integrations, LUMA frameworks, version history |
| Enterprise | Custom | Multiple workspaces, SCIM, audit logs, residency, BYOK |

Sources: [S37][S39][S5]. AI credit allowances are not published; the MCP has a daily limit with no published number [S5].

### Epic H. Keyboard shortcuts

Official list opens with **?** inside a mural and adapts to the OS; Mac uses Cmd/Option where Windows uses Ctrl/Alt [S14][S40]. The table below is a third-party transcription (Windows notation) and could not be checked against the in-app panel **(unverified)** [S17].

| Group | Shortcut → action |
| --- | --- |
| Basics | Ctrl+Z undo · Ctrl+Shift+Z redo · Ctrl+C/X/V · Ctrl+D duplicate · Ctrl+A select all · Ctrl+Shift+A select all incl. locked · Ctrl+G / Ctrl+Shift+G group / ungroup · Delete · Esc deselect |
| Move | Arrows move selection · Shift+arrows faster · arrows also step frames while presenting |
| Navigate | Arrows pan · Shift+arrows faster · Z zoom in · Alt+Z zoom out · Ctrl+0 fit content · Ctrl+Alt+0 actual size · **X + hover = pop up an element** |
| Add | Ctrl+Alt+N 3×3 sticky · Ctrl+Alt+M 5×3 sticky · Ctrl+Alt+X circle sticky · Ctrl+Alt+H title · Ctrl+Alt+T text box · Ctrl+Alt+R rectangle · Ctrl+Alt+O oval · Ctrl+Alt+L line · Ctrl+Alt+C connector · Ctrl+Alt+U image upload · hold **C** and drag = arrow · double-click = sticky, **Tab** = next sticky |
| Other | Ctrl (hold) overrides auto-alignment · Shift constrains proportions / snaps connector angle · Shift+Enter soft line break · D draw mode · Ctrl+F search in mural · Ctrl+K search murals and rooms · ? shortcut panel |

---

## 3. What users love

- **Ease of use for workshops.** G2: 4.6/5 from about 1,500 reviews, "Ease of Use" the top pro (148 mentions), ease-of-use score 8.8; "Team Collaboration" next (113) [S10]. Zapier gives Mural 5/5 for ease of use, citing straightforward navigation and the how-to material [S26].
- **Facilitation control.** Zapier: Mural's admin controls "come out on top" for presenting: summon, lock, custom toolbars, laser pointer, take control; easier to discover than Miro's equivalents [S26]. Industry comparisons describe Mural as the more workshop-focused, Miro as the more flexible tool [S41].
- **Voting and comments.** G2 scores voting 8.9 and commenting 8.7 [S10].
- **Templates that teach.** Each template shows prep time, collaboration time and group size, with instructions on the canvas [S26]; how-to videos on 117–130 templates [S4].
- **Facilitation on Free.** Timer, private mode, anonymous voting and summon are in the Free plan [S30].
- **Positive Trustpilot reviewers** praise ease of use and templates for workshops (2024) [S11].

## 4. What users hate / limits

| Complaint | Evidence |
| --- | --- |
| Lag and slowness, especially busy boards and returning to a tab | Trustpilot: "Buggy, slow, error prone" (Feb 2026), "has a lot of delay" (Oct 2025), slow navigation and zooming (Sep 2025), PDF previews "load forever" (Nov 2024) [S11]; Capterra reviewer: the board "becomes tricky to handle when lots of things are added" [S12]. Mural's own 2025–2026 notes are full of performance fixes (mouse system rebuilt, memory, zoom) [S4][S5]. Note: no large-scale performance benchmark was found; this is anecdotal. |
| Billing and support | Trustpilot 2.2/5 (28 reviews): double charges, no refunds, renewal page stuck, "support is absolutely horrible" [S11] |
| Learning curve | G2 top con "Learning Curve" (33 mentions); "takes some time to master" [S10][S12] |
| Missing features | G2 top con "Missing Features" (37); limited shapes/diagramming (2023), no Wacom support (2026) [S10][S11] |
| Weak drawing | "drawing tools not optimised for sketching"; G2 drawing 8.3 vs Microsoft Whiteboard 9.0 [S10] |
| UI churn | "things I have taught are now WRONG" after updates; interface changes added clicks to facilitation (2025) [S10][S11] |
| Price and seat model | Paying for two people for a basic plan (2026); new member caps (2024); guests only from Business ($17.99) [S11][S37] |
| Fewer integrations, no built-in video | Zapier rates integrations 4/5 vs Miro 5/5, no in-app video chat [S26] |
| AI gated and admin-off by default | AI only on paid plans and must be enabled by an admin [S6][S36] |
| Free plan limits | 3 editable murals, visitors view-only [S37] |

**Not found:** no Reddit or Hacker News thread specifically about Mural could be retrieved by search; community sentiment above is from review sites only.

---

## 5. Design and interaction notes

We must not copy Mural's look or assets. These notes describe *why* it feels good, so we can beat the quality with our own language.

### What makes it feel calm and premium

1. **Stickies feel physical but quiet.** Rounded corners and a soft drop shadow lift stickies off the canvas; contrast against the board was raised on purpose; the palette was retuned in hue, saturation and brightness to pass WCAG AA while staying "warm" [S19]. 2026 split yellow and orange into separate columns, a sign that colour discrimination between neighbouring hues matters in clustering [S5].
2. **Preset sticky sizes borrowed from paper** (3×3, 5×3, circle) make boards look tidy without effort, because everyone's notes share a grid [S17].
3. **Toolbar hierarchy.** The left bar gives stickies and text their own sections because they are the most common acts; facilitation tools live together in the top bar; reactions sit next to your avatar at the bottom [S16][S19]. The canvas stays clean; the hover menu in presentation mode exposes only Timer, Laser and Celebrate [S4].
4. **Delight as punctuation, not decoration.** Small animations explain features; floating emoji reactions and confetti are short, rare, user-triggered [S16][S19][S20]. Focus animations highlight active inputs (Sep 2025) [S4].
5. **White areas by default** (Dec 2025) to reduce clutter [S4].
6. **Friendly anonymity.** Visitors appear as animal avatars, which lowers the barrier for clients who do not want accounts [S25].
7. **Typography (unverified).** Older public guidelines name Proxima Nova; a 2022 rebrand ("Hana", Hawaiian for "happy work") changed the brand, but the current UI typeface could not be confirmed [S42][S19].

### Where it falls short of "effortless"

- Mode-heavy: voting, private mode, presentation and timer are separate flows with dialogs and confirmations [S28][S31].
- Summon is abrupt enough that Mural's own trainer warns facilitators to announce it [S25].
- Performance on busy boards and UI churn break the calm [S11][S10].

### A typical 60-minute client workshop in Mural (reconstructed from learning material and templates)

```mermaid
flowchart LR
    prep["Prep (day before)<br/>template, outline steps hidden,<br/>facilitator lock on structure,<br/>custom toolbar, visitor link"] --> open
    open["0–5 min · Welcome<br/>visitors join by link (animal avatars),<br/>Summon everyone, icebreaker"] --> frame
    frame["5–10 min · Frame the problem<br/>Presentation mode, laser pointer,<br/>reveal step 1 in outline"] --> diverge
    diverge["10–25 min · Diverge<br/>Private mode on, Timer 10 min (+1/+5),<br/>Tab-Tab stickies"] --> reveal
    reveal["25–30 min · Reveal<br/>End private mode, show authors,<br/>Summon to the wall"] --> cluster
    cluster["30–40 min · Converge<br/>AI 'Cluster by topic' (preview, accept),<br/>Suggest heading"] --> vote
    vote["40–50 min · Prioritise<br/>Voting session: 3 votes, only stickies,<br/>results page"] --> close
    close["50–60 min · Close<br/>Summarise with AI, Celebrate,<br/>push actions to Jira/Linear, CSV of votes"]
```

Sources for the flow: [S24][S25][S27][S28][S31][S33][S7][S4][S5]; the 50-minute templates are explicitly built for this format [S4].

---

## 6. Gap vs UnboundSlate today

Basis: `docs/canvas.md` (Phases 4, 6, 6d) and the Epic 2 table in `docs/parity.md`. ✅ we have it (or better) · ◐ partly · ✗ missing. "Beat" marks where we are already ahead.

### Canvas and content

| Mural feature | UnboundSlate | Status |
| --- | --- | --- |
| Infinite canvas, pan/zoom, Space-drag, fit | Pan, pinch/⌘-scroll, Space, 0 fits, ⇧2 zoom to selection | ✅ |
| Fixed-size canvas option | Not documented | ✗ |
| Minimap | Minimap (M) | ✅ |
| Performance on big boards | ~60 FPS panning at 3 000 nodes / 2 950 connectors; dragging hundreds is slower | ✅ beat (panning) / ◐ (bulk drag) |
| Search inside a board (Ctrl+F) | Not documented for the canvas | ✗ (verify) |
| Sticky presets 3×3 / 5×3 / circle | Stickies in colours and sizes; circle sticky not documented | ◐ |
| Double-click sticky, Tab for next sticky | Double-click = sticky; Tab = mindmap child, ⏎ = sibling | ✅ |
| Rich text in stickies (lists, links, strike) | Bold, size, alignment; Markdown flattened on export | ◐ |
| Copy formatting | Not documented | ✗ |
| Shapes | 17 shapes with process roles | ✅ beat (semantics) |
| Cloud architecture libraries (AWS/Azure/GCP) | Database, cloud, actor, service only | ✗ |
| Connectors, hold-C to draw | Side-dot connectors, curved/straight/elbow, labels, L for lines; no hold-C | ✅ |
| Icons | 194 lucide icons vs Noun Project catalogue | ◐ |
| GIFs, emoji stickers | No GIFs, no free emoji (deliberate) | ✗ |
| Images | Paste/drop/picker with OCR into the index | ✅ beat (OCR) |
| PDF pages, PDF → board import, PowerPoint import | Missing | ✗ |
| SVG paste as vector | Not documented | ✗ |
| Live embeds, link previews | Missing (no web previews) | ✗ |
| Tables, paste from spreadsheets | Tables, TSV paste → table | ✅ |
| Paste options (table / sticky grid / paragraphs) | Text → one sticky per paragraph, TSV → table; no chooser | ◐ |
| Live tables with board view | Databases exist in Knowledge, not as a canvas widget | ◐ |
| Mind maps | Tab/Enter; no collapse, no AI expansion | ◐ |
| Pen / drawing | Pen with width and dash, no pressure, no Pencil | ◐ |
| Areas (absorb, nested, tiled, white default) | Frames carry their contents, used as slides; nesting and tiling not documented | ◐ |
| Groups | ⌘G, no nested groups | ✅ |
| Lock | ⌘L lock | ✅ |
| Rotation | Rotation with 15° snap; not multi-select | ✅ |
| Align/distribute, smart guides | Yes | ✅ |
| Comments | Threads, resolve, panel; no @mentions | ✅ / ◐ (mentions) |
| Content library (personal reusable blocks) | Not documented | ✗ |
| Save board as template / company collections | 14 built-in templates; user templates for boards not documented (notes have templates) | ◐ |
| Version history | Undo 100 steps per open board, agent audit log with undo | ◐ |
| Integration cards (Jira, Linear, GitHub, Salesforce) | Live notes and tasks, GitHub issues as task cards | ✅ beat (live vault objects) / ◐ (external) |
| Export | PNG, SVG, vector PDF per frame, Markdown, JSON Canvas | ✅ beat |
| CSV of stickies / votes | Markdown description; no CSV | ◐ |
| Tablet / Apple Pencil | No iPad app | ✗ |

### Facilitation

| Mural feature | UnboundSlate | Status |
| --- | --- | --- |
| Facilitator role and permissions | Single user | ✗ |
| Summon everyone | Needs real-time collaboration | ✗ |
| Follow / Ask to be followed | Needs real-time | ✗ |
| Take control | Needs real-time | ✗ |
| Timer: presets / custom minutes | 3, 5, 10, 15 presets | ◐ |
| Timer: pause, +1, +5 | Not documented | ✗ |
| Timer: end sound / music | Toast only, Amber in last 30 s; no sound, no music | ✗ |
| Voting: dot voting with ranking | Click to vote, ⌥-click removes, ranking list | ✅ |
| Voting session settings (topic, votes per person, scope, object types, who ends) | None | ✗ |
| Anonymous voting across people, live progress | Not per person | ✗ |
| Results page, history of sessions, CSV | Ranking list only; votes stored on stickies | ◐ |
| Private mode, reveal at once | `hidden: true`, Reveal N | ✅ |
| Reveal with or without authors | Authors exist on stickies; choice not documented | ◐ |
| Outline (custom order, nested steps, facilitator notes) | Frames list in reading order | ◐ |
| Hide & reveal steps | Not built | ✗ |
| Presentation mode full screen + hover menu | Present steps through frames with ← →; full screen and hover tools not documented | ◐ |
| Laser pointer | Missing | ✗ |
| Celebrate / confetti | Missing | ✗ |
| Floating screen reactions | Item reactions (+1, ✓, ?, !); no live floating reactions | ◐ |
| Hide cursors | N/a (no cursors of others) | ✗ |
| Facilitator lock (only facilitators move) | Plain lock only | ◐ |
| Custom toolbar for participants | Missing | ✗ |
| Templates with facilitation guidance (time, group size, videos), icebreakers, 50-min formats | 14 templates, Meeting agenda; no guidance metadata | ◐ |
| Session planner / method library (LUMA) | Missing | ✗ |

### Sharing and AI

| Mural feature | UnboundSlate | Status |
| --- | --- | --- |
| Visitor link without account (edit/view) | Missing | ✗ |
| Real-time co-editing, cursors | Missing (sync merges files, no live co-editing) | ✗ |
| Rooms / workspaces | Vault folders `clients/<client>/`, `boards/` | ◐ (different model) |
| Voice call in board | Missing | ✗ |
| AI cluster by topic with preview | Clusters exist in the topology; no action | ◐ |
| Preview / accept / discard AI changes | `edit_canvas` dry run, audit log, undo | ✅ beat |
| Summarise, generate ideas, suggest heading, rewrite, translate, sentiment | Possible through external agents over MCP; no in-app buttons | ◐ |
| AI diagrams and mind maps | Agents can draw any item type via `edit_canvas` | ◐ (no in-app UI) |
| MCP server | Local stdio + SSE, read and write, schema, undo, Markdown description of layout and flows; works offline, no daily limit | ✅ beat |
| AI attribution | Agent comments default to "Agent", audit log | ✅ |
| Doc ↔ Canvas on the same data | Built | ✅ beat (Mural has nothing comparable) |

---

## 7. What AI-native + local-first makes newly possible (10× ideas)

Each idea names what it reuses from today's build and why Mural cannot easily follow.

1. **The board listens (on-device transcription → draft stickies).** During an in-room workshop, on-device speech-to-text segments the conversation; an agent proposes short stickies into a "Heard" lane at the board edge, each with the spoken quote and timestamp as provenance. The facilitator accepts with one key (or ignores, and they fade). Reuses: audio recording with timestamps (Epic 1), `edit_canvas` dry run, audit log. Mural has no audio capture at all; a cloud tool doing this raises consent and GDPR issues that a local tool avoids.
2. **Facilitator HUD on the laptop, calm board on the big screen.** Two windows: the client-facing display shows only the board, timer and gentle transitions; the Mac shows the outline, private notes, the next step, AI suggestions (clusters, missing themes, quiet participants) and the "Heard" lane. Nothing AI-generated reaches the shared screen until accepted. Mural has a single shared view with a hover menu; its facilitator tips live in the outline everyone can open.
3. **Workshop autopilot from a method script.** A template carries a facilitation script (timeboxes, prompts, private-mode on/off, vote settings, clustering step) stored as JSON next to the board. The app advances frames, starts the timer with music, turns on private mode, and at the end runs clustering and voting in dry run. Every step is one keypress to confirm or skip. Mural's 50-minute templates and LUMA methods are guidance; ours would be executable and agent-editable.
4. **Synthesis that lands in the vault, with provenance.** One action turns the voted clusters into a client note (`clients/<client>/workshop-YYYY-MM-DD.md`) whose paragraphs are block references back to the stickies, plus tasks in Work with links to their source sticky, plus a PDF deck of the frames. Reuses Doc ↔ Canvas, `card_to_doc`, Work, vector PDF export. Mural pushes stickies to Jira but loses the relations; we keep a two-way graph.
5. **Cross-workshop memory while people type.** Local embeddings (EmbeddingGemma + sqlite-vec) show, only on the facilitator HUD, "similar to what Finance said in the March workshop" or "already a task, status open". Clients see continuity; consultants look prepared. Mural cannot read the consultant's private notes; we already index them.
6. **Photo of the paper wall → live board.** A phone photo of a physical post-it wall becomes positioned, colour-matched, editable stickies (OCR plus colour and position detection), grouped by the clusters people formed on the wall. Reuses image OCR (Apple Vision). This makes hybrid and in-person workshops first-class, which Mural treats as an afterthought.
7. **Zero-account guests on the local network.** Clients in the room scan a QR code and join from their phone browser over the Mac's local network: add stickies, vote anonymously, react. Data never leaves the consultant's machine, no seats, no visitor-link exposure on the internet. This addresses Mural's most-hated areas (billing, seats, guests behind Business) and is a strong selling point for German clients worried about cloud data. Needs a small embedded web server and per-session tokens, not the full CRDT sync.
8. **Replay the workshop.** The audit log and save history already record every change; a scrubbable time-lapse ("how the board grew") becomes an end-of-workshop moment and a deliverable. Mural's version history is Business-only and snapshot-based.
9. **Clustering that explains itself and is reversible.** Because the topology already knows colours, frames, tags and authors, clustering can run locally in dry run, show *why* each sticky joined a cluster (shared terms, similar meaning, same author), and offer "split", "merge", "rename" as diffs. Mural's clustering is a black box with accept/discard.
10. **Boards prepared by an agent from the brief.** Before the session, an agent reads the client folder (previous notes, tasks, documents) and drafts a tailored board: agenda frames, seeded prompts, known risks as stickies in private mode, all shown as one dry-run diff. Mural's MCP can create content, but has no access to the consultant's local context and enforces daily limits.

---

## 8. Sources

| Tag | URL | Used for |
| --- | --- | --- |
| S1 | https://mural.co/superpowers | Superpowers overview |
| S2 | https://www.mural.co/features/superpowers | Full list of facilitation superpowers |
| S3 | https://mural.co/features | Content types, integrations for icons/GIFs/images, super lock, outline |
| S4 | https://www.mural.co/blog/product-release-notes-2025 | 2025 release notes (month by month) |
| S5 | https://www.mural.co/blog/product-release-notes | 2026 release notes (Jan–Nov 2026) |
| S6 | https://www.mural.co/ai | Mural AI overview, MCP, plans, data use |
| S7 | https://www.mural.co/blog/ai-sticky-note-clustering | AI clustering workflow |
| S8 | https://www.mural.co/ai/mcp | Mural MCP server |
| S9 | https://www.g2.com/products/mural/reviews | G2 reviews (403 to automated fetch; figures via search snippets) |
| S10 | https://www.g2.com/products/mural/ and https://www.g2.com/compare/microsoft-whiteboard-vs-mural | G2 rating 4.6, pros/cons counts, drawing/voting/commenting scores (search snippets) |
| S11 | https://uk.trustpilot.com/review/mural.co | Trustpilot 2.2/5, dated complaints |
| S12 | https://capterra.com/p/171956/Mural/reviews/ and https://www.softwareadvice.com/whiteboard/mural-profile/reviews/ | Capterra/Software Advice quotes (search snippets; pages 403) |
| S13 | https://www.guideflow.com/tutorial/how-to-set-infinite-canvas-size-in-mural | Canvas size setting (third party) |
| S14 | https://learn.mural.co/lessons/faster-co-creation-with-shortcuts and https://learning.mural.co/lessons/navigating-around-the-mural | Official shortcut lesson, navigation |
| S15 | https://www.mural.co/blog/product-release-notes (Mar 10, 2026 entry) | Mouse settings, Select/Hand tool |
| S16 | https://www.mural.co/blog/may-2023-upgraded-user-interface | UI redesign, toolbar layout, reactions, sticky formatting |
| S17 | https://tutorialtactic.com/blog/mural-shortcuts/ | Full shortcut list (third party, unverified) |
| S18 | https://www.guideflow.com/tutorial/how-to-change-style-of-sticky-notes-in-mural and https://www.guideflow.com/tutorial/how-to-change-sticky-note-size-in-mural | Switch type, resize stickies (third party) |
| S19 | https://mural.co/blog/meet-the-new-mural | Hana design language, colours, rounded corners, shadows, motion |
| S20 | https://www.mural.co/blog/8-new-features-for-facilitation-superheroes | Content library, private mode, confetti, visitor names, timer alert, copy formatting, Quick Talk, facilitator permissions, hide cursors (Nov 2020) |
| S21 | https://www.mural.co/integrations | Integration catalogue |
| S22 | https://www.guideflow.com/tutorial/how-to-enable-tiled-area-only-for-voting-in-mural | Tiled area as voting scope (third party) |
| S23 | https://support.mural.co/en/articles/2113740-facilitator-tools | Facilitator assignment (search snippet; page 401) |
| S24 | https://learning.mural.co/lessons/manage-meeting-time | Timer details |
| S25 | https://learning.mural.co/lessons/guide-collaborators-around-the-mural | Summon, Follow, Take control, animal avatars |
| S26 | https://zapier.com/blog/miro-vs-mural/ | Ease of use, facilitation controls, template metadata, weaknesses |
| S27 | https://www.guideflow.com/tutorial/how-to-change-timer-sound-in-mural and https://www.guideflow.com/tutorial/how-to-remove-sound-in-timer-in-mura | Timer sound options (third party) |
| S28 | https://learning.mural.co/lessons/prioritize-decisions-with-voting-sessions | Voting session settings and results |
| S29 | https://www.guideflow.com/tutorial/how-to-start-a-voting-session-in-mural, https://www.guideflow.com/tutorial/how-to-allow-voting-on-the-entire-canvas-in-mural, https://www.guideflow.com/tutorial/how-to-allow-only-facilitators-to-end-voting-in-mural, https://www.guideflow.com/tutorial/how-to-enable-headings-and-paragraphs-only-for-voting-in-mural | Voting scope and object-type restrictions (third party) |
| S30 | https://quasa.io/stories/miro-vs-mural-three-free-boards-hide-different-workshop-strengths | Free plan facilitation, LUMA on Business (Oct 2026) |
| S31 | https://www.guideflow.com/et-ee/tutorial/how-to-end-private-mode-in-an-infinite-canvas-in-mural and https://helpdesk.it.helsinki.fi/en/instructions/other-instructions/best-practices-remote-facilitation-tool-mural | Private mode end flow, show authors (third party) |
| S32 | https://learn.mural.co/lessons/share-examples-and-resources | Outline as facilitator notes |
| S33 | https://learning.mural.co/lessons/presenting-in-murals | Presentation mode basics |
| S34 | https://www.youtube.com/watch?v=eU4m30n6VAA | Video: "Custom Toolbar - MURAL 'Facilitation Super Powers'" |
| S35 | https://www.mural.co/templates | Template categories and names |
| S36 | https://mural.co/blog/announcing-mural-ai | Mural AI launch, admin-off by default, idea generation |
| S37 | https://www.mural.co/pricing | Plans, prices, guests vs visitors |
| S38 | https://learning.mural.co/lessons/invite-collaborators-to-mural and https://learning.mural.co/lessons/change-permissions-in-murals | Visitor links, viewer limits, rooms without visitor links |
| S39 | https://pricingsaas.com/companies/mural/diffs/2026Q2 | Free plan packaging change 2026 |
| S40 | https://www.mural.co/blog/5-essential-skills-get-started-mural | "?" opens shortcuts, C for connectors |
| S41 | https://resources.rework.com/tools/design-creative/miro-vs-mural | Positioning Mural vs Miro |
| S42 | https://tactivos.gitbooks.io/mural-design-guidelines/content/style/typography.html | Old typography guideline (Proxima Nova; likely outdated) |

### YouTube walkthroughs (titles verified on the watch page; channel, date and length could not be read)

- "[FULL Session] Facilitator 101 - MURAL Essentials": https://www.youtube.com/watch?v=ccgTzmJiZuE
- "Custom Toolbar - MURAL 'Facilitation Super Powers'": https://www.youtube.com/watch?v=eU4m30n6VAA
- "How To Use MURAL For Virtual Facilitations": https://www.youtube.com/watch?v=VU8t2L-YDhk
- "Mural Tutorial for Beginners: Collaborative Online Whiteboarding in 2026" (title from search result only): https://www.youtube.com/watch?v=lU2Rlzh462M
- "Mural Whiteboard - Overview and Basic Tutorial" (title from search result only): https://www.youtube.com/watch?v=8A0jRBUcqd0
- Mural's official channel: https://www.youtube.com/channel/UCUcf9nFefdwgOoKMQ6qiHeA

The videos were not watched; their content is not used for any claim beyond their existence and topic.

### Not verified / open

- Mural's official help centre articles (keyboard shortcuts, private mode, voting, areas, outline) could not be loaded (HTTP 401 / empty shell). Shortcut keys and several setting names come from third-party guides.
- Per-mural object limit, MCP daily limit and AI credit allowances are not published.
- Whether Quick Talk (in-board voice) still exists in 2026.
- Whether the timer offers background music: no evidence found; treated as absent.
- Current Mural UI typeface.
- No Reddit or Hacker News discussions about Mural were found by search.
