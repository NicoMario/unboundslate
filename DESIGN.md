# Design system

The contributor reference for every pixel in UnboundSlate: direction, tokens, type, components, layout, the board stage, motion, writing, the DON'Ts and a review checklist. The source of truth is the code — `src/styles.css` (tokens), `src/components/ui.tsx` (primitives), `src/board/stage.ts` and `src/board/Dock.tsx` (board stage). When this file and the code disagree, fix one of them in the same pull request.

History of how the system came about: [docs/ui-shell.md](docs/ui-shell.md) (design v3, light mode, shell) and [docs/canvas-stage.md](docs/canvas-stage.md) (stage v4). The brand mark: [brand/README.md](brand/README.md).

## Direction

Calm, precise, quiet until needed. The app should feel like a well-made instrument, not a dashboard.

- **Hairlines, not boxes.** Regions and rows are separated by 1 px lines (`line`, `rule`). Content is not wrapped in bordered, rounded cards.
- **Telemetry, not widgets.** Important numbers are large, light and tabular, with a unit and a plain label — like an instrument readout.
- **One bright thing.** Each screen has at most one primary action in Bone; everything else is text, outline or hairline. Colour is rare: roughly 90 % neutral, 8 % Bone, 2 % Signal.
- **Square.** Corners are 0–2 px everywhere.
- **The board is warm.** The whiteboard has its own paper-and-charcoal stage inside the system so a workshop wall reads like paper notes, not like an app screen.
- **Both themes are first-class.** Dark is the default; light is not an afterthought. Every change is checked in both.

## Tokens

All tokens are CSS custom properties in `src/styles.css`, defined once in Tailwind v4 `@theme` (dark) and overridden under `:root[data-theme="light"]`. Use them as Tailwind classes (`bg-carbon`, `text-steel`, `border-line`) or as `var(--color-*)` (also in SVG attributes). **Never write a hex value for a UI colour in a component.** Canvas-drawn views (graph, minimap, board scene) read the resolved colours through `cssColor()` / `useTheme()` in `src/lib/theme.ts`.

### Colour

| Token | Dark | Light | Role | Contrast notes |
| --- | --- | --- | --- | --- |
| `void` | `#050607` | `#F5F6F7` | App background | — |
| `carbon` | `#0C0E11` | `#ECEEF1` | Selected rows, overlays, toasts | — |
| `graphite` | `#16191E` | `#FFFFFF` | Raised: hover on carbon, the active dock tool | — |
| `sunk` | `#0A0C0F` | `#EEF0F2` | Below Void: empty calendar slots | — |
| `line` | `#1B1F25` | `#E1E4E8` | 1 px hairline between rows and regions | Decorative, not for inputs |
| `rule` | `#23272E` | `#D2D6DC` | Stronger hairline: command line, timeline rails, scrollbar thumb | Decorative |
| `faint` | `#15181D` | `#E6E9ED` | De-emphasised lines next to a focus | Decorative |
| `edge` | `#5F6773` | `#7D8490` | Outlines of objects, secondary buttons, input underlines | 3.55:1 on Void, 3.08:1 on Graphite (dark); 3.5:1 (light) — meets WCAG 1.4.11 |
| `bone` | `#F2F3F5` | `#0B0D10` | Primary text and the one primary button | 18:1 on Void |
| `soft` | `#C9CDD4` | `#2A2F37` | Body text on carbon | AA |
| `steel` | `#8A919C` | `#555C67` | Secondary text | 6.6:1 (dark), 6.2:1 (light) on Void |
| `dim` | `#7C838E` | `#646B76` | Quiet labels: counts, "Saved", placeholders, tick labels | 5.31:1 on Void, 4.61:1 on Graphite (dark); 5.0:1 (light) — AA for text |
| `signal` | `#38BDF8` | `#0369A1` | Nodes, focus, live state, live agents | 5.5:1 (light) |
| `amber` | `#F5A524` | `#A8560A` | Deadlines, blockers, warnings, "due soon" | — |
| `alert` | `#F2555A` | `#C0262D` | Overdue on the work board only | Distinct from Amber |
| `verified` | `#34D399` | `#047857` | Done, synced, healthy | — |
| `wire` | `#3A414C` | `#B4BAC3` | Outlines of shapes, graph edges | Drawing only |
| `wire-dim` | `#5E6570` | `#8B929C` | Default connector colour | Drawing only |
| `grid` | `#1A1E24` | `#D9DDE2` | The app canvas dot grid (`.field`) | — |
| `--selection` | Signal 28 % | Signal 18 % | Text selection | — |

