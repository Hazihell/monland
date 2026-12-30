import { useEffect } from "react";
import type { Ask } from "./item.ts";
import { shared_state } from "./state.ts";

// ask: as it was when the words were typed
export type Typed = { ask: Ask; words: string };

const KEY = "monland.todo.words.";

const SHARED = shared_state<{ typed: Partial<Record<string, Typed[]>>; going: string[] }>({ typed: {}, going: [] });

function stored(item: string): Typed[] {
  const all: unknown = JSON.parse(localStorage.getItem(KEY + item) ?? "[]");
  return all as Typed[];
}

const typed_in = (item: string) => SHARED.now().typed[item] ?? stored(item);

const hold = (item: string, typed: Typed[]) => SHARED.share({ typed: { ...SHARED.now().typed, [item]: typed } });

window.addEventListener("storage", ({ key }) => {
  if (key?.startsWith(KEY) === true) {
    const item = key.slice(KEY.length);
    hold(item, stored(item));
  }
});

// whether this device could keep it
export function type_words(item: string, ask: Ask, words: string): boolean {
  const rest = typed_in(item).filter((t) => t.ask.id !== ask.id);
  const now = words === "" ? rest : [...rest, { ask, words }];
  hold(item, now);
  try {
    now.length === 0 ? localStorage.removeItem(KEY + item) : localStorage.setItem(KEY + item, JSON.stringify(now));
    return true;
  } catch {
    return false;
  }
}

// the ask can show words as sent though their answer was lost
const arrived = ({ ask: was, words }: Typed, { alone }: Ask) => alone !== undefined && alone.at !== was.alone?.at && alone.words === words.trim();

export function useTyped(item: string, ask: Ask): { words: string; busy: boolean } {
  const { going } = SHARED.use();
  const mine = typed_in(item).find((t) => t.ask.id === ask.id);
  return { words: mine?.words ?? "", busy: going.includes(ask.id) };
}

export function useGone(item: string, asks: Ask[]): Typed[] {
  const { going } = SHARED.use();
  useEffect(() => {
    typed_in(item).filter((t) => asks.some((a) => a.id === t.ask.id && arrived(t, a))).forEach((t) => type_words(item, t.ask, ""));
  }, [item, asks]);
  return typed_in(item).filter((t) => t.words.trim() !== "" && !asks.some((a) => a.id === t.ask.id) && !going.includes(t.ask.id));
}

export async function send(item: string, { ask, words }: Typed, say: () => Promise<boolean>): Promise<boolean> {
  if (SHARED.now().going.includes(ask.id)) {
    return false;
  }
  SHARED.share({ going: [...SHARED.now().going, ask.id] });
  const sent = await say();
  if (sent && typed_in(item).some((t) => t.ask.id === ask.id && t.words === words)) {
    type_words(item, ask, "");
  }
  SHARED.share({ going: SHARED.now().going.filter((id) => id !== ask.id) });
  return sent;
}
