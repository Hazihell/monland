import { useCallback, useSyncExternalStore } from "react";

// wide enough for a command beside the list it is in
export const BESIDE = matchMedia("(min-width: 80rem)");

export function useMedia(query: MediaQueryList): boolean {
  const on = useCallback((then: () => void) => {
    query.addEventListener("change", then);
    return () => query.removeEventListener("change", then);
  }, [query]);
  return useSyncExternalStore(on, () => query.matches);
}
