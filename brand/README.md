# UnboundSlate brand kit (v2)

The kit below is the complete source: the mark, its construction grid, the colour roles and the type families. Product screens follow the v3 design system described in [docs/ui-shell.md](../docs/ui-shell.md) (hairlines instead of cards, square corners, light Geist weights, numbers set like telemetry).

## Mark: U-Node

A U whose right stem ends and is released as a free node: structured data (the slate) that agents can lift out.
Built on a 64-unit grid: stroke 9 u, bowl radius 18 u, node radius 7 u, release gap 11 u.
Clear space = node diameter. Below 24 px use the one-colour version.

| File | Use |
| --- | --- |
| `mark-on-dark.svg` | Default: Bone mark, Signal node, on dark |
| `mark-mono-dark.svg` | One colour, on light backgrounds |
| `mark-mono-light.svg` | One colour, on dark backgrounds |
| `lockup-horizontal-on-dark.svg` | Mark + wordmark (Geist 500, uppercase, tracking 0.3em) |
| [repository-cover.svg](repository-cover.svg) | Editable repository cover with the horizontal lockup and U-Node construction grid. Use Geist when exporting. |
| [repository-cover.png](repository-cover.png) | 1280 × 640 export for the repository README and GitHub social preview. |
| `../public/logo.svg` | App icon source (Carbon field) |

## Colour

90 % neutral · 8 % Bone · 2 % Signal.

| Name | Hex | Role |
| --- | --- | --- |
| Void | `#050607` | Canvas |
| Carbon | `#0C0E11` | Surface |
| Graphite | `#16191E` | Raised |
| Hairline | `#23272E` | Lines |
| Steel | `#8A919C` | Secondary text |
| Bone | `#F2F3F5` | Primary text, primary buttons |
| Signal | `#38BDF8` | The node, focus, live agents |
| Amber | `#F5A524` | Highlights, deadlines |
| Verified | `#34D399` | Done, synced, healthy |

## In code

The v3 product tokens (adds `soft`, `dim`, `edge` and a second hairline) live in `src/styles.css`; see [docs/ui-shell.md](../docs/ui-shell.md).

## Type

Geist (interface, display) · Geist Mono (data, labels, tracked 0.14em uppercase) · Newsreader (reading mode).

## Product principles

1. **One next step.** Every screen answers what matters now.
2. **Quiet until needed.** Power behind ⌘K and in context; no badges, no red dots.
3. **Type it, it's done.** One capture line understands dates, clients and durations.
4. **Agents do the busywork.** Visible and reversible.
