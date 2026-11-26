# Canvas rendering: target architecture for 10,000+ items at 60 fps in WebKit

Status: 26 November 2026. This is a research recommendation, not implemented. It builds on the source teardowns in [tldraw.md](tldraw.md), [excalidraw.md](excalidraw.md), [affine-edgeless.md](affine-edgeless.md) and [apple-freeform.md](apple-freeform.md). No code was copied from any of them. tldraw is under a non-free license and was studied only. Excalidraw and BlockSuite are MIT.

## Where we are (before)

`src/board/BoardEditor.tsx` (2,044 lines) renders the board as **React DOM in world coordinates**:

- One container carries `translate(x,y) scale(k)` (line ~1527).
- Every visible node is a memoized `BoardNode` (`src/board/BoardNode.tsx`): an absolutely positioned `div` with text, SVG shapes, tables or Markdown live cards.
- Connectors are one `<svg>` layer (`edgeLayer`, `useMemo`). Edge labels use `foreignObject`.

What costs the most:

| Problem | Where | Effect |
| --- | --- | --- |
| The camera is React state (`const [view, setView] = useState`) | wheel handler at line ~370, `onPointerMove` pan | Every wheel or pan event re-renders the whole `BoardEditor` (2,000 lines of JSX derivation, `shown` filter, handles, overlays). That is the main per-frame cost. |
| Culling = `doc.nodes.filter(intersects(visible, …))` on every render, then **unmount/mount** | lines ~1168–1169 | O(n) per frame, plus React mounts and DOM creation for items crossing the viewport edge while panning. |
| LOD = `k < 0.35 && visible > 400` → plain `div` blocks | line ~1173 | Good idea, but still one DOM element per item and the switch happens mid-gesture. |
| Drag = `setDoc` with a new `nodes` array per pointer move | `onPointerMove` `move`/`resize` | Re-renders all visible nodes (memo helps, but the array is new and `byId` is rebuilt), plus O(n) guide search. |
| Undo = full `JSON.stringify(doc)` snapshot per commit | `model.ts` `History` | O(board size) CPU and memory per edit: 100 snapshots of a 10k board is tens of MB. |
| Hit testing via DOM (`elementFromPoint`, `dataset.id`) plus `hitNode` linear scan | `onPointerDown`, `onDoubleClick`, `hitNode` | Ties interaction to DOM rendering and blocks a canvas layer. |
| Zoom by wheel only | wheel handler | WebKit's `gesture*` pinch events are ignored, and there is no inertia after a Space or hand drag. |

Measured today (docs/canvas.md): 3,000 nodes and 2,950 connectors, panning 17.1–17.8 ms per frame (p95 21–23 ms) at 10 % zoom. That is at the limit at 3k, so 10k will not work with this approach.

## Recommendation (now)

A **hybrid renderer**: Canvas 2D for everything static, DOM only for the few items that need to be live. A spatial index drives both. The camera lives outside React, and an overlay canvas draws selection and handles. This is the AFFiNE layering idea combined with Excalidraw's per-item bitmap cache and tldraw's camera, index and culling discipline.

```mermaid
flowchart TB
    subgraph Input
        wheel["wheel (ctrl = pinch)"] & gest["gesturestart/change/end (WebKit)"] & ptr["pointer events"]
    end
    Input --> cam["Camera store (ref, not React)<br/>x, y, k · inertia · idle timer"]
    cam -->|"1 rAF per frame"| sched["Frame scheduler<br/>(single rAF, dirty flags)"]
    doc["Board store (outside React)<br/>items by id · version · fractional index"] --> idx["Spatial index (RBush)<br/>incremental updates"]
    doc --> geo["Derived caches<br/>text layout · connector routes · bounds"]
    sched --> scene["Scene canvas (Canvas 2D)<br/>culled via index · LOD by screen size<br/>bitmap cache per item × zoom bucket"]
    sched --> over["Overlay canvas<br/>selection · handles · guides · cursors · marquee"]
    sched --> dom["DOM layer (React)<br/>editing item · live cards in focus · embeds<br/>positioned by one transform"]
    idx --> scene & hit["Hit testing<br/>(geometry, not elementFromPoint)"]
    ptr --> hit
```

### 1. Layers (bottom to top)

