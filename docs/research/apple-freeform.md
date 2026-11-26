# Teardown: Apple Freeform

Status: 26 November 2026. Freeform is closed source, so this teardown covers features and user feedback only. It draws on Apple's support guide (macOS 27 version), Apple Newsroom posts, and reviews and forum threads. Anything said about the implementation is marked as **inference**.

## Summary

Freeform is Apple's free infinite whiteboard. It launched in December 2022 with iOS 16.2, iPadOS 16.2 and macOS 13.1, and runs on iPhone, iPad, Mac and visionOS. Its strengths are what Apple controls end to end:

- native rendering that makes pan and zoom feel smooth,
- Apple Pencil ink on iPad,
- iCloud collaboration built into Messages and FaceTime,
- a large shape library (700+ shapes, now grown into the Content Hub).

Diagramming is deliberately simple. There are connectors with four magnetic points (more points per line since iOS 18) and a "drag an arrow out, pick the next shape" flow. There is no auto-layout, routing is basic, and there are no templates in the Miro or Mural sense. Presenting goes through **Scenes** (iOS 18 / macOS 15): saved viewports you step through.

The main criticisms:

- It is Apple-only.
- Drawing was missing on Mac until macOS 27.
- Folders were missing until the September 2026 update.
- Its connectors and diagrams are "too basic".
- There are reports of crashes and slowdowns on heavy boards.
- Users don't know where their data lives, because it is iCloud only with no visible file.

For UnboundSlate the lesson is the *feel* (inertia, pinch, instant response) and a few low-cost interaction patterns: connector-to-new-shape, scenes as named viewports, and follow-along. It is not a source of architecture.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Content | Sticky notes, text, shapes, lines, arrows | Shape library with categories and search; 700+ shapes at launch (Apple Newsroom 2022). Parametric shapes: star points (5 → 20-point starburst), corner rounding of squares. |
| | Content Hub | Apple-curated photos, graphics, backgrounds and illustrations (premium, part of Apple Creator Studio since iOS 26.4). AI image generation, crop suggestions and upscaling (iOS 26.4). Shape generation announced for iOS/macOS 27. |
| | Tables | Simple tables on the board. |
| | Media and files | Images, scans (Continuity Camera), video, audio, PDFs and other files as previews, links with rich web previews, items dragged in from other apps, alt descriptions. |
| | Drawing | Pencil and finger drawing on iPad/iPhone with several brush styles. Drawing on Mac announced for macOS 27 (Apple Newsroom, June 2026). |
| Handwriting (iOS 18) | Ink intelligence | Search handwritten text, tap handwritten dates, times, phone numbers and addresses, copy as text, translate, straighten, Math results (solve "=" equations), lasso filter "Drawings only". |
| Diagram | Connectors ("Show Connectors" mode) | Toggle with View → Show Connectors. A selected item shows four arrows. Dragging an arrow onto empty space opens the shape library and places the chosen shape plus a line. Dragging onto an item connects the two. Holding the arrow previews a duplicate and places it on release. Connection points sit at the centre, top, bottom and sides ("a filled circle appears when a connection is possible"). Since iOS 18 a line can attach at multiple points. Two selected items → "Add Connection Line". |
| | Line styles | Lines and arrows with format options in the inspector. The diagram guide does not describe line types or any routing around obstacles (not verified further). |
| | Auto-layout | None. |
| Layout | Move, resize, rotate, arrange, lock, group | ⌥⌘G group; ⌘L lock; ⌥-arrow duplicates in that direction. |
| | Alignment guides | Centre, edge and spacing guides. Since iOS 18 they can be set per board, plus snap to grid. |
| Navigate | Gestures | Pinch to zoom, two-finger scroll to pan, Space-drag to pan, ⌥⌘-scroll to zoom, ⌘+/⌘−, Tab to move between items. |
| | Search | Search across boards and inside a board, including handwriting. |
| Present | Scenes | Frame a view → Scene Navigator → Add Scene. Scenes can be renamed, replaced (re-captured), deleted and reordered by drag, and stepped through with Back/Forward. You can print scenes or export them as PDF. Framing depends on the capturing device (print can use "Capturing Device"). Scenes are shared with collaborators. |
| | Follow along | Follow a participant while they navigate or present. Your own edit or zoom stops following; resume or stop from the top right. |
| Collaborate | iCloud sharing | Share by link or Messages with view/edit permission, up to 100 collaborators per board, participant cursors with colour bars, Messages shows who changed the board, FaceTime from the Collaborate panel. "Send Copy" shares an independent duplicate (30-day iCloud link). |
| Organize | Boards list | Recent, Shared, Favorites; folders (shared folders too) since the September 2026 update; recently deleted. |
| | Appearance | Grid or dot background; boards follow Dark Mode automatically (September 2026). |
| Export | PDF | Whole board, or scenes as PDF pages; print. No open file format. |
| Platform | visionOS 27 | Pull board items, including 3D models, out into the room. |

