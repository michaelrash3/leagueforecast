import { useEffect } from "react";

export type Shortcut = {
  combo: string; // "d", "?", "mod+s"
  description: string;
  group?: string;
  handler: (event: KeyboardEvent) => void;
  // Allow firing while typing in an input. Default false.
  allowInInput?: boolean;
};

const isMod = (event: KeyboardEvent) => event.metaKey || event.ctrlKey;
const isTypingTarget = (target: EventTarget | null) => {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

export function useShortcuts(shortcuts: Shortcut[]) {
  useEffect(() => {
    const matches = (event: KeyboardEvent, combo: string) => {
      const tokens = combo.toLowerCase().split("+");
      const key = tokens[tokens.length - 1];
      if (tokens.includes("mod") !== isMod(event)) return false;
      if (tokens.includes("alt") !== event.altKey) return false;
      /*
       * A symbol is matched by the character, whatever Shift is doing. Which symbols need Shift is
       * the keyboard's business: "?" is Shift and "/" on a US layout, and that press arrives as the
       * key "?" with Shift held, never as "/". The sheet was once bound to "shift+/", which no
       * keyboard sends, and "?" opened nothing. A letter or digit still has to agree about Shift,
       * and so does any combo that names it.
       */
      const symbol = key !== undefined && key.length === 1 && !/[a-z0-9]/.test(key);
      const shiftNamed = tokens.includes("shift");
      if (shiftNamed ? !event.shiftKey : event.shiftKey && !symbol) return false;
      return event.key.toLowerCase() === key;
    };

    const handler = (event: KeyboardEvent) => {
      for (const shortcut of shortcuts) {
        if (!shortcut.allowInInput && isTypingTarget(event.target)) continue;
        if (matches(event, shortcut.combo)) {
          event.preventDefault();
          shortcut.handler(event);
          return;
        }
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [shortcuts]);
}
