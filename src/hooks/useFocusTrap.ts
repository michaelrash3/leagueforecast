import { useEffect, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";

export function useFocusTrap(open: boolean, ref: RefObject<HTMLElement>) {
  useEffect(() => {
    if (!open) return;
    const node = ref.current;
    if (!node) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusableSel =
      'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';
    const focusables = () =>
      Array.from(node.querySelectorAll<HTMLElement>(focusableSel)).filter(
        (el) => !el.hasAttribute("disabled")
      );
    const first = focusables()[0];
    first?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (!firstItem || !lastItem) return;
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    node.addEventListener("keydown", onKey);
    return () => {
      node.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus?.();
    };
  }, [open, ref]);
}

/**
 * Escape while focus is outside the dialog: on the page behind it, or nowhere. With focus inside,
 * the key never gets this far (`dialogKeyDown`), and the dialog answers it itself.
 */
export function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);
}

/**
 * A dialog's own `onKeyDown`: keys pressed inside it are kept from the app's shortcuts behind it,
 * so "d" typed over a team's panel does not change the theme, and Escape closes it.
 *
 * Keeping the keys in is what broke Escape. React hears a key at the app's root and stopping it
 * there stops it short of `window`, which is where `useEscape` and the shortcuts both listen; and
 * the focus trap holds focus inside the dialog, so that was every key. The team panel, the
 * comparison and the shortcut sheet each stayed open through Escape, in a browser, while tests
 * that sent the key straight to `window` passed. So the dialog answers Escape here, before it
 * stops the key.
 */
export const dialogKeyDown = (onClose: () => void) => (event: ReactKeyboardEvent) => {
  if (event.key === "Escape") onClose();
  event.stopPropagation();
};
