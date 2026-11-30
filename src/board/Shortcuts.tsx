import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels
// Keyboard shortcut help for the canvas (press ?), as a hairline grid.
const GROUPS: [string, [string, string][]][] = [
  [
    "Tools",
    [
      ["V", "Select"],
      ["H / Space", "Hand, pan"],
      ["S", "Sticky"],
      ["T", "Text"],
      ["R", "Shapes"],
      ["L", "Line or arrow"],
      ["P", "Pen"],
      ["F", "Frame"],
      ["B", "Table"],
      ["I", "Icons"],
      ["K", "Live card"],
      ["C", "Comment"],
    ],
  ],
  [
    "Edit",
    [
      [kbd("⌘Z / ⇧⌘Z"), "Undo / redo"],
      [kbd("⌘C ⌘X ⌘V"), "Copy, cut, paste"],
      [kbd("⌘D / ⌥-drag"), "Duplicate"],
      [kbd("⌘G / ⇧⌘G"), "Group / ungroup"],
      [kbd("⌘] / ⌘["), "Front / back"],
      [kbd("⌘L"), "Lock"],
      [kbd("⌫"), "Delete"],
      ["Arrows", kbd("Nudge 8 px (⇧ 32)")],
      [kbd("⇧ while rotating"), "Snap to 15°"],
      [kbd("⌥ while moving"), "No smart guides"],
    ],
  ],
  [
    "Flow and view",
    [
      ["Tab / ⇧Tab", "Add a step right / below a shape"],
      ["/", "Find shape or connector (⇧⏎ adds to selection)"],
      ["J / ⇧J", "Connect selected shape / insert it into a connector"],
      ["J / ⇧J on connector", "Move end / start to a named shape"],
      ["F6", "Focus selection controls"],
      ["⏎ on connector", "Edit label"],
      ["Tab / ⏎", "Child / sibling (mindmap)"],
      [kbd("⇧⏎"), "Edit text"],
      ["0", "Fit the board"],
      [kbd("⇧2"), "Zoom to selection"],
      ["+ / −", "Zoom"],
      ["M", "Minimap"],
      ["?", "This help"],
      ["Esc", "Deselect, close"],
    ],
  ],
  // --- facilitation ---
  [
    "Facilitate",
    [
      [kbd("⌘⏎"), "Present / stop"],
      ["← → Space", "Previous / next step"],
      [kbd("⌥O"), "Outline and notes"],
      [kbd("⌥P"), "Presenter view"],
      [kbd("⌥T / ⇧⌥T"), "Timer 5 min, pause / stop"],
      [kbd("⌥1 / ⌥5"), "Timer +1 / +5 min"],
      [kbd("⌥H"), "Private mode"],
      [kbd("⌥R / ⇧⌥R"), "Reveal with / without authors"],
      [kbd("⌥V"), "Vote / end vote"],
      [kbd("⌥N"), "Next voter"],
      [kbd("⌥-click"), "Take a vote back"],
      ["Hold Q", "Laser (L too, presenting)"],
      ["1 – 4", "Float +1 ✓ ? !"],
      [kbd("⌥C"), "Celebrate"],
    ],
  ],
  // --- content ---
  [
    "Arrange",
    [
      [kbd("⌥G"), "Tidy up into a grid"],
      [kbd("⌥F"), "Arrange in frames"],
      [kbd("⌥M"), "Mind map layout"],
      [kbd("⌥S / ⌥D"), "Stack / spread"],
      [kbd("⌥K"), "Cluster by topic"],
    ],
  ],
];

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  return (
    <div
      role="dialog"
      aria-label="Keyboard shortcuts"
      className="absolute inset-0 z-40 flex items-center justify-center bg-void/70"
      onPointerDown={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="max-h-[calc(100%-32px)] w-[1000px] max-w-[calc(100%-32px)] overflow-y-auto border border-rule bg-carbon" onPointerDown={(e) => e.stopPropagation()}>
        <div className="flex items-baseline justify-between border-b border-line px-6 py-4">
          <span className="text-[22px] font-light text-bone">Keyboard</span>
          <button onClick={onClose} className="text-steel hover:text-bone">
            Close
          </button>
        </div>
        <div className="grid grid-cols-4">
          {GROUPS.map(([title, rows], gi) => (
            <div key={title} className={`flex flex-col px-6 py-4 ${gi ? "border-l border-line" : ""}`}>
              <span className="pb-2 text-steel">{title}</span>
              {rows.map(([k, what]) => (
                <span key={k} className="flex justify-between gap-4 border-t border-line py-1.5 text-[13px]">
                  {/* --- windows --- "Ctrl+Shift+Z" is longer than "⇧⌘Z": the keys may wrap, the label keeps its width */}
                  <span className="min-w-[96px] text-soft">{what}</span>
                  <span className="max-w-[60%] text-right font-mono text-[12px] text-bone">{k}</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
