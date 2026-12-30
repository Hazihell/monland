import { shared_state } from "./state.ts";

const KEY = "monland.todo.";

// what this window heard of or wrote, also with no room to keep it
const SHARED = shared_state<{ kept: Partial<Record<string, string | null>> }>({ kept: {} });

const hold = (at: string, text: string | null) => SHARED.share({ kept: { ...SHARED.now().kept, [at]: text } });

window.addEventListener("storage", ({ key, newValue }) => {
  if (key === null) {
    SHARED.share({ kept: {} });
  } else if (key.startsWith(KEY)) {
    hold(key.slice(KEY.length), newValue);
  }
});

export function kept_here(at: string): string | null {
  const now = SHARED.now().kept[at];
  return now === undefined ? localStorage.getItem(KEY + at) : now;
}

export function keep_here(at: string, text: string | null): void {
  hold(at, text);
  try {
    text === null ? localStorage.removeItem(KEY + at) : localStorage.setItem(KEY + at, text);
  } catch {
    // no room, or not allowed: it is there till the page is loaded again
  }
}

export function useKept(at: string): string | null {
  SHARED.use();
  return kept_here(at);
}
