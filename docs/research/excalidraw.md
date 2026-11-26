# Excalidraw: teardown

Studied: `excalidraw/excalidraw` at commit [`dabd83c`](https://github.com/excalidraw/excalidraw/tree/dabd83c4aa6b9e42d0dd0a42be62200eb8e3cce9) (25 Nov 2026), sparse clone of `packages/excalidraw`, `packages/element`, `packages/common` and `excalidraw-app/collab`. **License: MIT**, so the code may be adapted with attribution. Even so, this document only describes techniques; no code was copied into UnboundSlate.

Links below use `GH/<path>`, which stands for `https://github.com/excalidraw/excalidraw/blob/dabd83c4aa6b9e42d0dd0a42be62200eb8e3cce9/<path>`.

## Summary

Excalidraw is a single React class component (`App.tsx`, 11.5k lines, now split into `App.*.ts` helpers) that draws everything with **Canvas 2D** on two stacked `<canvas>` elements:

- a **static canvas** for the scene's elements, redrawn at most once per animation frame;
- an **interactive canvas** for selection, handles, snap lines, binding highlights and remote cursors.

Each element is rasterised once into its **own offscreen canvas**, cached per element object and zoom level (`elementWithCanvasCache`). A redraw is then mostly `drawImage` blits. Rough.js shapes are cached separately (`ShapeCache`). DOM is used only for what canvas cannot do: the text editor (a `<textarea>` overlay, `wysiwyg/textWysiwyg.tsx`), iframes and embeds, and frame-name labels.

The data model is a flat array of plain element objects. Each element carries `version`, `versionNonce`, `updated` and a **fractional `index`** for z-order. That model powers everything else:

- caches are keyed on the object identity plus its `version`;
- collaboration is last-writer-wins per element, with no CRDT;
- undo/redo is a stack of **property-level deltas**.

The known weak spot is scale. **Culling is a linear O(N) scan with no spatial index.** Open issues describe lag from about 4,000 to 5,000 elements ([#7280](https://github.com/excalidraw/excalidraw/issues/7280), [#7237](https://github.com/excalidraw/excalidraw/issues/7237), [#10512](https://github.com/excalidraw/excalidraw/issues/10512)). There is no momentum or inertia of its own; it relies on the OS's momentum wheel events. Zoom is clamped to 10 %–3000 %.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Drawing | Shapes | Rectangle, diamond, ellipse, line, arrow (sharp, curved, elbow), freedraw, text, image, frame, magic frame, iframe/embeddable, sticky note (new) |
| | Hand-drawn style | Rough.js with a per-element `seed`; `roughness` 0–2; fill styles (hachure, cross-hatch, solid, zigzag) |
| | Style | Stroke, background, width, dash style, opacity, roundness, font family (Excalifont, Nunito, Comic Shanns, Lilita…), arrowheads |
| | Convert | Change a shape's type in place (`convertToShape.ts`); bucket fill (`bucketFill.ts`) |
| Text | Bound text | Text inside containers and on arrows (labels, `arrowEndpointText.ts`); wrapping (`textWrapping.ts`); measured with a canvas `measureText` cache (`textMeasurements.ts`) |
| | Editing | DOM `<textarea>` placed over the canvas at the element's transform, synced back on every input |
| | Rich-ish | Headings and list markers (`heading.ts`, `listMarker.ts`): recent additions |
| Connectors | Binding | Arrows bind to shapes at a `fixedPoint` (a ratio 0–1 of width and height), with mode `orbit` (stays outside with a gap) or `inside` (goes to the exact point). Alt / Ctrl toggles the mode |
| | Elbow arrows | Orthogonal routing: a simple route of one or two corners when it fits, otherwise A* on a non-uniform grid built from padded bounding boxes. Segments can be dragged and pinned (`fixedSegments`) |
| | Flowchart | Ctrl+arrow creates a connected next node (`flowchart.ts`, `App.flowchart.ts`) |
| Arrange | Select | Click, box (contain or overlap), lasso, select within group; Ctrl-click goes deep into groups |
| | Transform | Resize with 8 handles plus rotation; shift keeps the ratio, alt resizes from the centre; multi-element resize; crop images |
| | Groups, frames | Groups are `groupIds[]` on each element (nested groups are a path). Frames clip their children and are exported as their own image |
| | Align, distribute, z-order | `align.ts`, `distribute.ts`, `zindex.ts` (array moves, then fractional indices resynced) |
| | Snapping | Object snapping to corners, centres and equal gaps of visible elements (`snapping.ts`, distance 8 px divided by the zoom); grid mode; snapping to midpoints when binding |
| Navigate | Pan, zoom | Wheel and trackpad pan; Ctrl/⌘ or pinch zooms at the pointer; Safari `gesture*` events; space-drag, middle and right drag, hand tool; zoom to fit or selection; scroll constraints with rubber-band snap-back (for embedders) |
| Collaborate | Live rooms | socket.io relay, end-to-end AES-GCM encrypted (key in the URL hash); element deltas by version; full-scene resync on an interval; volatile cursor, laser and idle broadcasts |
| | Follow mode | Follow another user's viewport |
| Present | Laser pointer | A fading trail (`laserTrails.ts`, `packages/laser-pointer`) |
| | Frames as slides | Frames are exported one by one. Real slide presentations are part of Excalidraw+, not the open-source package |
| | Zen and view mode | Hide the UI; read-only view mode |
| Content | Library | `.excalidrawlib` item sets, the public catalogue at libraries.excalidraw.com, drag to insert (`data/library.ts`) |
| | Mermaid → Excalidraw | Converts flowchart, sequence and class diagrams (`mermaid.ts`) |
| | AI | Text-to-diagram and "magic frame" wireframe-to-code, through a host-provided backend (`data/ai`) |
| History | Undo, redo | Delta-based; separate for elements and app state; remote changes are not undone |
| Files | Export, import | PNG/SVG with the scene embedded (round-trips), `.excalidraw` JSON, clipboard as JSON or SVG |

## Architecture notes

### Rendering pipeline

```mermaid
flowchart LR
  state["App state + Scene<br/>(flat element array)"] --> R["Renderer.getRenderableElements<br/>memoised on sceneNonce + viewport"]
  R -->|"visibleElements (O(N) isElementInViewport)"| SC["StaticCanvas (React.memo)<br/>renderStaticScene: throttleRAF"]
  R --> IC["InteractiveCanvas<br/>handles, selection, snaps, cursors"]
  R --> NC["NewElementCanvas<br/>the element being drawn"]
  SC --> RE["renderElement"]
  RE -->|"cached?"| EC["elementWithCanvasCache<br/>(WeakMap element → offscreen canvas @ zoom)"]
  EC --> blit["drawImage blit"]
  RE -->|"exporting / frames"| direct["drawElementOnCanvas<br/>(Rough.js ShapeCache)"]
  TXT["textarea overlay<br/>(textWysiwyg.tsx)"] -.DOM.-> user
```

- **Three canvases.** There are three canvases in `GH/packages/excalidraw/components/canvases/`: `StaticCanvas.tsx`, `InteractiveCanvas.tsx` and `NewElementCanvas.tsx`.
  - **Static canvas.** It is wrapped in `React.memo` with a custom `areEqual`. The check passes when `canvasNonce`, `scale`, `elementsMap` and `visibleElements` are unchanged and the relevant app-state fields are shallowly equal. So a cursor move, a hover or a selection change never repaints the scene.
  - **New-element canvas.** The element being drawn goes on its own canvas, so drawing a stroke does not repaint thousands of others.
  - **Interactive canvas.** It draws selection borders, transform handles, binding highlights, snap lines and remote cursors (`GH/packages/excalidraw/renderer/interactiveScene.ts`: `renderTransformHandles`, `renderSelectionBorder`, `renderSnaps`, `renderRemoteCursors`).
- **Repaint scheduling.** `renderStaticScene(config, throttle)` in `GH/packages/excalidraw/renderer/staticScene.ts` keeps one `throttleRAF` per canvas. `throttleRAF` lives in `GH/packages/common/src/utils.ts`: it keeps the last arguments, runs once in the next `requestAnimationFrame`, and offers `flush`/`cancel`. Throttling is enabled from React 18 on (`reactUtils.ts: isRenderThrottlingEnabled`). React batches every input handler (`withBatchedUpdates`), and pointer moves use `withBatchedUpdatesThrottled`, which runs once per rAF.
- **Culling** (`GH/packages/excalidraw/scene/Renderer.ts`).
  - `getVisibleCanvasElements` loops over **all** non-deleted elements and calls `isElementInViewport` (`GH/packages/element/src/sizeHelpers.ts`), a bounds-vs-viewport test in scene coordinates.
  - Bounds are cached per element `version` in `ElementBounds` (`GH/packages/element/src/bounds.ts`, a WeakMap).
  - The result is memoised on `(sceneNonce, zoom, scroll, size, editingText, newElement)`. `sceneNonce` is a random integer that `Scene.triggerUpdate()` resets on every change (`GH/packages/element/src/Scene.ts`). The memo only helps when nothing moved; every pan recomputes the O(N) scan, which is issue #10512.
  - For dragging, it re-culls only the translated elements against shifted viewports (`getVisibleElementsWithRenderOffsets`).
- **Per-element bitmap cache** (`GH/packages/element/src/renderElement.ts`).
  - `generateElementCanvas` draws one element into an offscreen canvas at `zoom × devicePixelRatio`, with padding per type (freedraw 12× stroke, arrows 40 px for arrowheads).
  - The bitmap is capped by `cappedElementCanvasSize`: at most 16,777,216 px² in area and a per-side limit, downscaled when bigger. This matters on WebKit, which has a total canvas-memory budget.
  - `generateElementWithCanvas` regenerates when the zoom, theme, DPR, environment, image crop or frame opacity changes.
  - **The zoom trick.** While a wheel or pinch zoom is running, `appState.shouldCacheIgnoreZoom = true`, so the cached bitmaps are reused and just scaled (blurry but cheap). `resetShouldCacheIgnoreZoomDebounced` (300 ms, in `App.tsx`) turns it off, and then everything is re-rasterised sharply once.
  - `canSnapElement` turns image smoothing off and rounds blits to device pixels for unrotated elements outside a zoom gesture, so there is no half-pixel tearing.
  - Mutations clear the caches: `mutateElement` calls `ShapeCache.delete(element)`, which also drops `elementWithCanvasCache` (`GH/packages/element/src/mutateElement.ts`).
- **Rough.js shape cache.** `ShapeCache` in `GH/packages/element/src/shape.ts` is a WeakMap of element → generated Rough.js drawable, plus the theme. Rough.js geometry is expensive and deterministic through `seed`.
- **Text.** It is drawn with `fillText` line by line inside the element's bitmap, so at low zoom text is just part of a small cached bitmap. Measurement uses a canvas `measureText` (`textMeasurements.ts`). Editing swaps in the DOM textarea and hides the element from the static canvas (`getRenderableElementsMap` skips `editingTextElement`).
- **Embeds.** Embeds (iframes) are DOM, positioned over the canvas, and painted last.

### Camera, wheel, trackpad

- **The model.** The camera is `scrollX`, `scrollY` and `zoom.value` in React state. Screen = (scene + scroll) × zoom.
- **Wheel routing.** `GH/packages/excalidraw/components/App.wheel.ts` (`AppWheel.handle`):
  - Ctrl/⌘+wheel zooms. A macOS trackpad pinch arrives as `ctrlKey` wheel events in Chromium **and** WebKit.
  - With a mouse, a plain wheel zooms (`appState.inputDevice`); shift pans horizontally.
  - `zoomBy` caps each wheel step at `ZOOM_STEP × 100`. It amplifies steps above 100 % by `log10(zoom)`, damped by `min(1, |Δ|/20)` for small trackpad deltas, and anchors at the pointer.
  - It computes from the *pending* state, so ticks that arrive before React flushes do not collapse into one step.
- **Safari gestures.** `onGestureStart/Change/End` in `App.tsx` fire only on Safari. They zoom by `initialScale × event.scale`, and the comment in the code says the centre is not available, so they zoom at the last pointer position. On touch devices pinch is handled from pointer events instead.
- **Drag-pan.** `App.pan.ts` applies pointer movement once per frame and has `flushMove()` so that a wheel zoom during a pan does not drift.
- **Limits and animation.** Zoom is clamped by `getNormalizedZoom` (`GH/packages/excalidraw/scene/normalize.ts`) to `MIN_ZOOM 0.1` … `MAX_ZOOM 30` (`GH/packages/common/src/constants.ts`). Animated moves (scroll to content, rubber-band snap-back at 250 ms) run through `AnimationController` (`renderer/animation.ts`, `App.viewport.ts`).
- **No inertia.** There is no custom inertia; panning momentum comes from the OS momentum phase of the wheel events.

### Hit testing and selection

- **Hit testing.** `App.getElementsAtPosition` filters all elements, first by bounds, then `hitElementItself` (`GH/packages/element/src/collision.ts`).
  - Filled shapes are tested inside; unfilled ones only on the outline, within a threshold of about 10 px divided by the zoom (`getElementHitThreshold`).
  - Frames clip hits (`isClippedByFrameAt`), and the topmost z-index wins.
  - `hitElementItself` caches the last result per element and threshold.
  - Hit tests are geometric, so there is no picking buffer and no DOM hit testing.
- **Handles.** Transform handles come from `transformHandles.ts` (sizes in screen pixels, hidden for small elements) and `resizeTest.ts` decides which handle is under the pointer. Resizing is in `resizeElements.ts`.

### Connectors

- **Binding** (`GH/packages/element/src/binding.ts`, 3.5k lines).
  - The arrow stores `startBinding`/`endBinding = { elementId, fixedPoint: [rx, ry], mode }`, and the shape stores the back-reference `boundElements: [{id, type}]`.
  - `BASE_BINDING_GAP = 5`; `maxBindingDistance_simple(zoom)` scales the bind radius with the zoom.
  - The `bindingStrategyFor…` functions decide `orbit` / `inside` / `skip` per endpoint while dragging. `reanchorBindingsToOutline` keeps bindings on the outline when shapes resize.
  - When a shape moves, `boundElementsVisitor` updates its arrows.
- **Elbow arrows** (`GH/packages/element/src/elbowArrow.ts`, 2.4k lines).
  1. `getSimpleRoute` tries one or two corners, clear of both shapes.
  2. Otherwise `generateDynamicAABBs` pads both shapes (`BASE_PADDING = 40`), and `calculateGrid` builds a **non-uniform grid from the box edges**.
  3. `astar` searches it with a `BinaryHeap` and Manhattan distance. Each bend costs `bendMultiplier³`, where `bendMultiplier` = the Manhattan distance from start to end, and reverse segments are forbidden.
  4. The path is de-duplicated, and collinear points are removed.
  - Users can drag a segment, which becomes a `fixedSegment` (`handleSegmentMove`/`Release`/`Renormalization`).
  - It routes only around the two connected shapes, not other obstacles.

### Snapping

`GH/packages/excalidraw/snapping.ts`:

- At drag start, `SnapCache` collects the reference points (corners and centres) and the visible gaps of the **visible, non-selected** elements.
- While dragging, `getPointSnaps` and `getGapSnaps` match within `8 / zoom` px, and `renderSnaps.ts` draws the guides on the interactive canvas.

### Data model, undo, collaboration

- **Elements.** They are plain objects with `id`, `version` (an integer bumped on every change), `versionNonce` (random), `updated` (a timestamp), `isDeleted` (a tombstone), and `index` (a fractional index string from `@excalidraw/fractional-indexing`; see `GH/packages/element/src/fractionalIndex.ts`). The array order is a cache of the index order. Z-order moves edit the array, then `syncInvalidIndices` gives new keys only to the elements that moved.
- **Store and deltas.**
  - `GH/packages/element/src/store.ts` takes snapshots and emits `StoreIncrement`s tagged `CaptureUpdateAction.IMMEDIATELY` (undoable), `NEVER` (remote or initial load) or `EVENTUALLY` (batched).
  - `GH/packages/element/src/delta.ts` holds `Delta<T>`, a pair of `{deleted, inserted}` partials of only the changed properties, with `ElementsDelta` and `AppStateDelta`.
  - `GH/packages/excalidraw/history.ts` keeps the undo and redo stacks of inverted deltas.
  - On undo it applies the delta **excluding `version`/`versionNonce`**, so undo is a new edit that bumps the version and syncs to peers. Remote changes enter with `NEVER`, so you never undo someone else's work, and deltas apply to the *current* state (a three-way style).
- **Reconciliation.** `GH/packages/excalidraw/data/reconcile.ts`, `shouldDiscardRemoteElement`, keeps the local element if:
  - it is currently being resized or created, or
  - `local.version > remote.version`, or
  - the versions are equal and `local.versionNonce <= remote.versionNonce` (a deterministic tie-break).

  After merging, it orders by fractional index and de-duplicates the indices.
- **Wire protocol.** `GH/excalidraw-app/collab/Portal.tsx`:
  - It broadcasts only the elements whose `version` is greater than the last broadcast version (`broadcastedElementVersions`), encrypted with a room key.
  - There is a periodic full-scene resync for messages lost along the way.
  - Cursors, laser and idle state go as *volatile* messages, which may drop.
  - Tombstoned elements are kept for a while, so deletes propagate.

### Laser and presentation

- **Laser.** `packages/laser-pointer` builds a decaying, simplified stroke polygon (`simplify.ts`, `state.ts`). `laserTrails.ts` and `animatedTrail.ts` draw it in an SVG overlay and broadcast it to collaborators.
- **Frames.** Frames are the unit for export and "slides" (Excalidraw+ presentations).

## What users love / hate

**Love**
- The hand-drawn look lowers the pressure to be perfect, there is no account and no setup, and it is fast for small diagrams. Product Hunt rates it 4.9 and G2 4.4, with praise for its free collaboration ([Product Hunt](https://www.producthunt.com/products/excalidraw/reviews), [G2](https://www.g2.com/products/excalidraw)).
- Exported PNG/SVG files embed the scene and re-open for editing. The library catalogue and Mermaid import get positive mentions. End-to-end encrypted rooms without sign-up ([One Year of Excalidraw](https://plus.excalidraw.com/blog/one-year-of-excalidraw)).

**Hate**
- **Large boards lag.** Reports describe it as "almost impossible to even scroll" at 4,000–5,000 elements, on high-end hardware too ([#7237](https://github.com/excalidraw/excalidraw/issues/7237), [#7280](https://github.com/excalidraw/excalidraw/issues/7280), [#8136](https://github.com/excalidraw/excalidraw/issues/8136), Obsidian plugin [#6474](https://github.com/excalidraw/excalidraw/issues/6474)). The root cause is named in [#10512](https://github.com/excalidraw/excalidraw/issues/10512): a full scene traversal on every viewport update.
- **Safari zoom was laggy or unresponsive** ([#2837](https://github.com/excalidraw/excalidraw/issues/2837), [#2482](https://github.com/excalidraw/excalidraw/issues/2482)). This led to the `gesture*` handlers and the bitmap-reuse-during-zoom trick.
- **Pen latency on iPad** and requests for a rasterised pencil ([#10976](https://github.com/excalidraw/excalidraw/issues/10976), [#9697](https://github.com/excalidraw/excalidraw/issues/9697)).
- **The zoom-out limit of 10 %** is too tight for overview ([#8741](https://github.com/excalidraw/excalidraw/issues/8741), [#3956](https://github.com/excalidraw/excalidraw/issues/3956)).
- **Elbow-arrow edge cases**: in groups, on duplication, on re-routing after a text change ([#9130](https://github.com/excalidraw/excalidraw/issues/9130), [#8435](https://github.com/excalidraw/excalidraw/issues/8435), [#12428](https://github.com/excalidraw/excalidraw/issues/12428)).
- **Collaboration sync errors** on slow links ([#6054](https://github.com/excalidraw/excalidraw/issues/6054), [#1310](https://github.com/excalidraw/excalidraw/issues/1310)). The informal look also does not suit formal diagrams.

## Lessons for UnboundSlate

1. **Split static and interactive layers.**
   - Render the board's items into one layer that repaints only when the items or the camera change. Put selection, handles, guides, the connect preview and cursors in a separate thin layer, and the item being drawn or dragged in a third.
   - For us this means hover, selection and guide changes stop re-rendering the `BoardNode` list. Today `setGuides` and `setSel` re-render all of `shown`.
   - Expected effect: dragging many items drops from a full React re-render to a repaint of one overlay. This targets our known "dragging hundreds is slower" limit.
2. **Rasterise each item to a bitmap cached by `(id, version, zoomBucket, dpr, theme)`.**
   - During an active zoom gesture, reuse the bitmaps scaled. Re-rasterise about 300 ms after the gesture ends.
   - Cap each bitmap's area: 16 M px², and lower on WebKit. iOS and macOS WebKit enforce a total canvas memory limit, so add an LRU budget, which Excalidraw lacks.
   - Expected effect: a far-zoom frame becomes N `drawImage` calls, which is the path to 10k items. It replaces our "plain blocks below 35 %" level of detail with something that still shows text and colour.
3. **Do better than Excalidraw at culling.**
   - Add a spatial index: RBush, or a uniform grid hash, updated on commit. Query the viewport instead of an O(N) filter.
   - Our `doc.nodes.filter(intersects(...))` on every render is the same O(N) pattern that makes Excalidraw lag at 5k (#10512).
   - Expected effect: culling cost depends on the number of visible items, not N.
4. **Keep the camera out of React's hot path; coalesce input per rAF.**
   - Accumulate wheel deltas and apply them once per `requestAnimationFrame`, like `throttleRAF`/`withBatchedUpdatesThrottled`.
   - Compute each zoom step from the pending camera, not the rendered one. Otherwise fast trackpad ticks collapse into one step.
   - Our wheel handler calls `setView` per event, and pointer-move pans call `setView`. Move the camera to a ref plus a CSS or canvas transform, and commit it to state when idle.
5. **Handle trackpad zoom in WebKit with both signals.**
   - A `ctrlKey` wheel is the pinch. Safari or WKWebView `gesturestart/change/end` give `scale`; `preventDefault` them, or the webview zooms the page. Anchor at the last pointer position.
   - Dampen small deltas (`min(1, |Δ|/20)`) and use a log-scaled step above 100 %.
   - Excalidraw has no custom inertia. For the "buttery" goal, add our own momentum only for drag-pans (hand tool or space), because trackpad wheels already carry the OS momentum. Double momentum feels wrong.
6. **Widen the zoom range.** Excalidraw's 10 % floor is a common complaint. With bitmap or LOD rendering we can allow about 2 % and still draw useful overviews.
7. **Adopt a per-item `version` + `versionNonce` + fractional `index` + tombstone `isDeleted` in the model now.**
   - Expected effect: cache invalidation for free (key on the version), deterministic last-writer-wins merging for file-based sync (`docs/sync.md`: two devices editing the same `.canvas.json`), stable z-order merges, and a clean upgrade path to Yjs or a CRDT later. The fields map onto a Y.Map per item.
   - Keep JSON Canvas compatibility by putting the extra fields in our extension properties.
8. **Replace snapshot undo with property deltas.**
   - Our `History` stores `JSON.stringify(doc)` per step: O(board size) memory and time per edit, and 100 × a 10k-item board is large.
   - Store `{deleted, inserted}` partials per changed item. On undo, apply them to the *current* doc and bump the versions. Tag changes as undoable or not, so remote and agent edits are not undone by ⌘Z.
9. **Elbow routing.**
   - Our `elbowPoints` (model.ts) is a fixed stub router. Adopt the two-stage approach: try a one- or two-corner route clear of both boxes; otherwise A* over a sparse grid built from the padded box edges, with a cubic bend penalty and no reverse moves.
   - Go one step further and add the visible obstacles (from the spatial index) to the grid. Excalidraw routes around only the two endpoints.
   - Persist user-pinned segments.
10. **Bind at a ratio, not a side.**
    - Store `fixedPoint: [rx, ry]` plus a mode (`orbit` with a gap, or `inside`), plus back-references on the target. This generalises our four-side magnetic anchors (`fromSide`/`toSide`) to any point and survives resizes.
    - Make the bind radius depend on the zoom, as `maxBindingDistance(zoom)` does.
11. **Snapping from a cache built at drag start** of visible non-selected items: points plus equal gaps, tolerance 8 px / zoom. Our `alignGuides` refilters `doc.nodes` on every move, so build the candidates once in `pointerdown`.
12. **Keep DOM only for the editing item** (the textarea overlay at the item's transform) and for embeds. This is the hybrid our rendering plan needs: the canvas paints everything, and one DOM editor appears on double-click.

## Sources

- Source code at commit `dabd83c4aa6b9e42d0dd0a42be62200eb8e3cce9`: https://github.com/excalidraw/excalidraw/tree/dabd83c4aa6b9e42d0dd0a42be62200eb8e3cce9 (files cited inline), MIT license https://github.com/excalidraw/excalidraw/blob/master/LICENSE
- Issues: https://github.com/excalidraw/excalidraw/issues/10512 · /7280 · /7237 · /8136 · /6474 · /2837 · /2482 · /10976 · /9697 · /8741 · /3956 · /9130 · /8435 · /12428 · /6054 · /1310 (all under https://github.com/excalidraw/excalidraw/issues/)
- Product Hunt reviews: https://www.producthunt.com/products/excalidraw/reviews
- G2: https://www.g2.com/products/excalidraw
- Excalidraw blog, One Year of Excalidraw: https://plus.excalidraw.com/blog/one-year-of-excalidraw · Excalidraw in 2024: https://plus.excalidraw.com/blog/excalidraw-in-2024
- No videos or studies were used.
