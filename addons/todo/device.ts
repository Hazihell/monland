import { useSyncExternalStore } from "react";

// what the user typed, on this device till it is sent or dropped: the same in
// every window, and in this one also when there is no room to keep it
const TYPED = new Map<string, string | null>();
const HEARS = new Set<() => void>();

window.addEventListener("storage", ({ key, newValue }) => {
  key === null ? TYPED.clear() : TYPED.has(key) && TYPED.set(key, newValue);
  HEARS.forEach((hears) => hears());
});

export function typed(at: string): string | null {
  const text = TYPED.get(at);
  if (text !== undefined) {
    return text;
  }
  const kept = localStorage.getItem(at);
  TYPED.set(at, kept);
  return kept;
}

export function keep_here(at: string, text: string | null): void {
  TYPED.set(at, text);
  try {
    text === null ? localStorage.removeItem(at) : localStorage.setItem(at, text);
  } catch {
    // no room, or not allowed
  }
  HEARS.forEach((hears) => hears());
}

function hear(hears: () => void): () => void {
  HEARS.add(hears);
  return () => HEARS.delete(hears);
}

export function useTyped(at: string): string | null {
  return useSyncExternalStore(hear, () => typed(at));
}
