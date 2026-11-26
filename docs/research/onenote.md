# Teardown: Microsoft OneNote (state November 2026)

Research for UnboundSlate, written 2026-11-26. It covers OneNote on Windows (the unified "OneNote" app, formerly "OneNote for Microsoft 365"), Mac, iPad/iPhone, Android and the web, and the Copilot features announced up to the Message Center post MC1559641 (November 2026). Where a feature exists only on one platform, it says so: platform gaps are one of OneNote's biggest problems.

Legend for the gap table: ✅ UnboundSlate has it (built and tested per [parity.md](../parity.md)) · ◐ partly · ✗ missing.

## Summary

OneNote is a **digital ring binder with a free-form page**. Its model is notebook → section group → section → page → subpage (two levels of indent), and every page is an endless canvas. You click anywhere and type, and the text becomes a *note container* that you can drag to any spot. Ink, pictures, audio, file printouts and tables sit on the same page in absolute positions. Nothing else on the market matches its mix of three things: the binder metaphor, pen-first capture (ink to text, ink to math, replay, lasso, ruler) and "everything is searchable" (OCR of images and printouts, and audio search in the old desktop app).

Its weaknesses are just as clear. The format is closed and binary (`.one` / FSSHTTP revision store). Sync works only through OneDrive or SharePoint, and conflict pages appear when two devices edit the same page. There is no Markdown import or export, and features differ sharply between platforms: the Mac has no tag summary, no page templates, no ink to text, no local notebooks and no `.onepkg` export. Its structure is shallow, with no backlinks, no graph, no databases and no queries. Microsoft's investment since 2023 has gone mostly into **Copilot**: Copilot Chat in the app, Copilot Notebooks, reasoning over ink, tags and images (April 2026), and a "new Copilot experience" that edits across notes, ink and files (Frontier preview November 2026, worldwide January 2027, Windows and iPad first). It has not gone into the data model.

**What this means for UnboundSlate:** keep what OneNote gets right (free placement, pen as a first-class input, OCR everywhere, audio with timestamps, tags with a summary, the binder hierarchy). Store all of it as open files that agents read and write, and add what OneNote can never offer because of its format: links, queries, a graph, Markdown and local-first sync without conflict pages.

## Feature inventory

### Epic A: Structure and navigation

