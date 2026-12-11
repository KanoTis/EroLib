import { useEffect } from "react";
import { SKIP_BACK_SECONDS, SKIP_FORWARD_SECONDS } from "./types";

type ShortcutActions = {
  toggle: () => void;
  seekBy: (deltaSeconds: number) => void;
  toggleMute: () => void;
  next: () => void;
  previous: () => void;
};

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** Focus targets that own Space and/or the arrow keys natively. */
const CONTROLS = [
  "button",
  "a[href]",
  "summary",
  "audio",
  "video",
  ...[
    "button",
    "link",
    "menuitem",
    "menuitemradio",
    "menuitemcheckbox",
    "option",
    "tab",
    "checkbox",
    "radio",
    "switch",
    "slider",
    "spinbutton",
    "listbox",
    "menu",
    "menubar",
    "tablist",
    "radiogroup",
    "tree",
    "treeitem",
    "grid",
    "combobox",
  ].map((role) => `[role="${role}"]`),
].join(", ");

function matches(target: EventTarget | null, selector: string): boolean {
  return target instanceof Element && target.closest(selector) !== null;
}

/**
 * Global player shortcuts while a track is loaded:
 * Space / K play-pause · ArrowLeft / J back 5 s · ArrowRight / L forward 30 s ·
 * M mute · N next · P previous.
 * Ignored while typing, with Ctrl/Alt/Meta, during IME composition, and (for
 * Space and the arrows) while focus is on a control that owns those keys.
 */
export function usePlayerKeyboardShortcuts(
  actions: ShortcutActions,
  activeRef: { readonly current: unknown },
): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (activeRef.current == null || matches(e.target, EDITABLE)) return;

      const onControl = matches(e.target, CONTROLS);
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const run = (fn: () => void, allowRepeat = false) => {
        e.preventDefault();
        if (allowRepeat || !e.repeat) fn();
      };

      switch (key) {
        case " ":
          if (onControl || e.shiftKey) return;
          run(actions.toggle);
          return;
        case "k":
          run(actions.toggle);
          return;
        case "ArrowLeft":
          if (onControl || e.shiftKey) return;
          run(() => actions.seekBy(-SKIP_BACK_SECONDS), true);
          return;
        case "j":
          run(() => actions.seekBy(-SKIP_BACK_SECONDS), true);
          return;
        case "ArrowRight":
          if (onControl || e.shiftKey) return;
          run(() => actions.seekBy(SKIP_FORWARD_SECONDS), true);
          return;
        case "l":
          run(() => actions.seekBy(SKIP_FORWARD_SECONDS), true);
          return;
        case "m":
          run(actions.toggleMute);
          return;
        case "n":
          run(actions.next);
          return;
        case "p":
          run(actions.previous);
          return;
        default:
          return;
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [actions, activeRef]);
}