Rules: text uses `bone`, `soft`, `steel` or `dim` — nothing lighter than `dim`. Outlines that a user must see (inputs, secondary buttons, object borders) use `edge`, never `line` or `rule` (inputs with `border-line`/`border-rule` are forced to `edge` in `styles.css`). Signal never decorates: it marks a node, the focus or something live.

**Content colours are data, not tokens.** Sticky and pen presets, PDF highlight colours and calendar event colours are stored in the files and look the same in both themes.

### Stage tokens (the board)

| Token | Dark | Light | Role |
| --- | --- | --- | --- |
| `--stage` | `#121211` | `#F5F3EE` | Board surface: charcoal with a hint of warmth / paper |
| `--stage-dot` | `#2A2926` | `#D6D2C8` | The board's dot grid, quieter than the app grid |
| `--stage-chrome` | `rgb(22 22 21 / 0.94)` | `rgb(255 255 255 / 0.94)` | Dock, floating board actions, palettes |
| `--sticky-shadow` | short contact shadow | warmer, lighter | Depth of paper stickies — depth, not glow |

Use `.stage-field` for the board surface; `.field` is the app-surface dot grid used elsewhere.

## Typography

Three families, bundled with `@fontsource-variable/*` (no CDN):

| Family | Token | Use |
| --- | --- | --- |
| **Geist** | `font-sans` | Interface and display. Weights 200–500; light (300) for headings, 400 for UI text, 500 only for the primary button and bold sticky text |
| **Geist Mono** | `font-mono` | Numbers, times, paths, keys, tokens, scores |
| **Newsreader** | `font-serif` | Reading and writing notes (`.prose-slate`, 18 px) |

The body sets `font-feature-settings: "ss01", "tnum"` (tabular figures everywhere) and 14 px.

| Role | Size and style |
| --- | --- |
| Hero number (Today) | 68 px, light, tracking −0.045em |
| Page title | 40 px, light, tracking −0.035em |
| Section title, medium telemetry | 28 px, light, tracking −0.03em |
| Telemetry (`.telemetry`, `Telemetry` xl) | 60 px, weight 200, tracking −0.04em, line height 1, tabular |
| Body and controls | 13–15 px (14 px default; 15 px primary button) |
| Labels, metadata, counts | 12 px (most common), 11 px for the densest rows |
| Note headings (Newsreader) | h1 30 px, h2 24 px, h3 18 px |

Mono uppercase is not a style for labels. Use it only where the content itself is a code (the single task key in the inspector).

## Spacing and corners

- **Corners: 0–2 px.** Every `--radius-*` token is capped at 2 px (`rounded-sm` = 2 px). The only round things are dots (`Dot`) and pen-width samples.
- **Spacing** follows Tailwind's 4 px scale. Common rhythms: top bar 56 px high (`h-14`), navigation gap 32 px (`gap-8`), tabs gap 28 px, primary button 48 px high, secondary 44 px, dock buttons 40 px.
- **Density comes from hairlines and alignment**, not from padding inside boxes. Align to a column grid; let whitespace separate groups.

## Components (`src/components/ui.tsx`)