| Feature | Detail |
| --- | --- |
| Notebooks | Top-level container, stored as a folder of `.one` section files plus a `.onetoc2` table of contents on OneDrive/SharePoint. Color per notebook. Several notebooks open at once in the notebook list. |
| Section groups | Folders of sections, nested without a limit. Shown as a stacked tab or a tree item. |
| Sections | Tabs with a color. Each one is a `.one` file, so it is the unit of sync, export and password protection. |
| Section password protection | AES encryption per section (Windows desktop, Mac, iPad and web can open them). Locked sections are excluded from search until unlocked. There is no recovery if the password is lost. |
| Pages | Ordered list in the page pane. Title area with date and time stamps that you can edit. |
| Subpages | Two indent levels (page → subpage → sub-subpage) with Ctrl+Alt+] / Ctrl+Alt+[ (Windows) or drag. Collapse and expand the subpages under a page. |
| Navigation panes | 2023–2025 redesign: a choice between a vertical-tab layout (notebooks, sections and pages as columns) and a tree. Collapsible navigation, a "Navigation" toggle and full-page view (F11). |
| Page sorting | Sorting pages by date created, date modified or alphabetically arrived on Windows in 2024–2025 (Mike Tholfsen tips 2026). Before that it was manual only. |
| Move / copy | Move or copy pages and sections between notebooks (Ctrl+Alt+M). Merge sections (Windows desktop). |
| Links | "Copy link to page / paragraph / section / notebook" gives `onenote:` and https deep links. `[[Page name]]` creates a wiki link to a page (Windows desktop, and also on Mac). There are **no backlinks** and no graph. |
| Recent notes, search pane | Ctrl+E searches all notebooks (titles, text, OCR, handwriting). Results can be filtered to the current section, notebook or all notebooks, and the "Pages" vs "Tags" filter is new in the 2024+ search pane. |
| Notebook recycle bin | Deleted pages and sections stay for 60 days. |
| Page versions | Older versions of a page with author and time, shown in a list (Windows desktop and web; limited on Mac). Shared notebooks highlight unread changes by author ("Mark as read"). |
| Quick Notes | A default section for unfiled notes. Win+Alt+N opens a small Quick Note window on Windows. |
| Dock to Desktop / Linked notes | Docked OneNote window on Windows desktop that links notes to the web page, Word or PowerPoint document you are working on (Linked Notes). This is legacy and little known, but loved. |

### Epic B: The free-form page

| Feature | Detail |
| --- | --- |
| Note containers | Click anywhere and type to create a container with a drag handle on its top bar. Containers can be resized in width, overlap, merged (Shift-drag onto another one) and split. |
| Absolute positioning | Every object (text, ink, picture, table, printout, audio) has x/y on an endless page that grows right and down. There is no grid and no reflow, so mobile screens scroll sideways. |
| Insert space | A Windows tool: drag a horizontal or vertical line to push everything below or to the right away to make room. |
| Page background | Colors, rule lines (narrow, college, standard, wide), grid lines (several sizes), "Always create pages with rule lines", and a page picture set as background. |
| Page size, print layout | Page setup (A4/Letter, margins) for printing on Windows desktop. On screen the page stays infinite. |
| Tables | Simple tables (Tab adds a row), shading, sort, convert to an Excel spreadsheet (Windows desktop), and merged cells (2025–2026). There are no formulas except an embedded Excel. |
| Math | Typed equations (Alt+=) with Linear and Professional formats, and an inline math calculator: type `2+3=` then space. |
| Text formatting | Fonts, styles (Heading 1–6, Citation, Code), highlight, strikethrough, sub/superscript, bullets (auto from `*` or `-`), numbering (`1.`), outline collapsing (Alt+Shift+1…9 shows levels). |
| Paragraph move | Alt+Shift+↑/↓ moves a paragraph or a list item with its children. |
| Date/time stamps | Alt+Shift+D date, Alt+Shift+T time, Alt+Shift+F both. |
| Pictures | Insert, paste, screen clipping (Win+Shift+S → OneNote; Win+Alt+S in older builds), and crop / rotate / resize inside OneNote (built-in crop arrived in 2025–2026). Alt text is generated automatically. |
| Online video | Paste a YouTube, Vimeo or Microsoft Stream link to get an embedded player on the page. |
| Embedded Office | Excel spreadsheets and Visio diagrams, embedded and editable, plus Loop components (see Epic F). |
| Rich links / cloud attachments | OneDrive files inserted as a cloud attachment (link card) or as a printout. |

### Epic C: Ink and Draw

| Feature | Detail |
| --- | --- |
| Pens | Pen, pencil and highlighter with color, thickness and pressure sensitivity, plus ink effects (galaxy, rainbow, gold, silver…) on Windows. "Favorite pens" bar on the Draw tab. A new Draw tab design and tools on Windows (Insider blog 2024). Rainbow inking and new pen styles in 2025–2026. |
| Eraser | Stroke eraser, point eraser (small, medium, large) and "eraser at the end of the pen" (Surface Pen, Apple Pencil 2 double tap). |
| Lasso select | Draw around ink to select, move, recolor, convert or delete it. Also selects typed objects. |
| Ink to shape | Auto-shape: lines, arrows, circles, rectangles and triangles snap after a stroke ("Ink to Shape" toggle). "Draw and hold to make a shape" arrived in 2025–2026 builds. |
| Ink to text | Lasso the ink, then **Ink to Text** turns handwriting into typed text in place (Windows, web and iPad). The Mac help page states that Ink to Text is **not supported** on OneNote for Mac. |
| Ink to math / Math Assistant | Handwritten equations to typed math, then solve with steps (equations, systems, quadratic, calculus), 2D graphs, and a practice quiz generated into Microsoft Forms (Windows, web and iPad; EDU focus). |
| Ink replay | Replays the strokes in the order they were drawn, with play, rewind and speed controls (Windows and web). Teachers use it a lot. |
| Ruler and protractor | On-screen ruler (Windows Draw tab) to draw straight lines at any angle, rotated with two fingers or the mouse wheel. Protractor on Windows desktop. |
| Ink beautification / straighten | Straightens and tidies up handwriting (Windows, announced 2024, rolled out 2025). |
| Pen modes | "Draw with mouse or touch", "Only ink with pen" (finger scrolls), palm rejection on iPad and Surface. |
| Insert space with ink | Ink-aware insert space. Handwriting can also wrap into a note container on Windows ink lines. |
| Laser pointer | Temporary ink that fades (2025–2026), for presenting while sharing the screen. |
| Ink search | Handwriting is recognized in the background and found by Ctrl+E (Windows, web and iPad). |
| Copilot on ink | Since April 2026 (Windows 2601+, Mac/iOS 16.106+) Copilot reasons over inked notes, tags, images and tables. The "new Copilot experience" (MC1559641) edits and reorganizes across ink and annotations. |
| Apple Pencil | iPad: pressure, tilt, double tap to switch to the eraser, Scribble (handwriting in text fields) and low latency through PencilKit-like rendering. Mac: ink with trackpad, mouse or graphics tablet, with Sidecar as a workaround. There is no Pencil on the Mac itself. |
| Ink tutorial | An interactive "Ink tutorial" on Windows that teaches gestures (2025). |

### Epic D: Capture: audio, video, OCR, printouts

| Feature | Detail |
| --- | --- |
| Audio recording | Insert → Record Audio (Ctrl+Alt+A on Windows desktop). The recording is embedded on the page. While recording, typed or inked notes get a **time link**: hover a paragraph to play the audio from the moment it was written ("Playback" highlights the note as the recording plays). |
| Video recording | Windows desktop (OneNote 2016/2021/M365) records video from the webcam with the same time sync. Not available on Mac or web. |
| Audio search | Windows desktop: "Enable searching audio and video recordings for words" (phonetic index). Slow, English-centric and legacy. |
| Dictate | Speech to text in Microsoft 365 (Home → Dictate) on Windows, Mac, web and iPad, with punctuation commands and many languages. |
| Transcribe | Transcribing a recording or an uploaded audio file with speakers and timestamps is native in Word for the web. OneNote gets it through Copilot Notebooks' **multimodal recording** (MC1405506, GA from the end of October 2026 on Windows): record a meeting or a lecture in Copilot Notebooks and get a transcript plus a summary. |
| Copy Text from Picture | Right-click a picture → Copy Text from Picture (OCR, Windows, web and Mac). "Make text in image searchable" sets the OCR language per picture (Windows desktop). |
| Searchable images | All pictures and printouts are OCR-indexed in the background. Ctrl+E finds words inside screenshots and photos of whiteboards. |
| File printouts | Insert → File Printout renders each page of a PDF, Word or PowerPoint file as an image on the OneNote page (with an icon for the original attachment). You can ink over them, and they are OCR-searchable. On Windows desktop it uses the "Send to OneNote" printer driver. On Mac, PDF printouts work. |
| Send to OneNote | A virtual printer (Windows), "Send to OneNote" in Outlook (email with header, attachments and meeting details), the browser Web Clipper (full page, region, article, bookmark), the iOS/Android share sheet, and email to me@onenote.com. |
| Office Lens / document scan | Mobile camera capture with edge detection (formerly Office Lens, now in OneNote mobile and Microsoft 365 app), with OCR. |
| Attachments | Any file embedded as an icon, opened in its native app. Edits are saved back on Windows desktop. |

### Epic E: Tags, tasks, templates

| Feature | Detail |
| --- | --- |
| Note tags | About 29 built-in tags (To Do Ctrl+1, Important Ctrl+2, Question Ctrl+3, Remember for later, Definition, Highlight, Contact, Address, Phone, Idea, Password, Critical, Project A/B, Movie to see, Book to read, Discuss with…, Schedule meeting, Call back, To Do priority 1/2, Client request…). Ctrl+0 removes all tags. |
| Custom tags | "Customize Tags": name, symbol, font color, highlight, order (Windows desktop, and a simpler version on Mac, web and new OneNote). |
| Tag summary ("Find Tags") | Windows desktop only: a pane that lists every tagged paragraph in the section, section group, notebook or all notebooks, grouped by tag name, section, title, date or note text. "Show only unchecked items". **Create Summary Page** writes them all onto a new page. This is the single most loved power feature, and it is missing on Mac, web and iPad. |
| To Do checkbox | Circular checkboxes in the 2025–2026 redesign. They work across devices. |
| Outlook tasks | Windows desktop: flag a line as an Outlook task (Today, Tomorrow, This Week, Next Week, custom). It syncs with Outlook / To Do, and the flag in OneNote updates. |
| Meeting details | Insert the subject, date, location, attendees and agenda of an Outlook meeting onto the page. Stronger Outlook integration came in 2025–2026. |
| Page templates | Windows desktop and the new Windows app: Insert → Page Templates with Academic, Blank (sizes and colors), Business (meeting notes simple/detailed, project overview, to do), Decorative and Planners. Custom templates: "Save current page as template", plus "set as default template for new pages in this section". New templates and layouts in 2025–2026. Mac has **no templates** (third-party add-ins fill the gap). |
| Section default template | A template applies to every new page of a section (Windows). |

### Epic F: Collaboration, Loop, sticky notes, sync

| Feature | Detail |
| --- | --- |
| Sharing | Share a notebook with people (edit or view) or through a link, using OneDrive/SharePoint permissions. Per-page sharing: send a copy of the page by email. |
| Co-authoring | Several people on the same page. Authors are shown by initials next to their edits, and unread changes are highlighted. It is **not real-time** keystroke by keystroke: changes arrive every few seconds through section sync. |
| Sync | FSSHTTP incremental sync of section files with OneDrive/SharePoint, with a sync status per notebook ("View sync status", Shift+F9 to sync now). Offline: the whole notebook is cached on desktop, and changes merge when the device is back online. |
| Conflict pages | When the merge fails, OneNote keeps both versions and shows a yellow bar: "We found a conflict with this page. Click to see other versions." It creates a hidden conflict page per author that you merge **by hand**. |
| Local notebooks | Only OneNote for Windows desktop can keep a notebook on the local disk or a network share. Mac, iPad, web and Android need OneDrive. |
| Loop components | Insert a live Loop component (table, task list, checklist, voting table, Q&A, paragraph) that stays in sync across Teams, Outlook, Whiteboard and OneNote. Loop components show on Windows and web (Mac and iPad came later and less completely). Stored as `.loop` files on OneDrive. |
| Sticky Notes | Sticky Notes was rebuilt into OneNote on Windows (2024): Win+Alt+S opens it beside any window, and it captures a screenshot plus the source link (the website or document it came from) automatically. Search the source later to bring the notes back. Sticky Notes also show in the OneNote feed, in Outlook and on the web. |
| OneNote Feed | A pane on Windows, Mac, web and Outlook web that mixes Sticky Notes, recent OneNote pages and Samsung Notes. |
| Teams | A OneNote tab in Teams channels and meetings ("Meeting notes" pages come from Loop now). |
| Class / Staff Notebooks | EDU: Content Library (read-only), Collaboration Space, private student sections, distribute pages, review student work, LMS integration. |

### Epic G: Accessibility and learning tools

| Feature | Detail |
| --- | --- |
| Immersive Reader | Read aloud with highlighting, line focus, syllables, parts of speech, picture dictionary and translation. Highly rated in education. |
| Accessibility checker | Alt text, headings and table headers. |
| Translate | Selection or the whole page (Microsoft Translator). |
| Proofing languages | Per page or per selection. Multi-language proofing that detects mixed-language notes came in 2025–2026. |
| Dark mode | Page dark mode separate from the app (Windows, Mac and iPad). Ink colors invert. |

### Epic H: AI (Copilot)

| Feature | Detail | Licence |
| --- | --- | --- |
| Copilot Chat in OneNote | A side pane: summarize a page or a section, draft, rewrite, make to-do lists from notes, "what were the decisions?". It uses page context and enterprise data protection. | Free Copilot Chat for Entra accounts, more with an M365 Copilot licence |
| Copilot on page content | Since April 2026 it understands tags, images, tables and **ink**, with conversational follow-ups (Windows 2601+, Mac/iOS 16.106+). | M365 Copilot Premium or Basic |
| Copilot rewrite / "Organize" | Rewrites a container, turns rough notes into structure, and summarizes as bullets or a table. | M365 Copilot |
| Copilot Notebooks | A separate kind of notebook (in OneNote and the M365 Copilot app) that collects references (files, pages, Loop pages, meetings) and answers grounded in them. Audio overviews (podcast-style summary), Copilot Pages, and multimodal recording on Windows (October 2026). | M365 Copilot, Frontier for new waves |
| New Copilot experience (MC1559641) | Editing and reasoning across notes, ink, annotations and embedded files. It finds and synthesizes, **reorganizes content**, and creates related documents. Frontier Public from November 2026, worldwide from January 2027, Windows and iPad first, Mac/iPhone/Android/web later. | M365 Copilot |
| Consumer Copilot | Microsoft 365 Personal/Family include Copilot with monthly AI credits (since January 2025, with a price increase). M365 Premium (October 2025) gives higher limits. | Consumer subscription |

### The last 12 months (December 2025 → November 2026)

| When | What changed | Platforms |
| --- | --- | --- |
| October 2025 | OneNote for Windows 10 reaches end of support; everyone moves to the unified OneNote app | Windows |
| Late 2025 – Q1 2026 | Built-in image crop with shortcuts, circular to-do checkboxes, a refreshed app icon, an automatic touch keyboard, page-level proofing languages | Mostly Windows, partly web/Mac |
| Q1 2026 | Copilot Chat in the OneNote pane for every Entra account; "Premium" capabilities with an M365 Copilot licence | Windows, Mac, iPad, web |
| Q1 2026 | Modern sensitivity labels on notebooks and sections (classify, restrict, encrypt) | Desktop, web, iOS, Android, Mac |
| Q1 2026 | Pen and ink: new pen styles, rainbow inking, laser pointer, auto shapes, ink replay improvements | Windows, iPad |
| Q1 2026 | Tags and To Do behavior, merged table cells, new page templates and layouts, Outlook meeting integration, search and linking improvements | Windows first |
| 2026-04-29 | Copilot reasons over tags, images, tables and ink, with follow-up questions | Windows 2601+, Mac/iOS 16.106+ |
| April – June 2026 | Copilot Notebooks waves for Frontier users (references, audio overviews, Copilot Pages) | M365 Copilot app, OneNote |
| End of October 2026 | Multimodal recording in Copilot Notebooks (record, transcribe, summarize) | Windows |
| November 2026 | "New Copilot experience" in Frontier Public: edit and reason across notes, ink, annotations and files; reorganize content | Windows, iPad (Mac, iPhone, Android, web later) |
| January 2027 (planned) | Worldwide general availability of the new Copilot experience | Windows, iPad |

The pattern is clear: almost every new capability lands on Windows (and the iPad) first, AI features need a Copilot licence, and the Mac keeps waiting. Nothing in these 12 months touched the file format, export or local storage.

### Epic I: Platforms, formats, export

| Platform | State 2026 |
| --- | --- |
| Windows | One unified "OneNote" app. OneNote for Windows 10 (UWP) reached end of support in October 2025, and users were moved over. Full features: tag summary, templates, local notebooks, video, audio search, `.onepkg`. The simplified ribbon is optional. |
| Mac | Native app (Mac App Store, M365). Missing: tag summary, templates, ink to text, ink math assistant, video recording, local notebooks, notebook export, printing a section as one PDF in older builds, Outlook tasks, linked notes. Copilot Chat is present. |
| iPad | Strong pen app (Apple Pencil, ink to text, ink math, lasso, ruler). The new Copilot experience comes here first, together with Windows. |
| Web | Edits everything but cannot record audio or video. Partial tags, no templates. |
| Android / iPhone | Capture: Sticky Notes, scan, audio, quick notes. |
| Export | Windows desktop: page/section/notebook as `.one`, `.onepkg`, PDF, Word (`.docx`/`.doc`), MHT. Mac: page or section as PDF. Web: none (download the notebook as a zip of `.one` files from OneDrive). **No Markdown, no HTML** except MHT, no JSON. |
| API | Microsoft Graph OneNote API (pages as HTML, with create, append, PATCH by target id and OCR'd image text). App-only authentication was removed (March 2025), so automation must run as a signed-in user, and throttling is strict. |
| Pricing | Free with a Microsoft account (5 GB OneDrive). Part of M365 Personal/Family/Business. Copilot features need an M365 Copilot licence (business, about $30/user/month) or a consumer plan with AI credits. |

### Keyboard shortcuts (Windows; Mac uses ⌘ for Ctrl in most cases)

| Action | Windows | Mac |
| --- | --- | --- |
| New page / subpage | Ctrl+N / Ctrl+Alt+Shift+N | ⌘N / ⌘⇧⌥N |
| Indent / outdent page | Ctrl+Alt+] / Ctrl+Alt+[ | ⌘] / ⌘[ (page list) |
| Search all notebooks / this page | Ctrl+E / Ctrl+F | ⌘⌥F / ⌘F |
| To Do / Important / Question tag | Ctrl+1 / Ctrl+2 / Ctrl+3 | ⌘1 / ⌘2 / ⌘3 |
| Remove all tags | Ctrl+0 | ⌘0 |
| Headings 1–6 | Ctrl+Alt+1…6 | ⌘⌥1…6 |
| Bullets / numbering | Ctrl+. / Ctrl+/ | ⌘. / ⌘/ |
| Move paragraph up/down | Alt+Shift+↑/↓ | ⌘⌥↑/↓ |
| Show outline level n | Alt+Shift+1…9 | — |
| Insert date / time / both | Alt+Shift+D / T / F | ⌘D / ⌘⇧T (varies) |
| Equation | Alt+= | ^= |
| Highlight | Ctrl+Alt+H | ⌘⌃H |
| Link | Ctrl+K | ⌘K |
| Record audio | Ctrl+Alt+A | — |
| Next / previous section | Ctrl+Tab / Ctrl+Shift+Tab | ⌘⌥→ (varies) |
| Next / previous page | Ctrl+PgDn / Ctrl+PgUp | ⌘⇧↓ / ⌘⇧↑ |
| Move or copy page | Ctrl+Alt+M | — |
| Full-page view | F11 | ⌘⌃F |
| Sync now | Shift+F9 | — |
| Quick note | Win+Alt+N | — |
| Sticky note with screenshot | Win+Alt+S (new Sticky Notes) | — |
| Dock to desktop | Ctrl+Alt+D | — |
| New window | Ctrl+M | ⌘⌃M |

Note: Microsoft's shortcut pages differ between OneNote for Windows and OneNote for Mac. The Mac entries above follow the support page "Keyboard shortcuts in OneNote" and may differ by build.

## What users love

1. **"Click anywhere and write."** The free page feels like paper. Students, engineers and lawyers mix screenshots, handwriting and typed text without fighting a layout engine (G2 and Capterra summaries, 4.5/5 on about 1,860 G2 reviews and 4.6/5 on about 1,970 Capterra reviews).
2. **The binder metaphor.** Notebooks, sections and pages map to how people already think about school subjects, clients or projects. It is easy to learn.
3. **Pen experience on Surface and iPad.** Ink to text, ink to math with the Math Assistant, replay, the ruler and lasso set the bar for the education market (Mike Tholfsen's videos, EDU reviews).
4. **Everything is searchable.** Words in screenshots, photographed whiteboards, PDF printouts and handwriting turn up in Ctrl+E.
5. **Audio notes with time links.** Lecture or interview notes where every line plays the audio from the moment it was written.
6. **Tag summary page.** Collecting every "To Do" and "Question" from a whole notebook onto one page (Windows desktop).
7. **Free and everywhere.** Included in Microsoft 365, on every platform, with Outlook and Teams integration ("Send to OneNote", meeting details).
8. **Immersive Reader and accessibility** in schools.
9. **Sticky Notes with source capture** on Windows: the note remembers the page or document it came from.

## What users hate / limits

1. **Sync conflicts and stalls.** "Conflict pages", yellow bars, sections that stop syncing, and changes that appear on a laptop only after a long delay (Microsoft Q&A threads from 2025, and Microsoft's own support page "Fix issues when you can't sync OneNote"). Merging is manual.
2. **Mac is a second-class citizen.** No tag summary, no templates, no ink to text, no local notebooks, no notebook export. A May 2025 Microsoft Q&A thread from a Mac user whose notes stopped syncing after an update ends with a recommendation to move to an open-source Markdown app.
3. **Lock-in.** A closed binary format, export only to `.onepkg`, PDF or Word, nothing that keeps structure for another tool. Migrations to Obsidian or Notion depend on third-party converters (for example `onenote-md-exporter`, which needs desktop OneNote and Word) and lose ink, layout and audio sync.
4. **No Markdown.** No Markdown shortcuts beyond `*` bullets and `1.`, no Markdown paste or export, and code blocks without highlighting.
5. **Free-form placement is chaotic.** Containers drift, overlap, and pages scroll sideways on phones. Text does not reflow and nothing keeps alignment.
6. **No links worth the name.** No backlinks, no graph, no transclusion, no queries and no databases. Page links break when you move notebooks.
7. **Large notebooks are slow.** Typing lag, slow scrolling and long startup on big notebooks (G2 reviewer "slow loading, typing lag"). Sync performance depends on notebook size.
8. **Two OneNotes and churn.** Years of confusion between OneNote 2016, OneNote for Windows 10 and OneNote for M365, the forced migration by October 2025, and features dropped on the way (Windows 10 app ink effects, the old Outlook tasks UI).
9. **Weak tables and formatting.** No formulas, limited styles, no custom fonts in the headings style set, poor printing.
10. **Copilot paywall and gaps.** The useful AI (reasoning over the notebook, reorganizing, transcription) needs an M365 Copilot licence, ships on Windows and iPad first, and only works on cloud notebooks.
11. **Graph API restrictions.** Removing app-only auth (2025) broke backup and automation scripts. Throttling limits bulk export.
12. **Search is unpredictable.** OCR indexing happens later in the background, and search quality differs by platform.

## Design and interaction notes (what makes editing feel good)

- **Zero-friction start.** A new page puts the caret in the title. Clicking anywhere opens a container, so there is no "choose a block type" step before you start typing.
- **The container handle.** A thin bar appears on hover, and dragging it moves the whole container. Shift-drag merges two containers. Grabbing text with the mouse moves text, so the two gestures never collide.
- **Ink and type coexist.** The same page takes a typed sentence and a circle drawn around it. The lasso can select ink and typed objects alike.
- **Pen vs finger.** With "only ink with pen" the finger scrolls and the pen draws, so there is no need to switch modes on the iPad.
- **Time links during recording.** You don't need to do anything: every line written during the recording becomes a seek point. Playback highlights the current line.
- **Tags by keyboard.** Ctrl+1…9 tags the current paragraph without leaving the keyboard, and the To Do checkbox is a tag, not a separate block type.
- **Instant math.** `=` then space computes inline, and Alt+= goes into equation mode.
- **Infinite page with "insert space".** Making room is a single drag rather than cut and paste.
- **Navigation stays visible.** Vertical tabs give a permanent spatial map (notebook → section → page) that people remember by color.
- **Paper backgrounds.** Rule lines and grids make handwriting look tidy, and many users choose them for the feel alone.
- **What breaks the feel:** latency in big notebooks, conflict bars, containers that land just off where you clicked, and the difference between platforms. Muscle memory from Windows fails on the Mac.

## Gap vs UnboundSlate

Status from [parity.md](../parity.md), [knowledge.md](../knowledge.md), [databases.md](../databases.md) and [canvas.md](../canvas.md) as of 2026-11-26.

| OneNote feature | UnboundSlate | Notes |
| --- | --- | --- |
| Notebook → section group → section → page → subpage | ✅ | Notebooks view on folders, drag pages between sections, links rewritten on move (E1.3) |
| Page and section colors, vertical tabs | ◐ | Notebooks view is a tree, with no color tabs |
| Free text containers anywhere on the page | ◐ | Only through the page's Canvas tab, not in the text view (E1.3) |
| Insert space, page backgrounds (rule lines, grid) | ✗ | |
| Pen, highlighter on PDFs | ✅ | PDF viewer: highlight, pen, notes in a separate layer (E1.3) |
| Pen on canvas | ✅ | Canvas Pen (P) with color, width, dash |
| Pressure, tilt, Apple Pencil, < 10 ms latency, iPad | ✗ | Pointer events with mouse/trackpad only, no iPad app (E1.3) |
| Lasso select of ink | ✗ | Box select on canvas only |
| Ink to shape | ✗ | Canvas has 17 shapes but no stroke recognition |
| Ink to text (handwriting OCR) | ◐ | Apple Vision OCR of strokes into the highlights section on macOS, not in-place conversion (E1.3) |
| Ink to math, Math Assistant | ✗ | KaTeX typed math only |
| Ink replay | ✗ | |
| Ruler / protractor | ✗ | Shift snaps lines to 45° on canvas |
| Audio recording with time links | ✅ | `/record`, `[00:03:12]` stamps that seek (E1.3) |
| Transcription of recordings | ✗ | "No transcription" (E1.3) |
| Video recording | ✗ | |
| OCR of images (searchable) | ✅ | Text in images is recognized and indexed |
| Annotate images and screenshots | ◐ | Viewer annotates PDFs only (E1.3) |
| Copy text from picture | ◐ | OCR text exists in the index, no "copy text" action documented |
| File printouts (PDF pages on the page) | ◐ | `![[file.pdf]]` embeds and annotates, but PDF pages are not placed as images on a free page or a canvas (E2.4) |
| Drag & drop PDFs and images into a note | ✗ | E1.3, while the canvas takes images by paste, drop or picker |
| Scanned PDFs without a text layer | ✗ | "scanned PDFs without text layer not read" |
| Web clipper / Send to OneNote / share sheet | ✗ | Only the ⌥Space quick capture for tasks |
| Sticky notes with source capture | ◐ | Canvas stickies, but no system-wide sticky with a screenshot and source URL |
| Tags + tag summary page | ◐ | Tags on notes and stickies, databases over tags. No per-paragraph tags with a "create summary page" |
| To Do checkboxes → tasks | ✅ | Checkboxes become tasks, My Day (E3.2, E4.3) |
| Page templates, default template per section | ✅ | `type: template`, nine placeholders, `/template`; default per folder via `folder` |
| Outlook tasks / meeting details | ◐ | Google Calendar meeting notes from events, no Outlook |
| Search everything (text, OCR, handwriting) | ✅ | FTS5 plus semantic search (not measured at 50k) |
| Page versions with author | ✗ | Undo and trash only (E1.4) |
| Recycle bin | ✅ | `.unboundslate/trash` |
| Section password / encryption | ◐ | E2E-encrypted sync, no per-section lock in the app |
| Sharing, co-authoring, author marks | ✗ | No team spaces, no real-time editing (E1.4, E2.x) |
| Sync across devices | ◐ | Version vectors with three-way merges, both versions kept on conflict, E2E, WebDAV/S3/Git. No hosted server and no mobile |
| Local notebooks on every platform | ✅ | Local-first by design |
| Loop components (live blocks everywhere) | ◐ | `![[Note#^block]]` live transclusion and embedded databases, but no cross-app components |
| Immersive Reader, translate, dictate | ✗ | |
| Copilot chat over notes and ink | ◐ | External agents via MCP read and write everything (with dry run, audit, undo). No built-in chat and no ink understanding |
| Copilot "reorganize notes" | ◐ | Agents can do it via MCP with undo, but there is no one-click UX |
| Export | ✅ | It *is* Markdown, JSON Canvas and JSON annotations, plus canvas PNG/SVG/PDF |
| Import from OneNote | ✅ | OneNote HTML export importer (pages with notebook and section) |
| Mobile capture apps | ✗ | macOS only |

## AI-native + local-first 10× ideas

1. **Ink is data, not pixels.** Store every stroke as vectors with timestamps in an open sidecar (`page.ink.json`: points, pressure, time, tool). Recognize it on the device (Apple Vision handwriting plus a small local model for shapes and math) into a *parallel text layer* that agents read as Markdown (`ink: "Call Acme re: SSO by Fri"` with a bounding box). Then "ink to text", "ink to shape", "ink to math", search and replay all fall out of one data model, and an agent can **write back in ink** (annotating a sketch, circling a risk) through `edit_canvas`. OneNote's Copilot only reads ink inside Microsoft's cloud.
2. **Local transcription with time links both ways.** Run Whisper-class models on the Apple Neural Engine (or the user's own Whisper server) right after `/record` stops. The transcript lands as a collapsible section with `[mm:ss]` anchors, and the user's own typed lines stay linked to the second they were written. An agent then produces "decisions, open questions, tasks" with a citation to the audio second for each, and creates tasks with a dry run first. OneNote needs Copilot Notebooks in the cloud for this, and only on Windows.
3. **Tag summary as a live query.** Per-paragraph tags (`#todo`, `#question`, `#decision`, or a keyboard ⌘1…9 like OneNote) are indexed as blocks, and the "summary page" is a live database view (`![[Tags#Questions this week]]`) that never goes stale. Agents get `list_tagged_blocks` and can answer questions in place, with undo.
4. **"Printout" pages that agents can read.** Drop a PDF, a slide deck or a photo of a whiteboard onto a page or canvas. It becomes page images on the free canvas, with OCR text, highlights and ink in separate layers, and gets "Extracted Highlights & Annotations" for free. An agent reads the *combined* result (printed text + handwriting + highlights) as one Markdown document with page anchors.
5. **Conflict-free free-form pages.** Containers are positioned elements in the same mergeable model as the canvas (per element), so two devices moving different containers never create a "conflict page". When they edit the same text, the three-way line merge from `sync.md` runs, with the conflict shown inline and an agent offering a resolution as a dry run.
6. **Sticky + screenshot + source, system-wide.** A global hotkey takes a region screenshot, an OCR pass and the frontmost app's URL or file path, and files it as a sticky in the current client's inbox canvas. An agent sorts the inbox into sections overnight (dry run → morning review → apply/undo).
7. **Reorganize notebook with a visible plan.** "Tidy this section": the agent proposes moves, merges, splits, titles and tags as a diff list (like a Git rebase plan). The user ticks items and applies them as one undoable batch, and links are rewritten by `move_note`. That is Microsoft's "new Copilot experience" promise, but local, inspectable and reversible.
8. **Replay for everything.** Since the audit log already records every change, "replay this page" can animate how a page grew (ink strokes, typed text, agent edits in a different color), which is useful for teaching and for reviewing what an agent did.
9. **Math that computes.** Handwritten or typed `$…$` evaluates (local CAS, for example a WASM build of a symbolic engine), plots inline, and lets an agent check a derivation step by step.
10. **Paper feel without lock-in.** Rule lines and grid backgrounds, a "paper" mode on the canvas tab, and Apple Pencil on an iPad companion that syncs the same open files. That beats OneNote on the platform it neglects most.

## Sources

Official Microsoft:
- Copilot in OneNote now understands more of your notes (2026-04-29): https://techcommunity.microsoft.com/blog/microsoft365copilotblog/copilot-in-onenote-now-understands-more-of-your-notes/4515922
- Message Center MC1559641, New Copilot experience in OneNote: https://mc.merill.net/message/MC1559641
- Message Center MC1405506, Multimodal recording in Copilot Notebooks on Windows: https://mc.merill.net/message/MC1405506
- What are Microsoft 365 Copilot Notebooks in OneNote?: https://support.microsoft.com/Microsoft-365-Copilot/what-are-microsoft-365-copilot-notebooks-in-onenote
- Introducing Copilot Notebooks: https://techcommunity.microsoft.com/blog/-/introducing-copilot-notebooks-a-whole-new-way-to-work-with-ai-in/4428626
- What's New in Microsoft 365 Copilot, April 2026: https://techcommunity.microsoft.com/blog/microsoft365copilotblog/whats-new-in-microsoft-365-copilot--april-2026/4510935
- What is happening to OneNote for Windows 10: https://support.microsoft.com/en-US/OneNote/what-is-happening-to-onenote-for-windows-10
- New Draw tab and ink tools in OneNote on Windows: https://techcommunity.microsoft.com/blog/microsoft365insiderblog/new-draw-tab-and-ink-tools-in-onenote-on-windows/4215558
- Microsoft OneNote: a year in review: https://techcommunity.microsoft.com/t5/microsoft-365-insider-blog/microsoft-onenote-a-year-in-review-ai-innovation-and-enhanced/ba-p/4363833
- Draw and annotate with ink in OneNote for Mac (states that Ink to Text is unsupported): https://support.microsoft.com/en-us/onenote/onenote-for-mac-help-and-learning/draw-and-annotate-with-ink-in-onenote-for-mac
- What's new in OneNote LTSC 2024: https://support.microsoft.com/office/aaf9f977-037b-4665-9047-bf1b39d6ba4a
- Fix issues when you can't sync OneNote: https://support.microsoft.com/help/299495ef-66d1-448f-90c1-b785a6968d45
- OneNote sync errors and exporting notes (Microsoft Q&A): https://learn.microsoft.com/en-us/answers/questions/5123806/onenote-sync-errors-and-exporting-notes-from-oneno
- OneNote not syncing notes across devices (Microsoft Q&A, 2025): https://learn.microsoft.com/en-us/answers/questions/5665410/onenote-not-syncing-notes-across-devices
- OneNote export to .onepkg problem (Microsoft Q&A): https://learn.microsoft.com/en-us/answers/questions/4884565/onenote-export-to-onepkg-problem

Press and secondary:
- Windows Central, unified OneNote with a redesigned look for Windows 11: https://www.windowscentral.com/software-apps/microsoft-shows-off-unified-onenote-with-redesigned-look-for-windows-11
- Windows Central, OneNote gets new features including Copilot: https://www.windowscentral.com/software-apps/onenote-gets-new-features-including-copilot-for-ai-note-taking
- Pureinfotech, OneNote for Windows 11 design overhaul: https://pureinfotech.com/onenote-app-windows-11-design-overhaul/
- MSPoweruser, Ink tutorial on Windows and Copilot on Mac: https://mspoweruser.com/onenote-brings-ink-tutorial-for-windows-and-copilot-coming-to-mac
- Geeky Gadgets, OneNote update Q1 2026: https://www.geeky-gadgets.com/latest-onenote-update-2026/
- HubSite 365, 7 new features in OneNote for 2026: https://www.hubsite365.com/en-ww/crm-pages/7-new-features-in-microsoft-onenote-for-2026.htm
- Computerworld, 5 power-user tips for OneNote: https://www.computerworld.com/article/1701721/5-power-user-tips-for-microsoft-onenote.html

Reviews and community:
- G2, Microsoft OneNote reviews: https://www.g2.com/products/microsoft-onenote
- Capterra, Microsoft OneNote reviews: https://www.capterra.com/p/227211/Microsoft-OneNote/reviews/
- Reddit r/OneNote (sync, Mac and migration threads): https://www.reddit.com/r/OneNote/ (could not be fetched by the research agent; cited as a community source, not quoted)
- Open-source exporter used in migrations, onenote-md-exporter: https://github.com/alxnbl/onenote-md-exporter

YouTube power-user walkthroughs:
- Mike Tholfsen, "25 Microsoft OneNote Tips & Tricks (2026)": https://www.youtube.com/watch?v=rvkNNSXXkbg
- Mike Tholfsen, "7 new features in Microsoft OneNote for 2026": https://www.youtube.com/watch?v=VLq9nkPLKkM
- Mike Tholfsen, "Top 20 Microsoft OneNote Tips and Tricks": https://www.youtube.com/watch?v=I725xySvwug
- Mike Tholfsen, "Top 5 OneNote Hidden Features You Probably Missed": https://www.youtube.com/watch?v=hei2GqvITDw
- Mike Tholfsen, OneNote quick tip videos (playlist): https://www.youtube.com/playlist?list=PLdHjJccRYryNHt53xdAYJKQG5L7q6BiNy
- "OneNote Advanced Tutorial" (replay, lasso, time stamps, subpages): https://www.youtube.com/watch?v=6zYeUmlFqMQ
- "How to use Ink to Math in OneNote": https://www.youtube.com/watch?v=R5cbD0c_qkU
- "Lasso Select in OneNote": https://www.youtube.com/watch?v=rs-Ca1J-VO8
- "Write Math PROPERLY on OneNote with Ink": https://www.youtube.com/watch?v=UcQvN4afZMs
- "OneNote Math Tools": https://www.youtube.com/watch?v=GlMfAYohaK0

Method: the web research ran on 2026-11-26. Microsoft pages and Message Center posts were read directly. Shortcut lists and the per-platform feature matrix also draw on the author's prior knowledge of the Microsoft support pages; where builds differ, the table says "varies". Reddit could not be fetched and is not quoted.
