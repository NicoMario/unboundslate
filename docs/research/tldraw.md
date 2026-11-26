# tldraw: teardown

Studied: `tldraw/tldraw` at commit [`9d36e98`](https://github.com/tldraw/tldraw/tree/9d36e98007c34701cd745cf95196148a9622ff3a) (25 Nov 2026), sparse checkout of `packages/editor`, `packages/store`, `packages/sync-core`, `packages/tlschema` and parts of `packages/tldraw` (arrow shape, arrow bindings, draw shape, hand tool).

> **License warning.** The tldraw SDK is under the proprietary [tldraw license](https://tldraw.dev/legal/tldraw-license) (`LICENSE.md` in the repo): free only in development environments; production use requires a license key (business key, or a hobby key that keeps the "made with tldraw" watermark visible), and the license key check and watermark must not be tampered with. **We learn from the architecture only. No code is copied or vendored into UnboundSlate.** Every snippet-level idea below is described in our own words.

## Summary

tldraw is a DOM-first canvas: every shape is a React component inside one HTML layer that is moved by a single CSS `scale() translate()` transform. It reaches its speed not by rendering on canvas, but by **never re-rendering React during camera moves**: a signals library (`@tldraw/state`) drives imperative style writes (`transform`, `display`) on shape containers, off-screen shapes are hidden with `display: none` from **one** central reactor fed by an **R-tree** (`rbush`), zoom-dependent rendering reads a **debounced zoom** that only updates once the camera has been still for 64 ms, and all **transient UI (selection outlines, handles, hover indicators, collaborator selections) is painted on one `<canvas>` 2D overlay** with batched `Path2D`s. Input events are queued and flushed once per animation frame from a central `TickManager`. Hit-testing is geometric (`Geometry2d` per shape, broad phase from the R-tree, narrow phase signed distance), never `elementFromPoint`. Data lives in a typed record store (shapes, bindings, pages, camera, instance state) with scopes (`document` / `session` / `presence`), migrations, and diff-based undo with "marks". Sync is a server-authoritative push/rebase protocol (not a CRDT). Arrows are separate records connected to shapes by **binding records** with normalized anchors; elbow arrows use a case-based router over a flip/transpose-normalized geometry.

This is the closest architectural relative of our `BoardEditor.tsx` (also DOM + one transform), so most lessons transfer directly.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Canvas & camera | Infinite pan/zoom | Wheel pans (trackpad) or zooms (mouse), configurable `wheelBehavior`; user preference `inputMode` trackpad/mouse; zoom steps, `zoomSpeed`, `panSpeed`; camera constraints (bounds, fit, behavior "contain"/"inside"), camera lock. |
| | Pinch | Safari `GestureEvent` on macOS trackpad; touch two-finger pinch on iOS/Android with a pan-vs-zoom state machine. |
| | Inertia | Hand tool and one-finger zoom release with velocity → `slideCamera` with frame-rate-independent friction (default 0.09). |
| | Navigation | Zoom to fit / selection / bounds, animated fly-to, follow a collaborator, quick-zoom overview brush, deep links (`?d=` camera + page), edge scrolling while dragging near the viewport edge. |
| Shapes | Built-in set | Geo (rect, ellipse, triangle, diamond, star, cloud, …), note (sticky), text, draw/pen/highlighter, line, arrow, frame, group, image, video, embed, bookmark, laser pointer. |
| | Custom shapes | `ShapeUtil` per type: component, indicator path, geometry, handles, snapping points, `canCull`, `canScroll`, export to SVG. |
| | Styles | Shared style props (color, fill, dash, size, font, align) applied to selection; "next shape" style memory. |
| Selection & editing | Select / brush / scribble select | Click, shift-add, rectangle brush, ctrl-scribble lasso; locked shapes skipped unless `selectLockedShapes`. |
| | Transform | Resize with 8 handles, rotate with corner handles, crop (images), aspect lock, flip, align/distribute/stack/pack, reorder (fractional `index` keys). |
| | Text | Rich text editing in place, auto-size, measured off-screen in a hidden DOM element (`TextManager`, batch measurement). |
| Connectors | Arrows | Straight, curved (bend handle), elbow; labels; arrowhead types; bind to shapes with precise/imprecise anchors, exact mode (alt), snap to edge centers. |
| Precision | Snapping | Bounds snapping (edges, centers), gap snapping (equal spacing), handle snapping, snap threshold 8 px screen; grid with zoom-dependent steps. |
| History | Undo/redo | Diff-based, mark-based (`markHistoryStoppingPoint`), squash, ignore/preserve-redo modes, `isReplayingHistory()` guard for side effects. |
| Pages | Multi-page | Page records, per-page camera and page state; shapes indexed per current page. |
| Collaboration | tldraw sync | WebSocket rooms (Cloudflare Durable Objects in production; Node/SQLite adapters), presence (cursors, selections, viewport), follow mode, cursor chat. |
| Export | SVG/PNG/JSON | Each shape provides `toSvg`; raster via SVG → image → canvas; `.tldr` file format. |
| Presentation | (no built-in mode) | No slide/presentation mode in the SDK; there is an SDK example of "slides" built from frames and camera constraints. Frames + `zoomToBounds` + camera lock are the building blocks. |
| Templates | Starter kits | `npm create tldraw` templates (multiplayer, workflow/node editor, chat, branching chat, agent, image pipeline); not in-app board templates. |
| AI | Make Real / agent starter | LLM-driven "agent" starter kit reads/writes shapes through the editor API. |
| Telemetry | PerformanceManager | Per interaction (panning, zooming, translating) frame times: avg, median, p95, p99, fps, long animation frames. |

## Architecture notes

Base link: `https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/` + path.

### Rendering pipeline (DOM, not canvas)

```mermaid
flowchart TD
    store[(Store: shape records)] --> sig["@tldraw/state computeds"]
    sig --> rbush["SpatialIndexManager (rbush R-tree, incremental)"]
    rbush --> nv["notVisibleShapes = all − inside(viewport)"]
    nv --> culled["getCulledShapes = notVisible − selected − editing"]
    culled --> cc["CullingController: ONE reactor sets display:none/block"]
    sig --> rs["getRenderingShapes (stable list, React keys)"]
    rs --> shapes["<Shape> memo: imperative transform/size writes"]
    cam[Camera atom] --> layer["HTML layer: scale(z) translate(x,y)"]
    cam --> overlay["CanvasOverlays: one 2D canvas, Path2D batches"]
    cam --> dz["debounced zoom (64 ms idle) → --tl-zoom, LOD"]
```

- **One transformed HTML layer.** `DefaultCanvas.tsx` writes the camera into a single container transform via a `useQuickReactor` (no React render): [`packages/editor/src/lib/components/default-components/DefaultCanvas.tsx`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/components/default-components/DefaultCanvas.tsx). The transform string is built in [`utils/getHtmlLayerTransform.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/utils/getHtmlLayerTransform.ts) and rounded with `toDomPrecision`; it adds a tiny zoom-dependent sub-pixel offset (a workaround for blurry/seamed rendering at certain scales).
- **Shapes write their own styles imperatively.** [`components/Shape.tsx`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/components/Shape.tsx) is `memo`ized; a quick reactor reads the page transform matrix, clip path, width/height and writes them to the container only if the string changed (memoized previous values). Moving a shape re-renders nothing in React; only its `transform` changes. The inner shape component re-renders only when its record props change.
- **Culling is centralized and DOM-cheap.** [`hooks/useShapeCulling.tsx`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/hooks/useShapeCulling.tsx): each `<Shape>` registers its container in a Map; a single `CullingController` reactor diffs the culled set and toggles `display` only for shapes whose state flipped. Culled shapes **stay mounted** (no React mount/unmount churn while panning), they just stop painting/layout. O(1) subscriptions instead of one per shape.
- **Safari reflow hack.** When the culled set changes on Safari, `ReflowIfNeeded` reads `canvas.offsetHeight` to force a reflow, otherwise WebKit sometimes fails to repaint newly un-hidden shapes (same file).
- **Not-visible computation.** [`editor/derivations/notVisibleShapes.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/editor/derivations/notVisibleShapes.ts): R-tree query of viewport bounds; fast path when all are visible; only shapes with a custom `canCull` subscribe to their record; returns the *same Set instance* when unchanged so downstream `===` checks short-circuit.
- **Selected and editing shapes are never culled** (`Editor.getCulledShapes`, `Editor.ts` ~line 5815), so an in-progress edit or drag never loses its DOM node.
- **Spatial index.** [`managers/SpatialIndexManager/SpatialIndexManager.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/editor/managers/SpatialIndexManager/SpatialIndexManager.ts) + [`RBushIndex.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/editor/managers/SpatialIndexManager/RBushIndex.ts) (dependency `rbush@3`). Bulk-loaded on page change / font load; otherwise **incremental** from store history diffs (`filterHistory('shape')`, `filterHistory('binding')`, `getDiffSince(epoch)`): changed shapes, their descendants (transform propagates), parents and bound arrows are marked dirty; only entries whose bounds really changed are re-inserted. Exposed as an epoch number so computeds depend on it cheaply.
- **Level of detail via "efficient zoom".** `Editor.getEfficientZoomLevel()` (`Editor.ts` ~3250–3300): when the page has more than `debouncedZoomThreshold` (500) shapes, zoom-dependent rendering reads a zoom value that is only updated when the camera becomes idle (`cameraMovingTimeoutMs` = 64 ms, `_tickCameraState`). So during a pinch nothing re-renders for zoom; the browser just scales the layer (slightly blurry or too-thin strokes for a moment), and one re-render happens when the gesture settles. Consumers:
  - `--tl-zoom` CSS variable ([`hooks/useZoomCss.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/hooks/useZoomCss.ts)) for zoom-compensated stroke widths in CSS.
  - Text outline (a text-shadow halo) is switched off below `textShadowLod` = 0.35, and **always off on Safari** for performance (`DefaultCanvas.tsx`, "set text outline").
  - Draw shapes switch from the variable-width "draw" stroke to a plain solid path when `zoom < 0.5 && zoom < 1.5/strokeWidth`; dotted lines adjust dash at < 0.2 ([`tldraw/src/lib/shapes/draw/DrawShapeUtil.tsx`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/tldraw/src/lib/shapes/draw/DrawShapeUtil.tsx)); a shared `useEfficientZoomThreshold(0.25)` hook for "simplified solid style" ([`shapes/shared/useEfficientZoomThreshold.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/tldraw/src/lib/shapes/shared/useEfficientZoomThreshold.ts)); pattern fills and image resolution also key off efficient zoom.
  - Text is **not** replaced by bars or rasters at low zoom; it stays real DOM text. tldraw relies on culling plus the shape cap (`maxShapesPerPage` = 4000 default) rather than text LOD.
- **Canvas 2D overlay for ephemeral UI.** [`components/default-components/CanvasOverlays.tsx`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/components/default-components/CanvasOverlays.tsx): one DPR-sized canvas; one `setTransform(dpr·zoom, …, camera)` puts the context in page space; each `OverlayUtil` ([`editor/overlays/OverlayUtil.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/editor/overlays/OverlayUtil.ts), `OverlayManager.ts`) renders selection foreground, resize/rotate handles, shape handles, hover/selection indicators, with its own hit-test geometry and cursor. [`strokeShapeIndicators.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/editor/overlays/strokeShapeIndicators.ts) merges every indicator into **one `Path2D` and one `stroke()`** (per-shape indicator paths cached by props identity). Redraw is triggered only by a computed of `{dpr, w, h, camera}` plus active overlays, not by every cursor move.
- **rAF scheduling.** [`managers/TickManager/TickManager.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/editor/managers/TickManager/TickManager.ts) runs one `throttleToNextFrame` loop emitting `frame` / `tick(elapsed)`; it always re-arms (even when a listener throws). `Editor.dispatch()` only **queues** input events; `_flushEventsForTick` processes all queued events in one `editor.run()` transaction per frame (`Editor.ts` ~10966–10996). Camera animations, inertia, edge scroll and pointer velocity all hang off the tick.

### Camera, wheel, pinch, inertia

- [`hooks/useGestureEvents.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/hooks/useGestureEvents.ts): native `wheel` listener with `passive: false`; wheel normalized in [`utils/normalizeWheel.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/utils/normalizeWheel.ts) (ctrl/meta/alt → zoom delta clamped to ±10 → /100; shift → horizontal pan except on macOS where the OS already does it). macOS trackpad pinch in Chrome arrives as `wheel` + `ctrlKey`; in Safari/WebKit it arrives as non-standard **`gesturestart/gesturechange/gestureend`** whose `scale` is relative to the gesture start, so tldraw stores the zoom at `gesturestart` and sets `zoom = start · e.scale` (absolute, no accumulation drift). It uses GestureEvents only when `'GestureEvent' in window && !isIos` (on iOS both touch and gesture events fire for one pinch and conflict). `pinch_end` is dispatched on the next rAF.
- Touch pinch: a three-state machine `not sure → panning | zooming` (zoom if finger distance changes > 24 px, pan if the centroid moves > 16 px; from panning to zooming at > 64 px) so two-finger pans do not trigger expensive zoom re-renders.
- Zoom math lives in `Editor` (`case 'wheel'`, `case 'pinch'`, ~11090–11260): zoom about the pointer (`cx + x/zoom − x/cz`), `_setCamera(…, {immediate:true})`, `stopCameraAnimation()`, stop following, notify the PerformanceManager. Zoom uses a scale space `zoom^(1/zoomSpeed)` so speed is adjustable without changing the feel of the clamp.
- Inertia: `Editor.slideCamera({speed, direction, friction})` (~4088): per tick moves the camera by `speed·elapsed/z` and decays `speed *= (1−friction)^(elapsed/16.67)`, i.e. **friction per unit time, not per frame**, so 120 Hz ProMotion displays feel identical to 60 Hz. Called from the hand tool on pointer-up when pointer velocity > 0.1 ([`tools/HandTool/childStates/Dragging.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/tldraw/src/lib/tools/HandTool/childStates/Dragging.ts)). Trackpad wheel pans get no extra inertia: macOS already delivers momentum wheel events.
- Safari Pencil double-tap zoom suppression: `hooks/useFixSafariDoubleTapZoomPencilEvents.ts`.

### Hit-testing, selection, handles

- Every shape provides a `Geometry2d` ([`primitives/geometry/`](https://github.com/tldraw/tldraw/tree/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/primitives/geometry): Rectangle2d, Ellipse2d, Polygon2d, Polyline2d, Arc2d, CubicBezier2d, Group2d with label children, …) with `bounds`, `distanceToPoint` (signed for closed shapes), `hitTestPoint`, `hitTestLineSegment`, `nearestPoint`, `isFilled`, `isClosed`, `isLabel`.
- `Editor.getShapeAtPoint` (~5935): broad phase = R-tree candidates around the point with margin `max(margin, hitTestMargin 4.5 px / zoom)`; iterate candidates top-down by z-order; masks (frame clipping); labels first; frames block clicks through their body; filled shapes hit inside; hollow shapes hit only near the edge, preferring the **smallest-area hollow hit** and the **closest edge within margin**. No DOM `elementFromPoint`.
- Handles and selection chrome are overlays on the canvas layer with their own hit geometry (see above); coarse pointers get larger handle radii (`coarseHandleRadius` 20 vs 12).
- Drag thresholds: 4 px (fine), 6 px (coarse) squared distances in options.

### Arrows and bindings

- Arrows are shapes with `start`/`end` points; connections are **separate `binding` records** (`type: 'arrow'`, `fromId` arrow, `toId` target, props `terminal`, `normalizedAnchor` (0–1 within target bounds), `isPrecise`, `isExact`, `snap`). [`tldraw/src/lib/bindings/arrow/ArrowBindingUtil.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/tldraw/src/lib/bindings/arrow/ArrowBindingUtil.ts) reacts to lifecycle hooks: `onAfterChangeToShape` (target moved), `onAfterChangeFromShape` (arrow moved), `onBeforeIsolateFromShape` (target deleted / copied alone: bake the current endpoint into the arrow), with fast paths that skip work when only x/y changed (moving bound shapes together) and a guard to do nothing during undo/redo replay.
- The binding index (`editor/derivations/bindingsIndex.ts`) maps shape → bindings so the spatial index and the arrow updater find affected arrows in O(degree).
- Imprecise binding aims at the target center and clips to its outline; precise binding keeps the anchor point; when the target's geometry changes (rect → triangle) the anchor is re-snapped to the nearest outline point.
- **Elbow arrows**: [`shapes/arrow/elbow/`](https://github.com/tldraw/tldraw/tree/9d36e98007c34701cd745cf95196148a9622ff3a/packages/tldraw/src/lib/shapes/arrow/elbow). Not A*; a **case-based router**: `ElbowArrowWorkingInfo` normalizes the problem with a transform that only flips x/y or transposes (90° rotations), so a handful of hand-written route families (`routeRightToLeft`, `routeRightToTop`, … in `routes/elbowArrowRoutes.tsx`, ASCII diagrams in comments) cover every side combination; `routeArrowWithAutoEdgePicking.tsx` tries candidate edge pairs and picks the shortest/fewest-bends route, with a small bias to avoid flicker at 45°. Snap lines for elbow midpoints in `elbowArrowSnapLines.tsx`. Routes avoid the two endpoint boxes (with a gap), not arbitrary obstacles.

### Snapping

- [`managers/SnapManager/`](https://github.com/tldraw/tldraw/tree/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/editor/managers/SnapManager): `BoundsSnaps.ts` (snap translate and resize: edges/centers and **gap snaps** for equal spacing, `getPointSnapLines`, `getGapSnapLines`), `HandleSnaps.ts` (handle to outline/vertex). Snap candidates are shapes in the viewport; threshold `snapThreshold` 8 screen px (/zoom). Each `ShapeUtil` can provide custom snap points.

### History

- [`managers/HistoryManager/HistoryManager.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/editor/managers/HistoryManager/HistoryManager.ts): listens to store changes and accumulates a **pending `RecordsDiff`**; stacks are immutable linked lists of entries `diff` or `stop` (mark). `undo()` squashes reverse diffs back to the previous mark and applies them with `store.applyDiff`; redo symmetrical. Modes: recording, recording-preserve-redo, ignore (`editor.run(fn, {history:'ignore'})` for camera/selection/presence). Intermediate drag frames squash into one entry because only the mark at pointer-down counts. Ephemeral keys are ignored on replay. Memory ∝ changes, not ∝ document size (our `History` stores full JSON snapshots).

### Store, schema, migrations

- [`packages/store/src/lib/Store.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/store/src/lib/Store.ts): a map of immutable records in atoms (`AtomMap`), `atomic()` transactions, side effects (before/after create/change/delete, used for bindings and invariants), change `source` `'user' | 'remote'`, `listen(fn, {source, scope})`, computed caches per record (`createComputedCache`), incremental queries (`StoreQueries.filterHistory`, `IncrementalSetConstructor`).
- Record scopes in [`tlschema`](https://github.com/tldraw/tldraw/tree/9d36e98007c34701cd745cf95196148a9622ff3a/packages/tlschema/src/records): `document` (shapes, bindings, pages, assets: persisted and synced), `session` (camera, instance page state: local), `presence` (cursor, selection, viewport: broadcast, not persisted).
- Shapes have `parentId` (page or shape: frames/groups) and a **fractional `index` key** for z-order and child order (no array reorders, merge-friendly).
- Migrations: versioned per record type and per shape type (`migrate.ts`, `StoreSchema.ts`, `store-migrations.ts`) with up/down so old clients can talk to new servers.

### Sync

- [`packages/sync-core/src/lib/`](https://github.com/tldraw/tldraw/tree/9d36e98007c34701cd745cf95196148a9622ff3a/packages/sync-core/src/lib): `TLSyncClient.ts` is **optimistic, server-authoritative, git-like**: local diffs go out as `push` requests (clocked), the server (`TLSyncRoom.ts`) validates, applies and broadcasts `patch` events with a document clock; on conflict the client **rebases** (undo speculative changes, apply server diff, re-apply local). Diffs are per record `put` / `patch` (nested object diff with `append` for arrays/strings) / `remove` (`diff.ts`). Tombstones with clocks for deletes; reconnect sends `lastServerClock` for an incremental catch-up. Network throttled to 1 fps solo, 30 fps collaborative (`FpsScheduler`). Protocol version 8 with explicit incompatibility reasons. Storage adapters: in-memory, SQLite (Node, Durable Objects). **Not a CRDT**: last write per property wins at the server; offline editing is limited to what rebase can reconcile.

### Telemetry

- [`managers/PerformanceManager/PerformanceManager.ts`](https://github.com/tldraw/tldraw/blob/9d36e98007c34701cd745cf95196148a9622ff3a/packages/editor/src/lib/editor/managers/PerformanceManager/PerformanceManager.ts): records frame times per interaction (`_notifyCameraOperation('panning'|'zooming')`), computes avg/median/p95/p99/fps and collects Long Animation Frame entries. A model for our own benchmark harness.

## What users love / hate

Love:
- The **feel**: smooth arrows that "move smoothly from shape to shape, no jumping" (the rebuilt arrows; [release notes Dec 2023](https://tldraw.dev/blog/whats-new-in-tldraw-december-2023)); Steve Ruiz's "Perfect Arrows" lineage ([Latent Space writeup](https://latent.space/reading/tldraw-ai-canvas/)).
- Clean, composable SDK API and a whiteboard that needs no signup (secondhand summary of r/webdev, r/reactjs and HN reactions to SDK 4.0: [doolpa review](https://doolpa.com/article/tldraw); unverified against the original threads).
- Performance work on panning/zooming large documents ([release notes April 2024](https://tldraw.dev/blog/release-notes/release-notes-20240418)).

Hate / pain points:
- **License and watermark**: production use needs a key; hobby keys keep the watermark; HN commenters ask why tldraw is "more and more centralized / requiring a special license" ([HN mirror of SDK 4.0 thread](https://frontpage-app.vercel.app/news/45293839), [license](https://tldraw.dev/legal/tldraw-license)).
- **Scale ceiling of DOM shapes**: "performance degrades significantly when rendering hundreds or thousands of … boxes … panning or zooming" ([issue #9775](https://github.com/tldraw/tldraw/issues/9775), open); handwriting lag after ~1000 strokes ([#5156](https://github.com/tldraw/tldraw/issues/5156)); default cap of 4000 shapes per page (`maxShapesPerPage`).
- **WebKit quirks**: inverted/unstable zoom speed with Safari trackpad pinch ([#4945](https://github.com/tldraw/tldraw/issues/4945)), Pencil double-tap zoom suppression not running ([#10285](https://github.com/tldraw/tldraw/issues/10285)), iPadOS detection mismatch ([#10284](https://github.com/tldraw/tldraw/issues/10284)), rotated shapes slowing zoom ([#3358](https://github.com/tldraw/tldraw/issues/3358)).
- Previously free features of tldraw.com (multi-page, link sharing) moving behind paid tiers (secondhand, doolpa).

## Lessons for UnboundSlate

Our `BoardEditor.tsx` already uses one `translate() scale()` layer and view culling, but it keeps the camera in React state (`setView` on every wheel event → full re-render of `BoardEditor` and a re-filter of `doc.nodes`), culls by **unmounting** (`shown = doc.nodes.filter(…)`), hit-tests with array scans and `elementFromPoint`, and snapshots the whole doc as JSON for undo.

1. **Take the camera out of React.** Keep `view` in a ref/store; on wheel/gesture write the layer `transform` (and background grid position) imperatively in a single rAF. Re-render React only when the *culled set* or the *debounced zoom* changes. Expected effect: pan cost drops from "re-render 2000 components" to "one style write", the largest single win; panning at 10k objects becomes compositor-bound.
2. **Queue input, flush once per frame.** Coalesce wheel/pointer/gesture events into one rAF tick (like `TickManager` + `_flushEventsForTick`). WebKit can deliver several wheel events per frame on 120 Hz trackpads; today each one calls `setView`. Expected: no double work per frame, stable frame pacing.
3. **Debounced zoom for LOD.** Introduce `efficientZoom` that updates only after ~64 ms camera idle when the board has > 500 items; all zoom-dependent rendering (our `lod` switch at 0.35, handle scale `1/k`, stroke widths, text visibility) reads it. Expected: pinch-zoom no longer re-renders anything mid-gesture; one re-render at the end.
4. **Cull with `display:none`, not unmount**, driven by one central diff (our `shown` filter remounts `BoardNode`s on every pan across a boundary). Keep selected/editing items always rendered. Add the Safari "force reflow on cull change" read if we see paint glitches. Expected: no mount/unmount spikes while panning; smoother first frames when entering dense regions. (At 10k+ items keep the hybrid plan in `canvas-rendering.md`: far-zoom items on canvas, DOM only near the viewport.)
5. **Add an incremental R-tree** (`rbush`, MIT, already the de-facto choice) updated from change diffs, used for culling, `hitNode`, `magnet`, `alignGuides` candidates and box-select. Expected: viewport query O(log n + k) instead of O(n) `filter` per frame; hit-test independent of board size.
6. **Geometric hit-testing** per item type (signed distance, broad phase from R-tree, smallest-area hollow hit, edge margin `4.5px/zoom`), replacing `document.elementFromPoint`. Needed anyway once items are drawn on canvas.
7. **Draw selection chrome on one canvas overlay**: selection boxes, handles, hover outline, connector previews, alignment guides, remote selections, batched into one `Path2D` per style. Expected: handles no longer need `scale(1/k)` DOM nodes; selecting hundreds of items costs one stroke, fixing our "selecting and dragging hundreds of nodes is slower" note in `docs/canvas.md`.
8. **Move by transform, not by re-render.** During a drag, write `transform` on the dragged items' containers and commit the doc on pointer-up (or throttle commits). Today `setDoc` maps all nodes per pointermove.
9. **Diff-based history with marks** instead of `JSON.stringify(doc)` snapshots (100 × full board at 10k items is MBs and tens of ms per step). Record per-record diffs, set a mark at gesture start, squash until the next mark; ignore camera/selection. This also becomes the op log for sync.
10. **Model connectors as bindings**: keep `fromNode/toNode/fromSide/toSide` but add a normalized anchor and "precise" flag; when a node is deleted or copied alone, bake the endpoint into a free line (tldraw's "isolate"). Index bindings by node for O(degree) updates.
11. **Elbow routing by normalized cases**: our `elbowPoints` can adopt the flip/transpose normalization so a few route families cover all 16 side pairs, plus auto edge picking (try candidate side pairs, choose shortest / fewest bends, bias against flicker). Obstacle avoidance beyond the two endpoint boxes is a separate, later step.
12. **Safari pinch done right**: listen to `gesturestart/change/end` in WKWebView, compute zoom as `zoomAtStart × e.scale` (absolute), anchor at `clientX/Y`, `preventDefault` to stop page zoom; keep `wheel+ctrlKey` for Chromium paths. Our current handler only knows `wheel` with ctrl/meta. Expected: native-feeling pinch with no drift.
13. **Frame-rate-independent inertia** for hand/space-drag release: decay `(1−f)^(dt/16.67)`; skip for trackpad wheel (macOS supplies momentum).
14. **Record scopes for later sync**: split board state into document (items, edges), session (camera, selection) and presence (cursor, selection, viewport). Use fractional index keys for z-order instead of array order. Expected: clean path to a CRDT or tldraw-style rebase sync without reworking the model.
15. **Per-interaction frame telemetry** (avg/p95/p99/LoAF) in dev builds, like `PerformanceManager`, to back the 60 fps claims in `docs/canvas.md` with numbers from the real WKWebView.

## Sources

- tldraw repository, commit 9d36e98: https://github.com/tldraw/tldraw/tree/9d36e98007c34701cd745cf95196148a9622ff3a (files linked inline above)
- tldraw SDK license: https://tldraw.dev/legal/tldraw-license ; license key: https://tldraw.dev/sdk-features/license-key ; hobby license: https://tldraw.dev/get-a-license/hobby
- tldraw editor docs (culling, camera): https://tldraw.dev/docs/editor
- What's new in tldraw, December 2023 (arrows): https://tldraw.dev/blog/whats-new-in-tldraw-december-2023
- Release notes April 18th 2024 (performance): https://tldraw.dev/blog/release-notes/release-notes-20240418
- Latent Space, tldraw AI canvas writeup: https://latent.space/reading/tldraw-ai-canvas/
- HN thread mirror on SDK 4.0: https://frontpage-app.vercel.app/news/45293839
- Secondhand community summary: https://doolpa.com/article/tldraw
- GitHub issues: https://github.com/tldraw/tldraw/issues/9775 , https://github.com/tldraw/tldraw/issues/5156 , https://github.com/tldraw/tldraw/issues/4945 , https://github.com/tldraw/tldraw/issues/3358 , https://github.com/tldraw/tldraw/issues/10285 , https://github.com/tldraw/tldraw/issues/10284
- rbush (MIT): https://github.com/mourner/rbush
- Reflow triggers (referenced by tldraw's Safari workaround): https://gist.github.com/paulirish/5d52fb081b3570c81e3a
- No studies or videos were used.