| Primitive | What it is | Use it for | Do not |
| --- | --- | --- | --- |
| `PrimaryButton` | Bone fill, Void text, 48 px, 15 px medium | The one main action of a screen or step ("Run", "Apply", "Open folder") | Put two on one screen; use it for navigation |
| `SecondaryButton` | `edge` outline, 44 px | A real alternative next to the primary action | Use for every action in a list |
| `TextAction` | Plain text, Signal on hover; `muted` = Steel | Inline and row actions ("Open", "Later", "Undo") | Add an icon box around it |
| `Telemetry` | Large light number + unit + plain label; `tone` amber/verified | Key numbers of a screen (time left, due today) | Use for small counts inside rows (use mono 12 px) |
| `Tabs` | Text tabs underlined by a 1 px Bone rule, `role="tablist"` | Switching views of one thing (Pages · Graph, Settings tabs) | Style as pills or segmented buttons |
| `Dot` | 7 px round status mark (signal, verified, amber, steel) | Live / done / attention next to text | Use as decoration or without text |
| `ScoreBar` | 64 px rail, Bone fill for the leader, value in mono | Priority scores in ranked lists | Use as a progress bar for long tasks |
| `Empty` | One quiet Steel sentence | Empty states, optionally followed by one action | Add illustrations or a greeting |

Other shared parts: `TopBar.tsx` (navigation row), `Command.tsx` (command line and ⌘K overlay), `QuickSwitcher.tsx`, `Toast.tsx` (result + Undo), `PageTree.tsx` (document tree), `useTabFocus.ts` (WebKit tab order). New shared primitives belong in `ui.tsx`; one-off variants stay in the screen that needs them.

## Layout patterns

- **Navigation is a row of text.** Today · Work · Knowledge · Canvas · Calendar in the top bar, the current screen underlined in Bone. No sidebar navigation list, no icon rail.
- **A document tree is allowed** where the content is a tree (Knowledge pages, the Work object tree). It is a real tree (disclosure, keyboard, counts), not a menu of sections.
- **One primary action per screen.** If a screen seems to need two, one of them is a `SecondaryButton` or a `TextAction`, or belongs to a different step.
- **One command line.** Everything that is not on screen is reachable from the command line at the bottom and the overlay (Cmd+K on macOS, Ctrl+K on Windows): commands, capture, search, navigation. A sentence becomes a plan you review before Run, and every run can be undone.
- **Details on demand.** Inspectors, the links rail and the "What agents read" column open in context and close by default on narrow windows (thresholds in [docs/ui-shell.md](docs/ui-shell.md)).
- **Widths.** Every screen must work at 1024, 1440 and 1920 px. Use container queries or breakpoints to drop secondary columns, not to shrink type.

## The board stage

The canvas has its own surface inside the system ([docs/canvas-stage.md](docs/canvas-stage.md)).

- **Surface:** `.stage-field` with `--stage` and `--stage-dot`.
- **Paper stickies:** `PAPER` in `src/board/stage.ts` by JSON Canvas preset — `""`/`3` butter `#F3DC85`, `1` coral `#F1A9A0`, `2` apricot `#F4BE8C`, `4` sage `#B6D9AC`, `5` sky `#A8D0EA`, `6` lilac `#CBBCEE`. Default size 200 × 200 px, `--sticky-shadow` for depth.
- **Ink:** `INK` `#1D1A15` (≥ 9:1 on every paper colour) and `INK_SOFT` (62 %) in **both** themes; paper does not invert in light mode.
- **Text fitting:** `fitText` picks the largest size that fits (up to 34 px for an idea, 28 px for a quote and 23 px for an observation); `stickyLayout` is the one layout shared by the editor, canvas renderer and SVG export. Explicit font sizes take priority.
- **Dock:** one bar at the bottom centre on `--stage-chrome` (`src/board/Dock.tsx`): groups Select, Hand · Sticky, Text, Object library, Line, Pen · Frame, Table, Icons, Image, Live card · Templates, Comment, separated by hairlines. Lucide icons 18 px, stroke 1.5, the shortcut in the tooltip; the active tool in Bone on Graphite with a 1 px Signal mark. The sticky tool opens a row of paper colours, the pen its colours, widths and dash, above the dock.
- **Board actions** (Comments, Export, Facilitate, Agents view, Stage) float top right on `--stage-chrome`.
- **Stage mode** (Ctrl+Cmd+F on macOS): the window goes full screen and the top bar, board header, command line and agents column disappear; Esc with nothing selected, or **Leave stage**, returns. See [platform support](docs/platforms.md) for the Windows binding.
- Exports draw with the palette of the current theme; content colours stay as stored.