## Architecture notes (inference; no source available)

- **Rendering.** Freeform is a native UIKit/AppKit app (Mac Catalyst-style UI). Almost certainly it renders with Core Animation layers and PencilKit for ink, and relies on tiled, GPU-composited layers. That is why its pan and pinch feel "stick to the finger": scroll and zoom physics come from the system (UIScrollView-like deceleration and rubber-banding). A web canvas has to recreate that inertia itself.
- **Ink.** It uses PencilKit (`PKCanvasView`), so prediction, palm rejection and low-latency strokes come from the OS.
- **Sync.** It uses CloudKit sharing (`CKShare`), the same collaboration UI as Notes and Pages. The merge model is not published. The Apple community threads about "handwriting incomplete on another device" suggest sync at stroke or object granularity, with occasional lag.
- **Takeaway:** none of this transfers to a WebKit webview directly. The parts we can copy are the *behaviours*: momentum, rubber-band zoom limits, and gestures mapped to the trackpad the way macOS users expect.

## What users love / hate

**Love**

- It is free, preinstalled and syncs everywhere. Teachers report that real-time work with students "runs/sync perfectly" across 48 boards, some around 50 MB, on a 2018 iPad Pro (MacPowerUsers thread).
- Apple Pencil support "works great" (App Store reviews).
- Users value automatic link previews and the free layout: "gives me a free page to move everything around" (MacPowerUsers).
- Reviewers called Scenes and the iOS 18 handwriting features a big improvement in navigation (AppleInsider headline: "enormously easier to work inside and navigate").

**Hate**

- Connectors are clumsy, and it is "little more than the graphics part of Keynote" and "a little too basic to use for more complex tasks" (MacPowerUsers).
- Navigation with a mouse on Mac: "Why am I having to navigate with the up/down left/right bars like it's the 1990s??" (MacPowerUsers).
- The infinite canvas feels "disorienting" without landmarks (MacPowerUsers).
- Users don't know where the data lives and worry about backups (MacPowerUsers).
- Boards could not be sorted into folders until 2026. People worked around it with naming prefixes (MacPowerUsers, MakeUseOf).
- It is Apple-only, drawing was missing on Mac, sync errors happen, and tools are hidden behind menus (MakeUseOf).
- Crashes while drawing, and slowdowns or force quits on heavy boards. Sources: Apple Discussions thread title "Freeform slow/unresponsive on Mac, requires force quit", and an aggregated App Store review summary (secondary source, low reliability).
- "There's really no point in having an infinite canvas if your board is not going to support much information" (App Store review).

## Lessons for UnboundSlate

1. **Connector → next shape in one gesture.** When a connector drag ends on empty canvas, open a small shape picker at the drop point and create the shape and the bound edge together. Hold to duplicate the source shape in that direction. Our board already has magnetic anchors and mindmap Tab/Enter, so this is a small change in `onPointerUp` for the `connect` gesture. *Effect:* flowcharts get built at the speed of mindmaps, and this is the one diagram feature Freeform users praise.
2. **Scenes = named viewports, independent of frames.** Store `{name, x, y, w, h}` in the canvas document, add a "Capture view" button, and let Present step through frames *or* scenes. Store world rectangles, not zoom levels, so a scene fits any window size. That avoids Freeform's "framed differently on another device" problem. *Effect:* presenting without having to draw frames, and scenes doubling as bookmarks on large boards.
3. **Follow-along is the cheapest collaboration feature.** When real-time sync comes, broadcast the camera rectangle in the presence/awareness channel and offer "Follow". Any local pan, zoom or edit stops following. *Effect:* workshop presenting without screen sharing.
4. **Match native trackpad physics.** Users judge "buttery" against Freeform and Keynote. That means:
   - pinch zoom at the cursor (WebKit sends `ctrlKey` wheel events, plus `gesturechange` with `scale`),
   - momentum panning that continues after the fingers lift (macOS sends momentum wheel events itself: never add JS inertia on top of trackpad scrolls, only after a mouse or Space drag),
   - soft zoom limits.

   See [canvas-rendering.md](canvas-rendering.md).
