# AFFiNE Edgeless (BlockSuite gfx): teardown

Status: 26 Nov 2026. Source read at AFFiNE commit [`a580c92`](https://github.com/toeverything/AFFiNE/tree/a580c92f7284779a65eea282649c86e7d0b75f7d) (BlockSuite now lives inside the AFFiNE monorepo under `blocksuite/`). Links below point to that commit.

**License.** The repository root [`LICENSE`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/LICENSE) says everything outside `packages/backend` and `packages/common/native` is MIT ([`LICENSE-MIT`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/LICENSE-MIT), © TOEVERYTHING PTE. LTD.). All of `blocksuite/` is therefore MIT: we may learn from it and, with attribution, even reuse code. We still only take ideas; nothing was copied into UnboundSlate.

## Summary

AFFiNE's "Edgeless" mode is the whiteboard face of a block editor. Its architecture is the closest relative of UnboundSlate's board among the big open-source tools, because it also mixes rich DOM content (notes with a full text editor, embeds, images) with lightweight drawn elements:

- **Two kinds of objects.** *Blocks* (notes, frames, images, embeds, edgeless text) are real DOM (Lit web components) positioned with CSS transforms. *Primitive elements* (shapes, connectors, brush/highlighter strokes, text, groups, mindmaps) are drawn on `<canvas>` with Canvas 2D (plus rough.js for the hand-drawn look). An optional `DomRenderer` can draw primitives as DOM instead (feature flag).
- **Layering by z-order runs.** A layer manager splits the fractional-index z-order into alternating runs of "block" and "canvas" layers; each canvas run gets its own stacking `<canvas>` placed between DOM blocks, so z-order is exact without putting everything in one medium.
- **Spatial index:** a uniform hash grid with 3000-unit cells, not an R-tree.
- **Viewport-driven mounting:** blocks outside the viewport become `block-idle` (`visibility:hidden`, `contain`), and a throttled refresh only re-runs when the view moved ≥ 18 px, zoom changed, or 120 ms passed.
- **WKWebView survival mode.** The code contains a large body of hard-won WebKit lessons (iOS app): container-level transform during gestures, pure `translate()` for pans, DPR caps at low zoom, overscan limits, chunked block activation after a gesture. This is directly relevant to our Tauri/WebKit target.
- **Turbo renderer (experimental):** DOM blocks are laid out once on the main thread (text line rects via `Range.getClientRects`), the layout tree is posted to a Web Worker that paints it into an `OffscreenCanvas` and transfers back an `ImageBitmap`, which replaces the DOM while zooming.
- **Data model:** everything is Yjs. Each block is a `Y.Map` with `sys:*`/`prop:*` keys; all canvas elements live in one `Y.Map<Y.Map>` on the surface block. Undo is `Y.UndoManager` limited to local origins. Derived data (connector paths, bounds) is `@local` and never synced. During drags props are *stashed* locally and only written to Yjs at drag end.
- **Connectors:** bindings `{id, position:[rx,ry]}` relative to the target's bound; three modes (straight, curve, orthogonal). Orthogonal routing = A\* over a sparse candidate-point graph with priority (fewest bends → point priority → Manhattan length).
- **Mindmap:** a tree stored as `Y.Map<{index, parent, collapsed}>` plus a simple deterministic two-pass layout (subtree sizes, then positions), left/right/balanced.
- **Presentation:** frames carry a `presentationIndex` (fractional index); "Present" walks frames with arrow keys in fit/fill mode with real browser fullscreen.

The weakness users report is scale: thousands of images or heavy boards freeze or crash the app, and the WebKit/iOS path needed months of defensive tuning.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Canvas | Infinite canvas | Zoom 0.1–6.0 (`ZOOM_MIN/MAX`), zoom step 0.25, fit-to-screen padding 100 px, background dot grid whose gap depends on zoom. |
| | Pan / zoom | Two-finger scroll pans; pinch (`ctrlKey` wheel) or optional "scroll zooms" setting zooms at the pointer; Shift+wheel horizontal scroll when no native deltaX; touch pinch via pointer events; smooth programmatic zoom/translate (10 rAF steps). No own inertia (relies on OS momentum wheel events). |
| | Page ↔ Edgeless | The same doc shows as a linear page or as a canvas; notes are the page's blocks placed on the canvas. |
| Content | Notes | Full rich-text block editor inside a card on the canvas, can be hidden from page mode. |
| | Shapes | Rect, ellipse, diamond, triangle, rounded rect; fill, stroke, stroke style, "rough" hand-drawn style; text inside shapes (canvas-wrapped). |
| | Text, edgeless text | Canvas text element plus a DOM "edgeless text" block. |
| | Brush, highlighter | Freehand strokes drawn on canvas; eraser. |
| | Images, embeds, attachments | DOM blocks (YouTube, Figma, links, linked docs, synced docs). |
| | Frames | Container blocks with title, membership by `childElementIds`, used for presentation. |
| | Groups | Primitive group element with `children: Y.Map`. |
| Connectors | Modes | Straight, curve (Bezier), orthogonal (elbow). |
| | Binding | Source/target bound to element id + relative position, or a free point; anchors on side midpoints plus nearest-point binding. |
| | Labels | Text label on the connector with `labelXYWH`, distance along path, editor overlay. |
| | Endpoints | Arrow, triangle, circle, diamond, none per end. |
| Mindmap | Creation | Mindmap tool with styles; Tab/Enter create child/sibling. |
| | Layout | Auto-layout right, left, balanced; collapse/expand; drag nodes to re-parent with an indicator overlay. |
| | Import | Markdown/outline import into a mindmap. |
| Editing | Selection | Click, marquee, Shift add; remote selections and cursors of collaborators. |
| | Transform | Move, resize, rotate via an interactivity manager with extensions per element type. |
| | Snapping | Alignment snapping (8 px screen threshold) to edges and centres of nearby elements plus equal-distribution guides, with an adaptive cooldown. |
| | Arrange | Align, distribute, auto-align, z-order (front/forward/backward/back), lock. |
| | Clipboard | Copy/paste within and across docs, with id regeneration. |
| Templates | Template panel | Categories of templates and stickers; inserted through a job with middlewares (regenerate ids, move to insert place, regenerate z-indices). |
| Presentation | Present | Frame navigator, fit/fill mode, fullscreen, frame order menu, hide toolbars. |
| Collaboration | Real-time | Yjs CRDT over AFFiNE Cloud or self-hosted server; awareness for cursors and selections; local-first storage. |
| Export | Image/PDF | Export manager renders by bound (`getCanvasByBound`). |

## Architecture notes

### Rendering pipeline

```mermaid
flowchart TB
    subgraph Model["Yjs doc"]
        blocks["blocks (Y.Map each)<br/>notes, frames, images"]
        surf["surface.elements<br/>Y.Map&lt;Y.Map&gt;: shapes, connectors, brush"]
    end
    Model --> grid["GridManager<br/>hash grid, 3000-unit cells"]
    Model --> layer["LayerManager<br/>fractional index → runs of block / canvas layers"]
    layer --> dom["gfx-viewport (DOM)<br/>blocks: active / idle / survival"]
    layer --> cr["CanvasRenderer<br/>main canvas + one stacking canvas per canvas layer"]
    grid --> cr
    grid --> dom
    vp["Viewport<br/>zoom, center, panning$, zooming$"] --> dom & cr
    turbo["Turbo renderer (flag)<br/>layout on main thread → worker paints OffscreenCanvas → ImageBitmap"] -.-> dom
```

- **Canvas renderer** — [`blocksuite/affine/blocks/surface/src/renderer/canvas-renderer.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/blocks/surface/src/renderer/canvas-renderer.ts). One main canvas plus a pool of *stacking canvases*, one per canvas layer that lies between DOM blocks. `_render()` repaints only dirty stacking canvases (`_dirtyStackingCanvasIndexes`) or everything on a full render; each canvas is sized to the layer's content bound ∩ overscan viewport (`_getLayerRenderBound`), not to the whole screen, which saves memory. `_renderByBound()` asks the grid for candidates in the cull bound, checks `getBoundWithRotation` again, and calls a per-type renderer registered via DI (`ElementRendererIdentifier(type)`). Refreshes are coalesced into one rAF (`_refreshRafId`, `requestConnectedFrame`). Debug metrics (render count, duration, canvas memory in bytes) are built in.
- **Placeholder LOD while zooming.** `usePlaceholder` draws every element as a flat filled rect (`resolveSurfacePlaceholderColor`) instead of its real path; turned on while zooming when the turbo flag is on, and always on iOS at zoom ≤ 0.5 during a gesture (`shouldRenderCanvasPlaceholders`). Elements with `forceFullRender` are exempt.
- **DPR budget.** `getEffectiveDpr(zoom)` in [`blocksuite/framework/std/src/gfx/viewport.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/viewport.ts) caps the backing-store device-pixel-ratio per zoom band (`CANVAS_DPR_CAP_BY_ZOOM`); far out, content is tiny, so a 2× retina canvas is wasted memory. Canvases are only resized when the effective DPR band changes (`shouldSyncCanvasBudgetOnViewportUpdate`).
- **DOM renderer (flag `enable_dom_renderer`)** — [`renderer/dom-renderer.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/blocks/surface/src/renderer/dom-renderer.ts): renders primitives as absolutely positioned DOM with incremental update state (`dirtyElementIds`, `pendingUpdates`, `viewportDirty`), placeholders during gestures. Shows they are still experimenting with DOM vs canvas for primitives; bugs like misplaced connector labels ([#15777](https://github.com/toeverything/AFFiNE/issues/15777)) follow.
- **Viewport element and block states** — [`blocksuite/framework/std/src/gfx/viewport-element.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/viewport-element.ts). Each block view has `transformState$ ∈ {active, idle, survival}`; CSS classes `.block-idle` (`visibility:hidden; pointer-events:none; contain:size layout style; will-change:transform`), `.block-active`, `.block-survival` (visible, no input). Off-screen blocks stay mounted but hidden (cheap to re-show, keeps editor state); on iOS idle blocks are additionally *parked* (detached into a `DocumentFragment` with a comment placeholder). `_refreshViewportByViewportUpdate` only refreshes when zoom changed, the centre moved ≥ `VIEWPORT_REFRESH_PIXEL_THRESHOLD` (18 px) or `VIEWPORT_REFRESH_MAX_INTERVAL` (120 ms) passed, with a trailing refresh.
- **Gesture-time container transform (mobile, `SKIP_REFRESH_DURING_GESTURE`).** Instead of moving N blocks per frame, the whole `<gfx-viewport>` gets *one* CSS transform relative to the gesture start (`dx = tx − s·tx0`), written once per rAF; after the gesture (`panning$`/`zooming$` debounced 200 ms) a delayed refresh (800 ms) removes it and re-activates blocks in chunks across frames. Comments in the code record that a transform containing `scale()` keeps WebKit on the "non-trivial transform" path and re-rasterizes the container, so pure pans emit only `translate()`; and that `will-change: transform` on 100+ hidden blocks made WKWebView promote each to its own compositing layer and stall ~100 ms, killing the web-content process.
- **Turbo renderer** — [`blocksuite/affine/gfx/turbo-renderer/src/turbo-renderer.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/turbo-renderer/src/turbo-renderer.ts), [`painter/painter.worker.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/turbo-renderer/src/painter/painter.worker.ts), [`text-utils.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/turbo-renderer/src/text-utils.ts). State machine `inactive → pending → zooming → ready`. Below `zoomThreshold` (1.0) and while zooming it shows a cached `ImageBitmap` of all viewport blocks (or placeholders) instead of the DOM. Layout: per block type a *layout handler* extracts geometry; text uses `Intl.Segmenter` words + `Range.getClientRects()` to get line rects. The worker owns an `OffscreenCanvas`, a per-type *painter* draws the tree, and the bitmap is transferred with a `layoutVersion` so outdated bitmaps are dropped. Off by default (`enableBitmapRendering: false`, flag `enable_turbo_renderer`).
- **Canvas text** — shape text is wrapped with canvas metrics (`wrapTextDeltas`, `wrapText` in [`blocksuite/affine/gfx/text/src/element-renderer/utils.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/text/src/element-renderer/utils.ts)) with per-font metric and char-width caches, then `fillText` each line ([`gfx/shape/src/element-renderer/shape/index.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/shape/src/element-renderer/shape/index.ts)). There is no per-element bitmap cache; at low zoom the placeholder mode replaces text altogether.
- **rAF coalescer** — [`raf-coalescer.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/raf-coalescer.ts): keep only the latest payload, apply once per frame. **Perf marks** — [`perf.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/perf.ts): `measureOperation(name, fn)` wraps operations in `performance.mark/measure` so they show in Web Inspector timelines.

### Spatial index and hit-testing

- **Grid** — [`blocksuite/framework/std/src/gfx/grid.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/grid.ts). `DEFAULT_GRID_SIZE = 3000` model units; `Map<"row|col", Set<element>>` plus a reverse `element → Set<cell>` map for O(cells) updates; a second grid for "external bounds" (e.g. connector labels outside the element). `search(bound, {filter, strict, useSet})` collects candidates and sorts them by z-order (`compare`). Updates are driven by model change events, only when the bound actually changed (`boundHasChanged`).
- **Hit-testing** — `GfxController.getElementByPoint` in [`controller.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/controller.ts): query the grid with a small box (`hitThreshold` 10, response padding), filter by `element.includesPoint()` (per-type geometry: polylines for connectors, bounds for shapes, `responseBound` with padding), sort by layer order, take the last (topmost). Purely geometric, no DOM `elementFromPoint`.

### Layers and z-order

- [`blocksuite/framework/std/src/gfx/layer.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/layer.ts): every block and element has a fractional index (`fractional-indexing` `generateKeyBetween`). The manager sorts all and cuts them into alternating `BlockLayer` / `CanvasLayer` runs, each with a CSS `zIndex` base. A canvas layer becomes one stacking canvas; a block layer's blocks get `zIndex + position`. Reordering only writes one key (CRDT-friendly; concurrent reorders do not conflict).

### Interaction, selection, snapping

- Interactivity manager [`interactivity/manager.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/interactivity/manager.ts) with per-type extensions (drag, resize, rotate); resize logic in [`interactivity/resize/manager.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/interactivity/resize/manager.ts).
- **Stash/pop:** at drag start `model.stash('xywh')` keeps the prop in a local map so every pointermove changes only local state (rendering reads the stashed value); at drag end `model.pop('xywh')` writes the final value once into the `Y.Map` ([`model/surface/element-model.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/model/surface/element-model.ts)). One undo step, one network update per drag.
- Selection [`selection.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/selection.ts) keeps local surface selections and remote ones per awareness client id (`_remoteSurfaceSelectionsMap`, `_remoteCursorSelectionMap`).
- Snapping [`blocksuite/affine/gfx/pointer/src/snap/snap-overlay.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/pointer/src/snap/snap-overlay.ts): `ALIGN_THRESHOLD = 8 / zoom`, alignment to edges and centres, equal-distribution lines; the distribution search is throttled by an `AdaptiveCooldownController` because it is O(n²).
- Wheel/pinch: [`blocksuite/affine/blocks/root/src/edgeless/edgeless-root-block.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/blocks/root/src/edgeless/edgeless-root-block.ts) `_initWheelEvent`: `isTouchPadPinchEvent(e)` (ctrlKey wheel) or "scroll zoom" setting → `normalizeWheelDeltaY` ([`surface/src/utils/index.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/blocks/surface/src/utils/index.ts): clamp delta, larger steps when zoomed > 100 %, damped for small trackpad deltas); else pan by `delta / zoom`. Touch pinch through the event dispatcher's `pinch` event ([`framework/std/src/event/control/pointer.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/event/control/pointer.ts)).

### Connectors

- Model [`blocksuite/affine/model/src/elements/connector/connector.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/model/src/elements/connector/connector.ts): `source`/`target: {id?, position?}` — with `id`, `position` is relative (0..1) inside the target's bound; without `id` it is an absolute point. `mode`, endpoint styles, label fields are `@field` (synced); `path`, `absolutePath`, `xywh`, `rotate` are `@local` (derived, never synced).
- Watcher [`connector-watcher.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/connector/src/connector-watcher.ts) recomputes paths when a bound element's `xywh`/`rotate` changes.
- Router [`connector-manager.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/connector/src/connector-manager.ts) `generateOrthogonalConnectorPath`: expand start/end bounds by an offset, short-circuit to a direct path when they overlap, build candidate points (`computePoints`: bound midpoints, outer points, gap midpoints between the two boxes, line intersections), then [`a-star.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/blocks/surface/src/utils/a-star.ts) over a [`graph.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/blocks/surface/src/utils/graph.ts) of those points, avoiding the two element boxes only (not other obstacles); priority = (bend count, point priority, Manhattan distance); `mergePath` removes collinear points. Curve mode builds a Bezier from the anchor directions.

### Mindmap auto-layout

- [`blocksuite/affine/gfx/mindmap/src/view/layout.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/mindmap/src/view/layout.ts): pass 1 `calculateNodeSize` computes each subtree's bounding size bottom-up (vertical spacing 45, horizontal 110, first level 200); pass 2 `layoutTree` places children top-down centred on the parent, writing `xywh` only when changed. Balanced layout splits root children left/right. Model [`elements/mindmap/mindmap.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/model/src/elements/mindmap/mindmap.ts): `children: Y.Map<{index, parent, collapsed}>` — a flat parent-pointer map, so concurrent edits merge per node.

### Data model, sync, undo

- Store [`blocksuite/framework/store/src/model/block/flat-sync-controller.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/store/src/model/block/flat-sync-controller.ts): each block is a `Y.Map` with keys `sys:id`, `sys:flavour`, `sys:children` (`Y.Array`), `sys:version`, `prop:<name>`.
- Surface [`blocksuite/framework/std/src/gfx/model/surface/surface-model.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/std/src/gfx/model/surface/surface-model.ts): `elements: Y.Map<Y.Map>`; observes the map and emits `elementAdded/Removed/Updated` with `transaction.local`; inserts and deletes run in `store.transact`.
- Element props via decorators `@field` (Yjs-backed), `@local` (in-memory), `@derive`, `@watch`, `@convert`.
- Undo [`extension/history/history-extension.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/framework/store/src/extension/history/history-extension.ts): `new Y.UndoManager([yBlocks], {trackedOrigins: new Set([clientID])})` — only local changes are undoable; `store.captureSync()` calls `stopCapturing()` to cut an undo step explicitly.

### Templates and presentation

- Templates [`blocksuite/affine/gfx/template/src/services/template.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/template/src/services/template.ts) and [`template-middlewares.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/gfx/template/src/services/template-middlewares.ts): a template is a doc snapshot; insertion runs a job with middlewares `replaceIdMiddleware` (new ids, rewrite references incl. connector `source.id`), `createInsertPlaceMiddleware` (offset everything to the target bound), `createRegenerateIndexMiddleware` (new fractional indices above existing content), `createStickerMiddleware`.
- Presentation [`blocksuite/affine/blocks/frame/src/edgeless-toolbar/presentation-toolbar.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/blocks/frame/src/edgeless-toolbar/presentation-toolbar.ts): frames sorted by `presentationIndex` (fractional, [`frame-model.ts`](https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/blocksuite/affine/model/src/blocks/frame/frame-model.ts)); `_moveToCurrentFrame` → `viewport.setViewportByBound(bound)` in fit or fill mode; `requestFullscreen`, `fullscreenchange` listener, arrow keys, re-fit 400 ms after entering fullscreen.

## What users love / hate

Love:
- One tool for docs and whiteboard; the page ↔ edgeless switch on the same content is the signature feature ([AFFiNE blog](https://affine.pro/blog/why-you-should-try-affine-whiteboard-edgeless-mode); HN comment calling it the closest open-source answer when looking for a self-hosted Miro-like board, [HN 43383143](https://news.ycombinator.com/item?id=43383143)).
- Open source, local-first and self-hostable, real-time multi-user editing ([HN BlockSuite launch](https://news.ycombinator.com/item?id=36505318); user comment "I am in love with this project" in [#14336](https://github.com/toeverything/AFFiNE/issues/14336)).

Hate:
- **Scale.** "Edgeless board lagging when 3000 pictures involved": an inspiration board of ~3,000 images in 20 frames freezes in a loop when deleting or duplicating frames; the team pointed to performance work in 0.26.3, a duplicate of a 50-image frame still took minutes ([#14433](https://github.com/toeverything/AFFiNE/issues/14433)). Their own docs advise "use frames to organize large canvases… minimize embedded databases for better performance" ([AFFiNE docs on Mintlify](https://www.mintlify.com/toeverything/AFFiNE/features/whiteboard)).
- **Crashes** while scrolling with a trackpad and switching pen/pointer ([#15178](https://github.com/toeverything/AFFiNE/issues/15178)); the source itself documents WKWebView web-content process terminations on iOS during pan/zoom (comments in `viewport-element.ts`, `viewport.ts`).
- **Input settings:** mouse vs trackpad zoom behaviour cannot be set separately ([#14336](https://github.com/toeverything/AFFiNE/issues/14336), older [#2173](https://github.com/toeverything/AFFiNE/issues/2173)); pinch once zoomed the toolbar instead of the canvas ([#5293](https://github.com/toeverything/AFFiNE/issues/5293)).
- **Connectors snap only to side midpoints** — users annotating screenshots want a modifier to attach anywhere, citing Excalidraw as the model ([#7315](https://github.com/toeverything/AFFiNE/issues/7315), [#15070](https://github.com/toeverything/AFFiNE/issues/15070)); connector labels misplaced with the DOM renderer ([#15777](https://github.com/toeverything/AFFiNE/issues/15777)).
- **Browser support:** at launch BlockSuite was "currently targeted for Chrome", Firefox broke, which is why AFFiNE moved to desktop clients ([HN 36517724](https://news.ycombinator.com/item?id=36517724), [HN 36507513](https://news.ycombinator.com/item?id=36507513)).
- Long notes are awkward to edit on the canvas; users switch to page mode ([GitHub discussion #6989](https://github.com/toeverything/AFFiNE/discussions/6989)).

No Reddit threads with substantive edgeless-performance discussion were found in this pass.

## Lessons for UnboundSlate

1. **Adopt the block/primitive split.** Keep stickies with editable text, live cards, tables and images as DOM, but draw connectors, ink, lines, frames' borders and simple shapes on canvas (as AFFiNE draws connectors, brush and shapes). *Effect:* our SVG edge layer (2,950 `<path>`s plus `foreignObject` labels re-rendered by React) becomes one Canvas 2D draw per dirty layer; connector-heavy boards stop dominating frame time.
2. **Exact z-order with stacking canvases via fractional indices.** Replace array order in `doc.nodes` with a fractional `z` key per item; cut the sorted list into runs of DOM and canvas items and give each canvas run its own canvas sized to its content ∩ viewport. *Effect:* hybrid rendering without z-order bugs, cheap reorders, and CRDT-safe concurrent "bring to front".
3. **One container transform during gestures, pure `translate()` for pans.** We already set one `translate(...) scale(...)` on the world div, but we re-render React (and re-filter `shown`) on every `setView`. During a gesture write the transform directly to the DOM in a rAF (no React state), emit `translate()` only when the scale is unchanged, and re-cull/re-render only when the view moved ≥ ~18 px, zoom changed, or 120 ms passed, plus a trailing refresh. *Effect:* pan cost becomes O(1) per frame instead of O(visible nodes); avoids WebKit's re-rasterization path for scale transforms.
4. **Do not put `will-change: transform` on many elements in WKWebView**; prefer hiding off-screen DOM with `visibility:hidden; contain: size layout style` (cheap to re-show) and only detach (park) beyond a budget. *Effect:* no layer explosion, fewer compositor stalls; this is evidence from production iOS crashes, the same engine we ship.
5. **Placeholder LOD with explicit thresholds, and a DPR cap at low zoom.** Our LOD (`k < 0.35 && > 400 nodes` → blocks) is right in spirit; extend it: placeholders also *while zooming*, canvas backing store at DPR 1 below ~0.5 zoom, and `forceFullRender` for the selected/editing item. *Effect:* lower GPU memory and constant paint cost at far zoom.
6. **A spatial index, kept incrementally.** AFFiNE's uniform grid (3000-unit cells, element→cells reverse map, update only when the bound changed) is simpler than RBush and good enough for evenly spread boards; use it (or RBush) for culling, hit-testing, marquee selection, magnet targets and snapping candidates instead of `doc.nodes.filter(...)` over all nodes. *Effect:* `hitNode`, `magnet`, alignment guides and culling go from O(n) per pointer move to O(k).
7. **Geometric hit-testing instead of `elementFromPoint`.** Query the index with a small screen-constant tolerance box (10 px / zoom), test per-type geometry, sort by z. *Effect:* works for canvas-drawn items and is independent of DOM structure.
8. **Stash during drags, commit once.** Keep move/resize/rotate in a transient local overlay (our `setDoc` per pointermove re-creates the whole nodes array), write to the document once at pointer-up. *Effect:* fewer React renders per drag, one history step, and later one CRDT update per drag instead of 60/s.
9. **Synced vs local fields.** Connector paths, bounds and label positions are derived and must never be stored or synced; store only bindings `{nodeId, side or relative point}`. Allow a modifier to bind to any interior point (the most-requested connector feature). *Effect:* smaller CRDT updates, no conflicting path data, better annotation use.
10. **Orthogonal routing via A\* on a sparse candidate graph**, priority bends → length; start with the two endpoint boxes as obstacles like AFFiNE, later add nearby obstacles from the spatial index. *Effect:* cleaner elbow connectors than our fixed `elbowPoints` stub routing at modest cost.
11. **Mindmap layout as two passes over a parent-pointer map** (`{parent, index, collapsed}` per node). *Effect:* deterministic auto-layout and per-node CRDT merges; fits our mindmap shortcuts.
12. **For CRDT later:** one `Y.Map` per item inside a `Y.Map` keyed by id, `Y.UndoManager` with `trackedOrigins = local client`, explicit `stopCapturing()` at gesture boundaries. *Effect:* collaborative undo that never undoes other people's work; maps onto our current JSON Canvas node list one-to-one.
13. **Turbo/bitmap idea, carefully:** a worker-painted bitmap of DOM cards for zoom gestures is attractive but AFFiNE still ships it off by default. Prefer a simpler variant first: cache a per-card bitmap (canvas text rendering of sticky text) for far zoom. *Effect:* readable cards at low zoom without the DOM; avoid the complexity until measured.
14. **Build metrics into the renderer** (render count, last/max duration, canvas memory) and wrap hot operations in `performance.mark/measure`. *Effect:* our benchmark can read them from the page in WKWebView instead of guessing.
15. **Templates as snapshots plus an insert pipeline** (regenerate ids incl. connector references, offset to insert point, new z keys above existing content). *Effect:* safe repeated insertion; our `insertTemplate` should follow the same steps.

## Sources

- AFFiNE source at commit a580c92: https://github.com/toeverything/AFFiNE/tree/a580c92f7284779a65eea282649c86e7d0b75f7d (files linked above); license: https://github.com/toeverything/AFFiNE/blob/a580c92f7284779a65eea282649c86e7d0b75f7d/LICENSE
- GitHub issues: #14433 https://github.com/toeverything/AFFiNE/issues/14433 · #15178 https://github.com/toeverything/AFFiNE/issues/15178 · #14336 https://github.com/toeverything/AFFiNE/issues/14336 · #2173 https://github.com/toeverything/AFFiNE/issues/2173 · #5293 https://github.com/toeverything/AFFiNE/issues/5293 · #7315 https://github.com/toeverything/AFFiNE/issues/7315 · #15070 https://github.com/toeverything/AFFiNE/issues/15070 · #15777 https://github.com/toeverything/AFFiNE/issues/15777 · discussion #6989 https://github.com/toeverything/AFFiNE/discussions/6989
- Hacker News: BlockSuite launch thread https://news.ycombinator.com/item?id=36505318 (comments 36517724, 36507513); https://news.ycombinator.com/item?id=43383143
- AFFiNE blog, edgeless mode: https://affine.pro/blog/why-you-should-try-affine-whiteboard-edgeless-mode
- AFFiNE whiteboard docs (performance tips): https://www.mintlify.com/toeverything/AFFiNE/features/whiteboard
- fractional-indexing (used by the layer manager): https://github.com/rocicorp/fractional-indexing
- Yjs `UndoManager` docs: https://docs.yjs.dev/api/undo-manager
- No studies or videos were used.
