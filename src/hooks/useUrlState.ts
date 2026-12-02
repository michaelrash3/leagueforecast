import { useCallback, useEffect, useState } from "react";
import {
  readSharedFromHash,
  readShareUiStateFromHash,
  sharedLinkUnreadable,
  type SharedSnapshot,
  type ShareUiState,
} from "../lib/share";

/**
 * Reads a shared snapshot from `location.hash` once on mount. Returns the
 * snapshot (or null), whether the address held one that could not be read
 * (`unreadable`), and a `clear()` helper that removes the hash without a
 * navigation.
 */
export function useUrlSnapshot() {
  const [snapshot, setSnapshot] = useState<SharedSnapshot | null>(() =>
    typeof window === "undefined" ? null : readSharedFromHash(window.location.hash)
  );
  const [uiState, setUiState] = useState<ShareUiState>(() =>
    typeof window === "undefined" ? {} : readShareUiStateFromHash(window.location.hash)
  );
  const [unreadable, setUnreadable] = useState(() =>
    typeof window === "undefined" ? false : sharedLinkUnreadable(window.location.hash)
  );

  // The same function every render, so an effect may name it and run only when it has cause to.
  const clear = useCallback(() => {
    if (typeof window === "undefined") return;
    history.replaceState(null, "", window.location.pathname + window.location.search);
    setSnapshot(null);
    setUiState({});
    setUnreadable(false);
  }, []);

  useEffect(() => {
    const handler = () => {
      setSnapshot(readSharedFromHash(window.location.hash));
      setUiState(readShareUiStateFromHash(window.location.hash));
      setUnreadable(sharedLinkUnreadable(window.location.hash));
    };
    window.addEventListener("hashchange", handler);
    return () => window.removeEventListener("hashchange", handler);
  }, []);

  return { snapshot, uiState, unreadable, clear };
}
