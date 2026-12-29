import { useSyncExternalStore } from "react";

type State<T> = { now: () => T; share: (next: Partial<T>) => void; use: () => T };

// what the parts of the app share, each drawn in a root of its own
export function state_of<T extends object>(first: T): State<T> {
  let now = first;
  const hears = new Set<() => void>();
  const hear = (then: () => void) => {
    hears.add(then);
    return () => hears.delete(then);
  };
  return {
    now: () => now,
    share: (next) => {
      now = { ...now, ...next };
      hears.forEach((then) => then());
    },
    use: () => useSyncExternalStore(hear, () => now),
  };
}
