import { useCallback, useEffect, useState } from "react";
import {
  packedShareIn,
  readSharedFromHash,
  readShareUiStateFromHash,
  sharedLinkUnreadable,
  unpackSnapshot,
  type SharedSnapshot,
  type ShareUiState,
} from "../lib/share";

/** A packed link still to be opened. An object, so the same link followed twice is opened twice. */
type PackedLink = { payload: string };

const packedLinkIn = (hash: string): PackedLink | null => {
  const payload = packedShareIn(hash);
  return payload ? { payload } : null;
};

/**
 * Reads a shared snapshot from `location.hash` once on mount. Returns the
 * snapshot (or null), whether the address held one that could not be read
 * (`unreadable`), and a `clear()` helper that removes the hash without a
 * navigation.
 *
 * A plain link is read at once, as it always was. A packed one (`share.ts`) is unpacked by the
 * browser, which answers a moment later: until then this reports no snapshot and nothing
 * unreadable, and then one or the other.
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
  const [packed, setPacked] = useState<PackedLink | null>(() =>
    typeof window === "undefined" ? null : packedLinkIn(window.location.hash)
  );

  // The same function every render, so an effect may name it and run only when it has cause to.
  const clear = useCallback(() => {
    if (typeof window === "undefined") return;
    history.replaceState(null, "", window.location.pathname + window.location.search);
    setSnapshot(null);
    setUiState({});
    setUnreadable(false);
    setPacked(null);
  }, []);

  useEffect(() => {
    if (!packed) return;
    // An answer for a link since cleared, or replaced by another, is not this address's.
    let stale = false;
    void unpackSnapshot(packed.payload).then((season) => {
      if (stale) return;
      setSnapshot(season);
      setUnreadable(season === null);
    });
    return () => {
      stale = true;
    };
  }, [packed]);

  useEffect(() => {
    const handler = () => {
      setSnapshot(readSharedFromHash(window.location.hash));
      setUiState(readShareUiStateFromHash(window.location.hash));
      setUnreadable(sharedLinkUnreadable(window.location.hash));
      setPacked(packedLinkIn(window.location.hash));
    };
    window.addEventListener("hashchange", handler);
    return () => window.removeEventListener("hashchange", handler);
  }, []);

  return { snapshot, uiState, unreadable, clear };
}
