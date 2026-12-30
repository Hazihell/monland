import { one_line } from "./line.ts";

// past: only tasks in the history have it
export type Topic = { name: string; past?: true };

const MOST_SHOWN = 6;

const key = (name: string) => one_line(name).normalize("NFC").toLowerCase();

export const same_topic = (a: string | null, b: string | null): boolean => (a === null || b === null ? a === b : key(a) === key(b));

// one for each topic, spelled as it was last used
export function each_once(topics: Topic[]): Topic[] {
  const by = new Map<string, Topic>();
  for (const { name, past } of topics) {
    const known = by.get(key(name));
    const live = past !== true || (known !== undefined && known.past !== true);
    by.set(key(name), { name: known?.name ?? name, ...(live ? {} : { past: true }) });
  }
  return [...by.values()];
}

// one the list has already, however this is typed, else as it is
export function spelled(name: string, known: string[]): string {
  return known.find((k) => same_topic(k, name)) ?? one_line(name);
}

// the buttons under what is typed, and the name of one it would make
export function offered(typed: string, topics: Topic[]): { shown: string[]; fresh: string | null } {
  const name = one_line(typed);
  const is = topics.find((t) => same_topic(t.name, name))?.name;
  if (name === "" || is !== undefined) {
    const mine = topics.filter((t) => t.past !== true).map((t) => t.name).slice(0, MOST_SHOWN);
    return { shown: is === undefined || mine.includes(is) ? mine : [is, ...mine.slice(0, MOST_SHOWN - 1)], fresh: null };
  }
  const found = topics.map((t) => t.name).filter((t) => key(t).includes(key(name)));
  const starts = (t: string) => key(t).startsWith(key(name));
  return { shown: [...found.filter(starts), ...found.filter((t) => !starts(t))].slice(0, MOST_SHOWN - 1), fresh: name };
}