## Motion

Motion explains a change of place; it never decorates.

| What | Duration and easing | Where |
| --- | --- | --- |
| Hover and colour changes | 150 ms (`duration-150`), opacity or colour only | All primitives |
| Board camera (zoom buttons, fit, zoom to selection, frames, comments) | 200 ms ease-out, zoom interpolated geometrically (`flyTo`) | `src/board/engine/camera.ts` |
| Presentation camera between frames | eased cubic in-out, at most ~540 ms | `src/board/facilitation/camera.ts` |
| Hand / Space drag release | fling with friction `v · 0.92^(dt / 16.7 ms)`; no JS inertia on trackpad scroll (the OS sends its own) | `engine/camera.ts` |
| Work board drop | FLIP, 170 ms `cubic-bezier(.2,.8,.2,1)`, tilt eases back to zero | `src/work/useBoardDrag.ts` |
| React hears the camera | 140 ms after it rests (`settled`) | engine |

Rules:

- **Respect reduced motion.** Check `prefers-reduced-motion: reduce` for every new animation: the view changes at once (camera), FLIP is skipped (work board), effects are off (confetti, floating reactions), trails step instead of fading.
- Animate `transform` and `opacity`, not layout properties. Never `transition: all`.
- Motion must never delay input: a drop applies in the same frame (0–1 ms state update), the animation follows.

## Numbers and telemetry

- Numbers are tabular (`tnum` is on globally), set in Geist light for telemetry and Geist Mono for inline values (times, scores, paths).
- Always a unit and a plain-language label: `2.5 h` "planned today", not a bare number.
- Colour a number only when it means something: Amber for deadlines and blockers, Verified for done and healthy, Alert for overdue on the board.
- Charts and rails: hairline rails (`rule`), Bone for the leader or the current value, Steel for the rest. No gradients, no area fills that carry no data.
- Measurements shown in docs or UI say how they were taken (see [docs/performance.md](docs/performance.md)).

## Iconography

