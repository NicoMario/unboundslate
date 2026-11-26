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
      ["⌘Z / ⇧⌘Z", "Undo / redo"],
      ["⌘C ⌘X ⌘V", "Copy, cut, paste"],
      ["⌘D / ⌥-drag", "Duplicate"],
      ["⌘G / ⇧⌘G", "Group / ungroup"],
      ["⌘] / ⌘[", "Front / back"],
      ["⌘L", "Lock"],
      ["⌫", "Delete"],
      ["Arrows", "Nudge 8 px (⇧ 32)"],
      ["⇧ while rotating", "Snap to 15°"],
      ["⌥ while moving", "No smart guides"],
    ],
  ],
  [
    "Flow and view",
    [
      ["Tab / ⏎", "Child / sibling (mindmap)"],
      ["⇧⏎", "Edit text"],
      ["0", "Fit the board"],
      ["⇧2", "Zoom to selection"],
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
      ["⌘⏎", "Present / stop"],
      ["← → Space", "Previous / next step"],
      ["⌥O", "Outline and notes"],
      ["⌥P", "Presenter view"],
      ["⌥T / ⇧⌥T", "Timer 5 min, pause / stop"],
      ["⌥1 / ⌥5", "Timer +1 / +5 min"],
      ["⌥H", "Private mode"],
      ["⌥R / ⇧⌥R", "Reveal with / without authors"],
      ["⌥V", "Vote / end vote"],
      ["⌥N", "Next voter"],
      ["⌥-click", "Take a vote back"],
      ["Hold Q", "Laser (L too, presenting)"],
      ["1 – 4", "Float +1 ✓ ? !"],
      ["⌥C", "Celebrate"],
    ],
  ],
  // --- content ---
  [
    "Arrange",
    [
      ["⌥G", "Tidy up into a grid"],
      ["⌥F", "Arrange in frames"],
      ["⌥M", "Mind map layout"],
      ["⌥S / ⌥D", "Stack / spread"],
      ["⌥K", "Cluster by topic"],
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
                  <span className="text-soft">{what}</span>
                  <span className="shrink-0 font-mono text-[12px] text-bone">{k}</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