1. **Background grid.** CSS, as today.
2. **Scene canvas.** One `<canvas>` the size of the viewport × `devicePixelRatio`, capped as described in section 3. It draws, in z-order: frames, shapes, stickies, text, tables (read-only), images, ink, connectors and labels. Every non-active item is drawn here.
3. **DOM layer.** A React-rendered `div` with one camera transform. It holds only **active** items:
   - the item being edited (textarea / ProseMirror),
   - the live card or table under the pointer or in the selection when it is large enough on screen to interact with,
   - iframes and embeds.

   An active item is skipped on the scene canvas, so nothing is drawn twice. The budget is at most ~50 DOM items.
4. **Overlay canvas.** Selection outlines (all merged into one `Path2D` and one `stroke()`, as tldraw does), resize and rotate handles, alignment guides, marquee, the connector being drawn, magnet targets and remote cursors. It repaints independently of the scene, so selection changes never repaint 10k items (the Excalidraw static/interactive split).
5. **Chrome.** Toolbar, minimap, comments: React, as today.

Where z-order interleaves DOM and canvas (for example a live card under a sticky), use AFFiNE's idea: cut the fractional-index order into runs and give each canvas run its own stacking canvas. Start with one scene canvas below the DOM layer. The active items are focus items anyway, so drawing them on top is acceptable. Add run splitting only if users hit it.

### 2. Spatial index and culling

- **RBush** (MIT, ~1 kB of logic). Bulk-load on open. On each change, `remove` and `insert` only the items whose bounds changed, and for connectors only when an endpoint moved. A uniform hash grid (AFFiNE: 3,000-unit cells) is the simpler fallback and works equally well for whiteboards. Pick one and benchmark it.
- **Visible set per frame** = `index.search(viewport + margin)`, then sort by fractional index. Cache the sorted result while the camera stays inside the margin, and refresh it only when the viewport leaves the cached rectangle (AFFiNE: re-query after 18 px movement or 120 ms).
- Use the same index for **hit testing** (point query ± 4.5 px / k, topmost first, filled shapes inside / hollow shapes near the stroke), **marquee**, **snapping candidates** and **magnet targets**. That replaces `hitNode`, `magnet` and the `alignGuides` `doc.nodes.filter` scans.

### 3. Level of detail: screen size, not zoom

Decide per item, based on its **screen size**, `s = min(w, h) × k`, and its **screen font size**, `f = fontSize × k`:

| Condition | Draw |
| --- | --- |
| `s < 1.5 px` | Skip, or add to one batched `fillRect` per colour. At 10 % zoom on a 10k board most items fall here. |
| `s < 12 px` or `f < 4 px` | Flat rectangle or shape silhouette in the item colour, batched by colour into one path and one `fill()`. Connectors become one batched `stroke()` of straight segments, with no arrowheads and no labels. |
| `f` 4–9 px | "Greeked" text: grey bars per wrapped line, using the cached line layout. This is cheap and reads like text. |
| `f ≥ 9 px` | Full item drawn from its **bitmap cache**. |
| Item is active (editing, focused live card) | DOM. |

Rules for when a level changes:

- **Hysteresis.** Switch up at threshold × 1.15 and down at threshold / 1.15, so items don't flicker at the boundary.
- **Freeze LOD during gestures.** While the camera moves, keep the LOD decided at the start of the gesture (tldraw's "efficient zoom" after 64 ms idle, Excalidraw's 300 ms re-raster debounce). Recompute 120–200 ms after the last camera change.
- **Cap the DPR at low zoom.** Below k = 0.5, render the scene canvas at DPR 1 (AFFiNE's `CANVAS_DPR_CAP_BY_ZOOM`). That halves fill cost when nothing is readable anyway.

### 4. Bitmap cache per item (text caching)

- **Key:** `(id, version, zoomBucket, dpr, theme)`. Zoom buckets are powers of two: 0.125, 0.25, 0.5, 1, 2, 4.
- **Raster size:** each bitmap is rendered at the bucket ≥ current zoom and drawn scaled down, which stays sharp. Raster it into an `OffscreenCanvas` or a detached `<canvas>` via `transferToImageBitmap` where WebKit supports it, else keep the canvas itself.
- **Content:** stickies, text, shapes with labels, tables, live-card faces (title, status chip, first lines: the "card face", not the full Markdown) and icons.
- **Layout source:** text layout (wrapping, font size) comes from the **same** code as the export, `wrapText` / `Measure` in `src/board/exportSvg.ts` and `fitText` / `lineCount` in `src/board/stage.ts`, so canvas, SVG export and DOM editor wrap identically. Cache the line layout per `(id, version, width, fontSize)`, separate from the bitmap.
- **Memory budget:** an LRU capped at ~192 MB of pixels (w × h × 4) and ≤ 4 Mpx per bitmap. Evict off-screen items first.

  WKWebView kills the web-content process on memory pressure. AFFiNE learned this the hard way: `will-change` on hundreds of nodes caused about 100 ms stalls and process kills. **Never use `will-change` or per-item compositing layers.**
- **During a zoom gesture:** reuse the nearest cached bucket scaled, and never re-rasterize mid-gesture. Re-raster visible items to the right bucket in idle time, in batches of ~2 ms per frame, nearest to the pointer first.
- **Images:** decode once with `createImageBitmap(blob, {resizeWidth})` into mip levels (full, ½, ¼, ⅛) and pick the level by screen size. Thumbnails make far zoom on image-heavy boards cheap (AFFiNE issue #14433: about 3,000 images froze the app).

### 5. Camera, gestures, inertia

- **Store the camera in a ref or tiny store, not React state.** Input handlers only mutate the target camera and set `dirty`. One `requestAnimationFrame` loop applies it:
  - redraws the scene canvas (cheap blits),
  - sets the DOM layer transform with one style write,
  - updates the minimap viewport rectangle.

  React never re-renders on pan or zoom. Components that need the zoom (for example `1 / k` handle sizes) read the debounced zoom (tldraw pattern).
- **Input pipeline:** queue pointer and wheel events and process them once per frame (tldraw `TickManager` / Excalidraw `throttleRAF`), coalescing wheel deltas.
- **Wheel:**
  - `ctrlKey` set (WebKit's trackpad pinch) → zoom at the pointer by `exp(−deltaY × 0.01)`. Clamp a single step to a factor of 0.5–2, and damp small deltas (Excalidraw `App.wheel.ts`).
  - `metaKey` → zoom.
  - Otherwise pan by `deltaX` / `deltaY`.
  - Normalize `deltaMode` (lines → × 16 px, pages → × viewport height).
  - A discrete mouse wheel (integer `deltaY` ≥ 50, no `deltaX`) can optionally zoom: add a setting (Freeform complaint).
- **Safari `gesturestart` / `gesturechange` / `gestureend`.** WebKit on macOS also fires these for pinch, with `e.scale` relative to the gesture start. Keep `k0` at `gesturestart` and set `k = k0 × e.scale` at the pointer, which avoids drift. `preventDefault` stops page zoom. Ignore the parallel ctrl-wheel events while a gesture is active, so the zoom isn't applied twice. Use gesture events only if `'GestureEvent' in window` (tldraw `useGestureEvents.ts`, Excalidraw `App.tsx`).
- **Inertia:**
  - Trackpad scroll: macOS already sends momentum wheel events, so **never** add JS inertia to wheel pans (all three engines agree).
  - Space-drag, hand tool or middle-mouse drag: on release, if the pointer moved faster than ~0.3 px/ms over the last 50 ms, slide with frame-rate-independent friction, `v *= (1 − f)^(dt/16.67)` with f ≈ 0.08. Stop below 0.01 px/ms or on any new input.
  - Programmatic moves (fit, zoom-to-selection, frame jumps in Present) ease over 200–300 ms with an ease-out cubic curve.
- **Zoom limits:** 0.02–8. Today's minimum is about 0.1, and a 10k board needs to zoom out further. Soft clamping (rubber-band) at the limits is optional polish.
- **Translate-only fast path for DOM:** for pure pans set `translate3d` only. A `scale()` change makes WebKit re-rasterize the DOM subtree (AFFiNE comment in `viewport.ts`). With only ~50 active DOM items this is cheap anyway.

### 6. Interaction without re-rendering the board

- **Drag or resize:** keep a **transient transform** for the moving set (a stash, as AFFiNE does). The scene canvas draws moving items from the stash. The store and undo history get **one** write on pointer-up. That gives one undo step, and later one sync message per drag.
- **Guides and snapping:** compute candidates once at drag start from the index (Excalidraw `SnapCache`) and draw them on the overlay canvas.
- **Connectors:** cache route geometry per edge keyed by `(edge.version, from.version, to.version)` and recompute only edges attached to moved items. Draw them on the scene canvas, and the edge being dragged on the overlay.

### 7. Model changes that make this (and later CRDT sync) possible

- Each item gets `version` (incremented on change) and, for z-order, a fractional `index` string, so reordering doesn't renumber everything. This is the base for both bitmap-cache keys and sync (Excalidraw `version`/`versionNonce`, tldraw and BlockSuite fractional indices).
- **Undo as diffs** (`{id, before, after}` per changed item, with a mark at gesture start) instead of `JSON.stringify` snapshots. This is O(change), not O(board). Later it maps onto `Y.UndoManager` or Loro undo, restricted to local origins.
- Keep the camera, selection and stash as local-only state that is never persisted (tldraw's session/presence scopes, BlockSuite's `@local`).
- With this, a CRDT (Yjs `Y.Map` per item, or Loro) can later replace the store without touching the renderer. The renderer only consumes "items changed: ids".

## Migration plan from the current BoardEditor

Each step ships on its own and is measured with the benchmark below.

| Step | Change | Files | Expected effect |
| --- | --- | --- | --- |
| 0 | **Benchmark harness first** (see below), with a 10k fixture: mixed stickies, shapes, text, 10k connectors, 2 % images. | `src/dev/preview.ts` (`bigboard`), new `src/board/bench.ts` | Baseline numbers: expected about 40–60 ms per frame at 10k. |
| 1 | **Camera out of React.** `viewRef` plus one rAF loop that sets the container transform and the background position directly. Overlays that need `k` read a debounced zoom. | `BoardEditor.tsx` (wheel, pan, `view` usages), `Minimap.tsx` | Pan no longer re-renders React. Probably the biggest single win (≈ 2× at 3k). |
| 2 | **Spatial index plus stable culling.** RBush in a new `src/board/spatial.ts`. Off-screen items stay mounted with `display:none` toggled only on change (tldraw) instead of being unmounted. `hitNode`, `magnet` and `alignGuides` query the index. | `model.ts`, `BoardEditor.tsx` | No mount churn at viewport edges, no O(n) filters per frame. |
| 3 | **Overlay canvas** for selection, handles, guides, marquee, connect preview and comment pins. | `BoardEditor.tsx` (handles block ~1600–1720), new `src/board/overlay.ts` | Selection changes no longer re-render nodes. Fewer DOM nodes. |
| 4 | **Drag stash plus diff undo.** One commit on pointer-up. `History` stores per-item diffs. | `BoardEditor.tsx` `onPointerMove`/`onPointerUp`, `model.ts` `History` | Dragging 500 items is smooth, and undo memory is O(change). |
| 5 | **Scene canvas for far zoom.** Replace today's `lod` `div` blocks with batched canvas drawing (rectangles, silhouettes, greeked text, batched connectors). DOM nodes are hidden when `k` is below the threshold (debounced, with hysteresis). | new `src/board/sceneRenderer.ts`, reusing `exportSvg.ts` geometry and `shapes.ts` paths | 10k items at 2–10 % zoom at 60 fps. This is the zoom where everything is visible. |
| 6 | **Bitmap cache plus canvas at every zoom.** Draw all non-active items from the per-item cache. DOM only for active items. Hit testing is geometric everywhere (`onPointerDown` / `onDoubleClick` stop using `elementFromPoint`). Connectors and labels move from the SVG layer to the canvas. | `sceneRenderer.ts`, `BoardNode.tsx` (becomes the "active item" renderer), `BoardEditor.tsx` | 10k items at all zooms, about 50 DOM elements total. |
| 7 | **Gestures and inertia:** WebKit `gesture*` pinch, deltaMode normalization, drag inertia, eased programmatic camera moves. | `BoardEditor.tsx`, new `src/board/camera.ts` | A Freeform-like feel. Pinch no longer drifts. |
| 8 | **Model:** `version` plus fractional index on items (persisted in `.canvas.json` as optional fields, for JSON Canvas compatibility). | `src/lib/api.ts` types, `model.ts`, Rust canvas model | Ready for a CRDT and reliable cache invalidation. |
| 9 (only if needed) | **WebGL instanced quads** for the far-zoom silhouette pass. Only do this if step 5 misses its budget at 50k+ items. | `sceneRenderer.ts` | It isn't required for 10k. Canvas 2D batched paths are enough there, and WebGL adds context-loss handling and text complexity. |

Steps 1–4 keep the DOM renderer and should already take 3k → 10k for panning at mid zoom. Steps 5–6 are what make 10k hold at every zoom, including fully zoomed out.

## Risks

- **Text fidelity:** canvas `fillText` and DOM text differ slightly in kerning and wrapping. Mitigation: one layout source (`wrapText` + `Measure`) for canvas, export *and* the DOM editor's box size. Wait for `document.fonts.ready` before the first raster, then re-raster when fonts load.
- **Live cards and Markdown** cannot be drawn faithfully on canvas. Draw a "card face" bitmap and switch to DOM only when the card is active. Accept that a card face is a summary.
- **Accessibility:** canvas items are invisible to VoiceOver. Keep an off-screen, virtualized ARIA list of the visible items (title, type), plus keyboard Tab navigation over the index. That is also a Freeform feature ("Tab moves between items").
- **Memory in WKWebView:** bitmap caches and image decodes can get the web-content process killed. Mitigations: an LRU budget, mip levels, the DPR cap, no `will-change`, and freeing caches on `visibilitychange` or board close.
- **Two renderers to keep in sync** (canvas and active DOM). Mitigation: one item-layout function that both consume, and visual snapshot tests comparing canvas and DOM for each item type (Playwright screenshot diff).
- **Hit testing parity:** today rotated items, lines and ink are hit by DOM shapes. The geometric hit tests must handle rotation (`rotatePoint` already exists in `mural.ts`), stroke distance for lines and ink, and frame label versus body.
- **rAF cadence:** WKWebView on ProMotion displays may run rAF at 60 Hz by default, because WebKit prefers rendering updates near 60 fps. Verify on hardware. The budget below assumes 16.7 ms.
- **Scope creep:** step 6 is a large rewrite of rendering. Gate it on the numbers after step 5.

## Benchmark method

**Fixture.** Extend `preview.html?screen=canvas&bigboard=N` with `&mix=1`, a seeded mix:

- 45 % stickies with 5–40 words,
- 25 % shapes with labels,
- 10 % text,
- 5 % frames,
- 5 % tables,
- 2 % images (generated PNGs),
- 3 % live cards,
- 5 % lines and ink,
- connectors ≈ number of items, 20 % of them elbow.

Sizes: 3k (regression against today), 10k (target) and 25k (headroom).

**In-page harness (`src/board/bench.ts`, dev only).**

- **Entry point:** expose `window.__boardBench(scenario)`. It drives the camera through the **same input code path** as real use: it dispatches `WheelEvent`s, with `ctrlKey` for pinch, from a rAF loop with a fixed delta per frame.
- **Scenarios:**
  - `pan` (5 s at constant speed) at k = 0.05, 0.25, 1 and 4,
  - `zoom` (0.05 → 4 → 0.05 over 6 s, around the centre),
  - `drag` (move 1 / 50 / 500 selected items for 3 s),
  - `select-all`,
  - `open` (time to first full frame).
- **Recording:** every rAF timestamp delta (`performance.now()`), the work time inside the frame callback, visible and drawn item counts, cache hits and misses, and bitmap memory. Report avg, p50, p95 and p99 frame time, dropped frames (delta > 25 ms), the longest frame and fps.
- **Long tasks:** WebKit has no Long Tasks or LoAF API, so long frames are detected from rAF gaps. tldraw's `PerformanceManager` and AFFiNE's `perf.ts` show this pattern.
- **Output:** results print as JSON and, in Tauri, are written via a dev-only command next to `scripts/bench/` reports.

**Runner 1, Playwright WebKit** (CI-able, close to Safari):

- `npx playwright install webkit` (add `@playwright/test` as a dev dependency, which isn't in the repo yet).
- Run **headed** on macOS: headless WebKit may skip GPU compositing and gives optimistic or odd numbers.
- `page.goto(preview?bigboard=10000&mix=1)`, wait for `document.fonts.ready`, then `page.evaluate(() => __boardBench("pan"))`.
- Also drive real wheel input with `page.mouse.wheel(dx, dy)` in a loop for an end-to-end check.
- Fix the window size (1440×900) and the DPR (`deviceScaleFactor: 2`), and repeat 5× taking the median. Playwright's WebKit is a WebKit build, not the system WKWebView, so treat it as a regression gate, not the final truth.

**Runner 2, real WKWebView** (the truth):

- Use a Tauri debug or release-with-devtools build. Start the harness with `?bench=pan` or a hidden menu item on a vault copy containing the generated 10k board.
- Cross-check with Safari Web Inspector → Timelines → **Rendering Frames** (shows layout, paint and composite per frame, so it tells us *why* a frame was slow) and → **JavaScript & Events**.
- For compositor-level hitches that rAF cannot see, record the app with Xcode Instruments → **Animation Hitches** or the Core Animation template while running the scenario.
- Read memory with `footprint <WebContent pid>` (or `vmmap --summary`), sampled before, during and after zoom.
- Test on the lowest Mac we support (an M1 MacBook Air with an external 4K display at DPR 2 is the worst common case), on battery and on mains power.

**Budgets (gates).**

| Metric | 3k (today: 17.1–17.8 ms avg, p95 21–23 ms) | 10k target | 25k |
| --- | --- | --- | --- |
| Pan, each zoom level: avg / p95 frame time | ≤ 16.7 / 18 ms | ≤ 16.7 / 20 ms | ≤ 20 / 33 ms |
| Zoom sweep 0.05 ↔ 4: p95 / longest frame | 20 / 50 ms | 20 / 50 ms | 33 / 100 ms |
| Drag 500 items: p95 | 20 ms | 25 ms | 33 ms |
| Open board → first frame | 300 ms | 600 ms | 1.5 s |
| WebContent footprint after zoom sweep | +100 MB | +250 MB | +400 MB |
| DOM element count in the board subtree | ≤ 300 | ≤ 300 | ≤ 300 |

Record the numbers in `docs/canvas.md` § Performance after every migration step, as today.

## Sources

- tldraw source (studied, not copied; tldraw license), commit `9d36e98`: camera and culling `packages/editor/src/lib/hooks/useShapeCulling.tsx`, `useGestureEvents.ts`, `TickManager`, `SpatialIndexManager`, `PerformanceManager`, https://github.com/tldraw/tldraw. Details and links: [tldraw.md](tldraw.md).
- Excalidraw source (MIT), commit `dabd83c`: `renderer/staticScene.ts`, `element/src/renderElement.ts` (per-element canvas cache), `components/App.wheel.ts`, `element/src/elbowArrow.ts`, `data/reconcile.ts`, https://github.com/excalidraw/excalidraw. Details: [excalidraw.md](excalidraw.md).
- AFFiNE / BlockSuite source (MIT outside `packages/backend` and `packages/common/native`), commit `a580c92`: `blocksuite/framework/std/src/gfx/layer.ts`, `grid.ts`, `viewport-element.ts`, `viewport.ts` (WebKit comments), `affine/gfx/turbo-renderer`, https://github.com/toeverything/AFFiNE. Details: [affine-edgeless.md](affine-edgeless.md).
- Apple Freeform user guide (gestures, scenes, connectors): [apple-freeform.md](apple-freeform.md).
- RBush (MIT), https://github.com/mourner/rbush.
- MDN: `GestureEvent` (WebKit only), https://developer.mozilla.org/en-US/docs/Web/API/GestureEvent; `WheelEvent.deltaMode`, https://developer.mozilla.org/en-US/docs/Web/API/WheelEvent/deltaMode; `createImageBitmap`, https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap; `OffscreenCanvas`, https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas.
- Safari Web Inspector Timelines (Rendering Frames), https://webkit.org/web-inspector/timelines-tab/.
- Playwright browsers (WebKit), https://playwright.dev/docs/browsers.
- Our own measurements: [../canvas.md](../canvas.md) § Performance; [../performance.md](../performance.md).
- No studies or videos were used.
