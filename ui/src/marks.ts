import { create } from "zustand";
import { answer_said, answers_it, asked_name, asked_of, same_answer, takes_answer, type Asking } from "../../lib/answers.ts";
import { get, parse } from "../../lib/json.ts";
import type { Asked, MonRow, Reply, Sent } from "../../protocol/app.ts";
import { api, posting } from "./api.ts";
import { holds, MARKS, note, storage_put, useMonland, waits_changed } from "./monland.ts";
import { uuid } from "./view.ts";

export type Mark = Reply & { w: Asking; was?: string };

type Given = Reply & Asked & { stamp: string };

type Last = { id: string; unanswered: string[]; answers: Array<Given & { why?: string }>; why?: string | null };

type Marks = { marks: Partial<Record<string, Mark>>; last?: Last };

const SEND_MOST_MS = 30000;
const UNANSWERED_MOST = 20;

const NONE: Marks = { marks: {} };

function stored(key: string): Marks {
  const kept = parse(localStorage.getItem(key));
  return get(kept, "marks") === undefined ? NONE : kept as Marks;
}

export const useMarks = create<{ kept: Partial<Record<string, Marks>>; going: string[]; sent: Partial<Record<string, Sent>> }>(() => ({
  kept  : Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith(MARKS)).map((k) => [k.slice(MARKS.length), stored(k)])),
  going : [],
  sent  : {},
}));

export function sent_name(mon: string, w: Asking): string {
  return mon + "/" + asked_name(asked_of(w)) + "/" + w.stamp + "/" + w.since;
}

window.addEventListener("storage", ({ key }) => {
  if (key?.startsWith(MARKS) === true) {
    useMarks.setState((s) => ({ kept: { ...s.kept, [key.slice(MARKS.length)]: stored(key) } }));
  }
});

function kept_of(mon: string): Marks {
  return useMarks.getState().kept[mon] ?? NONE;
}

function keep(mon: string, kept: Marks): void {
  useMarks.setState((s) => ({ kept: { ...s.kept, [mon]: kept } }));
  if (Object.keys(kept.marks).length === 0 && kept.last === undefined) {
    localStorage.removeItem(MARKS + mon);
  } else if (!storage_put(MARKS + mon, JSON.stringify(kept))) {
    note("This browser has no room left to keep your answers: send them before you leave.");
  }
}

function unmark(mon: string, gone: (name: string, m: Mark) => boolean): void {
  const kept = kept_of(mon);
  const all = Object.entries(kept.marks);
  const left = all.filter(([name, m]) => m !== undefined && !gone(name, m));
  if (left.length < all.length) {
    keep(mon, { ...kept, marks: Object.fromEntries(left) });
  }
}

export function said_of(reply: Reply): string {
  return answer_said(reply, ", ");
}

export function to_go(w: Asking, m: Mark | undefined): m is Mark {
  return m?.w.stamp === w.stamp && answers_it(w, m) && !(w.sent !== undefined && same_answer(w.sent, m));
}

function is_sent({ sent }: Asking, { pick, words = "" }: Reply): boolean {
  return sent !== undefined && sent.pick === pick && (sent.words ?? "") === words;
}

export function was_marked(w: Asking, m: Mark | undefined): string | undefined {
  return m === undefined || m.w.stamp === w.stamp ? m?.was : said_of(m) || m.was;
}

export function mark(mon: string, w: Asking, { pick, words }: Reply): void {
  const kept = kept_of(mon);
  const name = asked_name(asked_of(w));
  const was = was_marked(w, kept.marks[name]);
  const { [name]: _, ...marks } = kept.marks;
  const drops = is_sent(w, { pick, words }) || (pick === undefined && words === undefined && was === undefined);
  const last = kept.last && { ...kept.last, answers: kept.last.answers.filter((g) => asked_name(g) !== name) };
  keep(mon, { marks: drops ? marks : { ...marks, [name]: { w, pick, words, was } }, last });
}

export function mark_drop(mon: string, w: Asking): Mark | undefined {
  const at = asked_name(asked_of(w));
  const had = kept_of(mon).marks[at];
  unmark(mon, (name) => name === at);
  return had;
}