- [lucide](https://lucide.dev) (ISC licence, bundled), **stroke width 1.5**, 18 px in the dock, 14–16 px inline.
- Icons support text; a bare icon needs an `aria-label` and a tooltip with its shortcut.
- No icon tiles, filled circles or coloured icon backgrounds. Reactions on the board are monochrome (+1, ✓, ?, !).

## Writing for the UI

- **English**, sentence case, short. Buttons are verbs ("Open folder", "Run", "Undo"). Labels are nouns. The welcome guide (`src/guide/`) is the one bilingual surface: English and German with the same structure, naming other UI labels in English as they appear.
- Say what happened and what can be undone: "Moved 3 cards to Review · Undo".
- Name things as they are in the files (note, board, task, client); do not invent brand words for features.
- Errors say what failed, why, and what to do next. No blame, no exclamation marks.
- Empty states are one quiet sentence, optionally one action. No greetings ("Good morning, …"), no exclamation, no emoji.
- Agents are named by what they did ("claude-code moved 2 files"), never anthropomorphised as an assistant with a personality.
- Shortcuts in text use the platform modifier: ⌘ on macOS, Ctrl on Windows. Do not hard-code ⌘ in new strings; see [platform support](docs/platforms.md).

## DON'Ts

These were rejected in the v3 review and stay forbidden:

- Rounded, bordered cards as containers.
- Pill chips and pill-shaped tags or buttons.
- Sidebar navigation lists or icon rails (a document tree is allowed).
- Mono uppercase everywhere (only the single task key in the inspector).
- Greeting headlines ("Good morning, Alex").
- "AI suggestion" cards, sparkle icons or a separate AI colour; agent proposals appear in place (ghost layer) or as a plan with Run.
- Gradients (the dot grid's radial pattern is the only patterned surface).
- Glow, neon, coloured shadows (the sticky contact shadow is the one shadow).
- Emoji in UI text, docs or commit messages.
- Badges and red dots for counts; hard-coded hex colours in components; a second primary button.

## Accessibility

- **Contrast:** text ≥ 4.5:1 (`dim` is the floor), non-text outlines ≥ 3:1 (`edge`), checked in both themes; numbers are in the token table above. Sticky ink ≥ 9:1 on all papers.
- **Focus:** `:focus-visible` draws a 1 px Signal outline with 2 px offset; underlined inputs show focus on their own line (`.focus-line`). Never remove focus without a visible replacement.
- **Keyboard:** everything is reachable by keyboard — command line, quick switcher, page tree (WAI-ARIA tree pattern), work board grammar (j/k, x, pickers), board tools by key. WebKit skips buttons in tab order, so `useTabFocus` gives them `tabindex="0"`; keep using it.
- **Semantics:** use `role="tablist"`/`tab`, `aria-pressed`, `aria-expanded`, `aria-current` as the primitives do; every icon-only button has `aria-label`.
- **Known gaps:** items drawn on the board canvas are invisible to VoiceOver (macOS) and Narrator (Windows); an off-screen list of visible items is planned ([docs/parity.md](docs/parity.md), non-functional rows). Screen-reader runs of the rest of the app have not been documented yet.
- **Reduced motion:** see *Motion*.

## Platform notes

- **Shortcut labels:** ⌘ / ⌥ / ⌃ on macOS, Ctrl / Alt on Windows. The docs in this repository mostly show the macOS form; the Windows mapping is in [platform support](docs/platforms.md).
- **Web engines:** WKWebView (WebKit) on macOS, WebView2 (Chromium) on Windows. Test both where it matters: WebKit skips buttons in tab order, stops animation frames for hidden windows and only honours some font features through `@font-face`; WebKit gesture events (`gesturestart/change/end`) exist only on macOS, so pinch on Windows comes through ctrl + wheel.
- **Window chrome:** on macOS the top bar starts after the traffic lights (`titleBarStyle: Overlay`) and empty areas drag the window (`data-tauri-drag-region`).
- **Theme:** "Match system" follows `prefers-color-scheme` on both platforms; the window opens in its theme without a flash.

## Review checklist for UI pull requests

- [ ] Uses tokens only (`var(--color-*)`, `--stage*`, Tailwind token classes); no new hex values in components.
- [ ] One primary action on the screen; navigation stays a text row; nothing from the DON'Ts list.
- [ ] Corners 0–2 px; hairlines instead of boxes; Geist light weights; numbers tabular with a unit and label.
- [ ] Works in **dark and light**; screenshots of both attached at **1024, 1440 and 1920 px** wide (from the browser preview, see [AGENTS.md](AGENTS.md#browser-preview-and-screenshots)).
- [ ] Text ≥ 4.5:1, outlines ≥ 3:1; visible focus; reachable by keyboard; icon-only buttons labelled.
- [ ] New animations respect `prefers-reduced-motion` and do not delay input.
- [ ] Shortcut labels use the platform modifier; checked on macOS and, where possible, Windows.
- [ ] Board changes build on the stage (`stage.ts`, `.stage-field`, `Dock`) and keep paper and ink in both themes.
- [ ] UI text is English, short, sentence case, without emoji.
- [ ] The area doc and this file are updated if a token, primitive or rule changed.

## Sources

- The code: `src/styles.css`, `src/components/ui.tsx`, `src/board/stage.ts`, `src/board/Dock.tsx`, `src/board/engine/camera.ts`, `src/board/facilitation/camera.ts`, `src/work/useBoardDrag.ts`, `src/lib/theme.ts`.
- [docs/ui-shell.md](docs/ui-shell.md), [docs/canvas-stage.md](docs/canvas-stage.md), [docs/canvas.md](docs/canvas.md), [docs/conventions.md](docs/conventions.md), [brand/README.md](brand/README.md), and the original branding concept (German, superseded by this file).
- WCAG 2.1 contrast: https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html and https://www.w3.org/WAI/WCAG21/Understanding/non-text-contrast.html
- WAI-ARIA tree view pattern: https://www.w3.org/WAI/ARIA/apg/patterns/treeview/
- Tailwind CSS v4 theme variables: https://tailwindcss.com/docs/theme
- lucide icons: https://lucide.dev
- No studies or videos were used.