5. **Mouse-wheel users need first-class navigation.** Detect a discrete mouse wheel (large integer `deltaY`, `deltaMode` lines, no `deltaX`) and offer "wheel zooms" as a setting. *Effect:* avoids the "1990s scroll bars" complaint.
6. **Landmarks against disorientation.** Our minimap already helps. Also add frame titles that stay readable at every zoom (counter-scaled labels) and a "Fit" button that is always visible. *Effect:* addresses the "disorienting" complaint.
7. **Files you can see beat iCloud opacity.** Our `.canvas.json` lives in the vault, which answers the "where is my data" complaint by design. Keep saying so in onboarding and in the Export menu.
8. **Ink later, done properly.** If we add Pencil or ink beyond the current SVG ink, use pressure (`PointerEvent.pressure`) and stroke smoothing (perfect-freehand-style outline polygons) rendered on the canvas layer. Make the ink searchable later with Vision OCR on the Rust/Swift side, as Freeform does with handwriting search.
9. **Don't stop at Freeform's diagram depth.** Freeform's weakest area (no routing around obstacles, no auto-layout, no templates) is exactly where UnboundSlate can win: elbow routing with obstacle avoidance, and auto-layout of mindmaps and flowcharts (see the tldraw, Excalidraw and AFFiNE teardowns).

## Sources

- Apple Support, Freeform User Guide for Mac (contents, macOS 27): https://support.apple.com/guide/freeform/welcome/mac
- Add a diagram: https://support.apple.com/guide/freeform/add-a-diagram-frfm1e6c3d3e/mac
- Add a shape, line, or arrow: https://support.apple.com/guide/freeform/add-a-shape-line-or-arrow-frfm8479c716/mac
- Navigate and present scenes: https://support.apple.com/guide/freeform/navigate-and-present-scenes-frfm7cc55b64/mac
- Collaborate on a shared board: https://support.apple.com/guide/freeform/collaborate-on-a-shared-board-frfm4e6e2c9a6/mac
- Keyboard shortcuts and gestures: https://support.apple.com/guide/freeform/keyboard-shortcuts-and-gestures-frfm46c25187e/mac
- Apple Newsroom, "Apple launches Freeform" (Dec 2022; 700+ shapes, 100 collaborators): https://www.apple.com/newsroom/2022/12/apple-launches-freeform-a-powerful-new-app-designed-for-creative-collaboration/
- Apple Newsroom, "Apple Creator Studio gets smarter, faster and more connected" (June 2026): https://www.apple.com/newsroom/2026/06/apple-creator-studio-gets-smarter-faster-and-more-connected/
- Apple Newsroom, "New updates coming to Apple Creator Studio" (Sept 2026): https://www.apple.com/newsroom/2026/09/new-updates-coming-to-apple-creator-studio/
- 9to5Mac, iOS 26.4 Creator Studio (Freeform AI images, Content Hub): https://9to5mac.com/2026/03/26/ios-26-4-just-made-apple-creator-studio-even-better-heres-whats-new/
- MacRumors, iOS 18 Freeform Scenes: https://www.macrumors.com/2024/03/11/ios-18-macos-15-freeform-app-scenes/
- Gadget Hacks, Freeform iOS 18 features: https://ios.gadgethacks.com/how-to/freeform-ios-18-features/
- AppleInsider forum/article, "Freeform in iOS 18 is enormously easier to work inside and navigate" (title only, page returned 403): https://forums.appleinsider.com/discussion/236754
- MacPowerUsers forum, "Anyone using Freeform regularly?": https://talk.macpowerusers.com/t/anyone-using-freeform-regularly/36695
- MakeUseOf, "Reasons Apple Freeform app isn't for everyone": https://www.makeuseof.com/reasons-apple-freeform-app-isnt-for-everyone/
- Apple Discussions, "Freeform slow/unresponsive on Mac, requires force quit" (title from search, thread now redirects): https://discussions.apple.com/thread/256252166
- App Store listing and reviews: https://apps.apple.com/app/freeform/id6443742539
- No studies or videos were used.
