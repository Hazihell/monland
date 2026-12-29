import { useSyncExternalStore } from "react";

type State<T> = { now: () => T; share: (next: Partial<T>) => void; use: () => T };

export function shared_state<T extends object>(first: T): State<T> {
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
