import { closed_why, type Item, type Shown } from "./item.ts";
import type { Report } from "./work.ts";

type Found = { place: string; text: string };

type Closed = Extract<Item["stage"], { state: "done" }>["closed"];

// one of those looked at may be done no more: it has no closed
type Seen = Pick<Item, "id" | "text"> & { closed?: Closed; found?: Found };

// open: done no more, but it keeps its place while the page is looked at
export type Past = Seen & { closed: Closed; open?: true };

export type Page = { tasks: Past[]; more: boolean };

const newer_first = (a: Past, b: Past) => closed_at(b) - closed_at(a) || b.id - a.id;

export function closed_at({ closed }: Past): number {
  return "at" in closed ? closed.at : closed.before;
}

// seen: what became of each row asked about, null for one removed
export type Looked = Page & { seen: Array<[number, Seen | null]> };

// the rows looked at stay where they stood, and those done since join them. More
// than were asked for take their place: what lies between is under them then
export function looked_at(was: Page, now: Looked): Page {
  const [top] = was.tasks;
  const oldest = now.tasks.at(-1);
  if (now.more && oldest !== undefined && (top === undefined || newer_first(oldest, top) < 0)) {
    return { tasks: now.tasks, more: true };
  }
  const seen = new Map(now.seen);
  const here = was.tasks.flatMap((row): Past[] => {
    const is = seen.get(row.id);
    return is === undefined ? [row] : is === null ? [] : [{ ...is, closed: row.closed, ...(is.closed === undefined ? { open: true } : {}) }];
  });
  const fresh = now.tasks.filter((t) => !was.tasks.some((x) => x.id === t.id));
  return { tasks: [...here, ...fresh].sort(newer_first), more: was.more && now.more };
}

const ACCENTS = /\p{M}/gu;

function folded(text: string): string {
  return text.normalize("NFD").replace(ACCENTS, "").toLowerCase();
}

export function terms_of(search: string): string[] {
  return [...new Set(folded(search).split(/\s+/).filter((t) => t !== ""))];
}

const sentences = (place: string, text: string): Found[] => text.split(/(?<=[.!?])\s+|\n+/).filter((t) => t.trim() !== "").map((t) => ({ place, text: t.trim() }));

function places(item: Omit<Shown, "state">, reports: Report[]): Found[] {
  const { note = "", spec, files = [], links = [], topic, check: { changed = "", where = "", look, untested = "" } = {}, said = [], closed } = item;
  const nothing = closed_why(closed);
  return [
    ...sentences("What changed", changed),
    ...sentences("Not tested", untested),
    ...sentences("Where to look", where),
    ...(look === undefined ? [] : [{ place: "Where to look", text: look.name }]),
    ...said.flatMap(({ why }) => sentences("You said", why)),
    ...(nothing === undefined ? [] : [{ place: "Nothing to check", text: nothing }]),
    ...(topic === null ? [] : [{ place: "Topic", text: topic }]),
    ...(spec?.lines ?? []).map((l) => ({ place: "Spec, line " + l.n, text: l.text })),
    ...(spec?.lines ?? []).flatMap((l) => sentences("Result of line " + l.n, l.result?.proof ?? "")),
    ...reports.flatMap(({ role, line, report = "" }) => [...(line === undefined ? [] : [{ place: role, text: line }]), ...sentences(role, report)]),
    ...sentences("Details", note),
    ...files.map((f) => ({ place: "File", text: f.name })),
    ...links.map((l) => ({ place: "Link", text: l.name })),
  ];
}

export function words_of({ stage, ...item }: Item, reports: Report[]): string {
  return folded([item.text, ...places({ ...item, ...(stage.state === "done" ? { closed: stage.closed } : {}) }, reports).map((p) => p.text)].join("\n"));
}

// where the words a title lacks are
export function found_in(item: Omit<Shown, "state">, reports: Report[], terms: string[]): Found | undefined {
  const lacks = terms.filter((t) => !folded("#" + item.id + "\n" + item.text).includes(t));
  const has = ({ text }: Found) => lacks.filter((t) => folded(text).includes(t)).length;
  const all = places(item, reports);
  const most = Math.max(0, ...all.map(has));
  return most === 0 ? undefined : all.find((p) => has(p) === most);
}

export function lit(text: string, terms: string[]): Array<{ text: string; hit: boolean }> {
  const chars = Array.from(text);
  const from = chars.flatMap((c, at) => Array.from({ length: folded(c).length }, () => at));
  const plain = chars.map(folded).join("");
  const hit = new Set<number>();
  for (const t of terms) {
    for (let at = plain.indexOf(t); at >= 0; at = plain.indexOf(t, at + t.length)) {
      from.slice(at, at + t.length).forEach((c) => hit.add(c));
    }
  }
  const out: Array<{ text: string; hit: boolean }> = [];
  chars.forEach((c, at) => {
    const last = out.at(-1);
    const on = hit.has(at) || (last?.hit === true && folded(c) === "");
    last?.hit === on ? last.text += c : out.push({ text: c, hit: on });
  });
  return out;
}
