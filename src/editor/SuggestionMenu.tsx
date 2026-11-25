// Popup list shared by the slash menu and [[wikilink]] autocomplete.
// A hairline-framed list on Carbon, no rounded card, keyboard first.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ReactRenderer, type Editor } from "@tiptap/react";
import type { SuggestionKeyDownProps, SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";

export interface MenuItem {
  id: string;
  label: string;
  /** Right-aligned secondary text (path, shortcut, kind). */
  hint?: string;
  /** Section heading shown above the first item of a group. */
  group?: string;
  run: (editor: Editor, range: { from: number; to: number }) => void;
}

export interface MenuHandle {
  onKeyDown: (e: KeyboardEvent) => boolean;
}

interface Props {
  items: MenuItem[];
  command: (item: MenuItem) => void;
  empty: string;
}

export const SuggestionList = forwardRef<MenuHandle, Props>(function SuggestionList({ items, command, empty }, ref) {
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => setIndex(0), [items]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  useImperativeHandle(ref, () => ({
    onKeyDown: (e) => {
      if (!items.length) return false;
      if (e.key === "ArrowDown") {
        setIndex((i) => (i + 1) % items.length);
        return true;
      }
      if (e.key === "ArrowUp") {
        setIndex((i) => (i - 1 + items.length) % items.length);
        return true;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        command(items[index]);
        return true;
      }
      return false;
    },
  }));

  return (
    <div
      ref={listRef}
      role="listbox"
      className="max-h-[320px] w-[340px] overflow-y-auto border border-rule bg-carbon py-1 font-sans text-[14px]"
    >
      {items.length === 0 && <div className="px-3.5 py-2 text-steel">{empty}</div>}
      {items.map((item, i) => (
        <div key={item.id}>
          {item.group && (i === 0 || items[i - 1].group !== item.group) && (
            <div className={`px-3.5 pt-2 pb-1 text-[12px] text-dim ${i ? "mt-1 border-t border-line" : ""}`}>{item.group}</div>
          )}
          <button
            data-index={i}
            role="option"
            aria-selected={i === index}
            onMouseEnter={() => setIndex(i)}
            onMouseDown={(e) => {
              e.preventDefault();
              command(item);
            }}
            className={`flex w-full items-baseline justify-between gap-4 px-3.5 py-1.5 text-left ${i === index ? "bg-graphite text-bone" : "text-soft"}`}
          >
            <span className="truncate">{item.label}</span>
            {item.hint && <span className="shrink-0 truncate font-mono text-[11px] text-steel">{item.hint}</span>}
          </button>
        </div>
      ))}
    </div>
  );
});

/** `render` implementation for @tiptap/suggestion: mounts the list next to the caret. */
export function menuRenderer(empty: string): SuggestionOptions<MenuItem>["render"] {
  return () => {
    let renderer: ReactRenderer<MenuHandle, Props> | null = null;
    let el: HTMLElement | null = null;

    const place = (props: SuggestionProps<MenuItem>) => {
      const rect = props.clientRect?.();
      if (!rect || !el) return;
      const below = window.innerHeight - rect.bottom > 340;
      el.style.left = `${Math.min(rect.left, window.innerWidth - 360)}px`;
      el.style.top = below ? `${rect.bottom + 6}px` : "";
      el.style.bottom = below ? "" : `${window.innerHeight - rect.top + 6}px`;
    };

    return {
      onStart: (props) => {
        renderer = new ReactRenderer(SuggestionList, {
          props: { items: props.items, command: props.command, empty },
          editor: props.editor,
        });
        el = renderer.element as HTMLElement;
        el.style.position = "fixed";
        el.style.zIndex = "60";
        document.body.appendChild(el);
        place(props);
      },
      onUpdate: (props) => {
        renderer?.updateProps({ items: props.items, command: props.command, empty });
        place(props);
      },
      onKeyDown: (props: SuggestionKeyDownProps) => {
        if (props.event.key === "Escape") {
          el?.remove();
          return true;
        }
        return renderer?.ref?.onKeyDown(props.event) ?? false;
      },
      onExit: () => {
        el?.remove();
        renderer?.destroy();
        renderer = null;
        el = null;
      },
    };
  };
}