export function marked({ waiting }: MonRow, { marks }: Marks = NONE): Given[] {
  return waiting.filter(takes_answer).flatMap((w) => {
    const m = marks[asked_name(asked_of(w))];
    return to_go(w, m) ? [{ ...asked_of(w), stamp: w.stamp, pick: m.pick, words: m.words }] : [];
  });
}

const is_of = (g: Given, name: string, m: Mark) => asked_name(g) === name && g.stamp === m.w.stamp && same_answer(g, m);

export function failed_of(w: Asking, { marks, last }: Marks = NONE): string | null | undefined {
  const name = asked_name(asked_of(w));
  const m = marks[name];
  const tried = to_go(w, m) ? last?.answers.find((g) => is_of(g, name, m)) : undefined;
  return tried === undefined ? undefined : tried.why ?? last?.why;
}

export function send(mons: string[]): void {
  mons.forEach((mon) => void send_to(mon));
}

async function send_to(mon: string): Promise<void> {
  const { marks, last } = kept_of(mon);
  const row = useMonland.getState().team.find((m) => m.id === mon);
  const answers = row === undefined ? [] : marked(row, { marks });
  if (answers.length === 0 || useMarks.getState().going.includes(mon)) {
    return;
  }
  const id = uuid();
  const unanswered = last === undefined ? [] : [...last.unanswered, last.id].slice(-UNANSWERED_MOST);
  keep(mon, { marks, last: { id, unanswered, answers } });
  useMarks.setState((s) => ({ going: [...s.going, mon] }));
  holds("answers " + mon, true);
  const got = await api("/api/mons/:id/answers", { id: mon, init: { ...posting({ id, unanswered, answers }), signal: AbortSignal.timeout(SEND_MOST_MS) } });
  if (got.ok) {
    const sent = answers.flatMap((g) => got.data.sent.filter((s) => asked_name(s) === asked_name(g)).map(({ at }) => ({ ...g, at })));
    const refused = answers.flatMap((g) => got.data.refused?.filter((r) => asked_name(r) === asked_name(g)).map(({ why }) => ({ ...g, why })) ?? []);
    keep(mon, { marks: kept_of(mon).marks, ...(refused.length === 0 ? {} : { last: { id, unanswered, answers: refused } }) });
    useMarks.setState((s) => ({ sent: { ...s.sent, ...Object.fromEntries(sent.flatMap((g) => {
      const w = marks[asked_name(g)]?.w;
      return w === undefined ? [] : [[sent_name(mon, w), { pick: g.pick, words: g.words, at: g.at }]];
    })) } }));
    unmark(mon, (name, m) => sent.some((g) => is_of(g, name, m)));
    waits_changed(mon, (w) => {
      const g = takes_answer(w) ? sent.find((g) => g.stamp === w.stamp && asked_name(g) === asked_name(asked_of(w))) : undefined;
      return g === undefined ? w : { ...w, sent: { pick: g.pick, words: g.words, at: g.at } };
    });
  } else {
    keep(mon, { ...kept_of(mon), last: { id, unanswered, answers, why: got.error } });
  }
  useMarks.setState((s) => ({ going: s.going.filter((x) => x !== mon) }));
  holds("answers " + mon, false);
}

function waits_now(mon: string, name: string): boolean {
  return useMonland.getState().team.some((m) => m.id === mon && m.waiting.some((w) => (w.$ === "put" || w.$ === "own") && asked_name(asked_of(w)) === name));
}

const SHOWN = new Map<string, Set<string>>();

export function shown_gone(mon: string, w: Asking): void {
  SHOWN.set(mon, new Set([...SHOWN.get(mon) ?? [], asked_name(asked_of(w))]));
}

export function page_left(): void {
  SHOWN.forEach((names, mon) => unmark(mon, (name) => names.has(name) && !waits_now(mon, name)));
  SHOWN.clear();
}

useMonland.subscribe(({ team, greeted }, was) => {
  if (team === was.team) {
    return;
  }
  for (const mon of Object.keys(useMarks.getState().kept)) {
    const row = team.find((m) => m.id === mon);
    if (row !== undefined) {
      unmark(mon, (name, m) => row.waiting.some((w) => takes_answer(w) && asked_name(asked_of(w)) === name && (is_sent(w, m) || (w.sent !== undefined && w.stamp !== m.w.stamp))));
    } else if (greeted) {
      keep(mon, NONE);
    }
  }
});
