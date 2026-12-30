import { z } from "zod";
import { Addons } from "../addons/addons.ts";
import { Owner } from "../auth/auth.ts";
import { Disk } from "../disk/disk.ts";
import { body, FULL, full, posted, type Route } from "../http/http.ts";
import { answer_said, answers_it, asked_name, asked_of, is_check, same_answer, takes_answer, type Asking } from "../../lib/answers.ts";
import { err_why } from "../../lib/err.ts";
import type { MonId } from "../../lib/ids.ts";
import { TEXT_MOST } from "../../protocol/addon.ts";
import type { Api, Replied, Sent, Waiting } from "../../protocol/app.ts";
import type { Tools } from "../tools/tools.ts";
import { Waits } from "../waits/waits.ts";

const ADDON = z.string().brand<"AddonId">().nullable();
const ASKED = { addon: ADDON, key: z.string() };
const GIVEN = { ...ASKED, stamp: z.string(), pick: z.string().optional(), words: z.string().max(TEXT_MOST).trim().transform((words) => words || undefined).optional() };

const SEND = z.object({
  id         : z.uuid(),
  unanswered : z.array(z.uuid()).max(20).default([]),
  answers    : z.array(z.object(GIVEN).refine((a) => answer_said(a, "") !== "", "an answer says something")).min(1).max(500).refine((all) => new Set(all.map(asked_name)).size === all.length, "a question is answered once"),
});
type Send = z.infer<typeof SEND>;
type Given = Send["answers"][number];

const ASKED_FIRST = z.object({
  state : z.enum(["asking", "untold", "over"]),
  all   : z.array(z.object({ ...GIVEN, since: z.number(), to_mon: z.string(), call: z.string().optional(), to_addon: z.string(), request: z.string() })),
});
type Ask = z.infer<typeof ASKED_FIRST>["all"][number];

const ROW = z.object({
  id    : z.string(),
  mon   : z.string().brand<"MonId">(),
  at    : z.number(),
  text  : z.string(),
  sent  : Disk.json(z.array(z.object({ ...GIVEN, since: z.number() }))),
  reply : Disk.json(z.object({ sent: z.array(z.object({ ...ASKED, at: z.number() })), left: z.array(z.object(ASKED)), refused: z.array(z.object({ ...ASKED, why: z.string() })).optional(), first: ASKED_FIRST.optional() })),
});
type Row = z.infer<typeof ROW>;

type Home = {
  tools   : Tools;
  changed : () => void;
  tell    : (mon: MonId, id: string, text: string, how: "new" | "again" | "taken") => Promise<string | null>;
};

const KEPT_MS = 30 * 86400e3;
const ASK_MS = 5e3;
const BOOT_MS = 30e3;

let ALL: Row[] | null = null;
let HOME: Home;
const TURNS = new Map<MonId, Promise<unknown>>();

export namespace Answers {

  export function boot(home: Home): void {
    HOME = home;
    for (const r of all().filter((r) => r.reply.first?.state === "asking" || (r.text !== "" && Owner.act_get(r.id) === null))) {
      void in_turn(r.mon, () => (r.text === "" ? settled(r, true) : finished(r, true))).catch(err_why).then((got) => typeof got === "string" && console.error("monland: answers to " + r.mon + " weren't told: " + got));
    }
  }

  export function waiting(mon: MonId): Waiting[] {
    return [...Addons.waiting(mon), ...Waits.of(mon)].map((w) => {
      const sent = takes_answer(w) ? sent_to(mon, w) : undefined;
      return sent === undefined ? w : { ...w, sent };
    });
  }

  export function drop(mon: string): void {
    Disk.open().query("delete from answers where mon = ?").run(mon);
    ALL = all().filter((r) => r.mon !== mon);
  }

  export const ROUTE: Route = posted(/^\/api\/mons\/[^/]+\/answers$/, body(SEND), async (send, req, at) => {
    if (!Owner.browser(req)) {
      return Response.json({ error: "Answers are the web app's: a device can't send them." }, { status: 403 });
    }
    const mon = at.split("/")[3] as MonId;
    const got = await in_turn(mon, () => sending(mon, send));
    return typeof got === "string" ? Response.json({ error: got }, { status: 400 }) : Response.json(got satisfies Api["/api/mons/:id/answers"]);
  }, () => new Response("answers are posted", { status: 405 }));

}

function all(): Row[] {
  if (ALL === null) {
    Disk.open().run("create table if not exists answers (id text primary key, mon text not null, at integer not null, text text not null, sent text not null, reply text not null)");
    ALL = Disk.readable(Disk.open().query("select * from answers order by at, rowid").all(), (x) => Disk.row("answers", ROW, x));
  }
  return ALL;
}

function sent_to(mon: MonId, w: Asking): Sent | undefined {
  const name = asked_name(asked_of(w));
  for (const r of all().filter((r) => r.mon === mon).toReversed()) {
    const it = r.sent.find((s) => asked_name(s) === name && s.stamp === w.stamp && s.since === w.since);
    if (it !== undefined) {
      return { ...(it.pick === undefined ? {} : { pick: it.pick }), ...(it.words === undefined ? {} : { words: it.words }), at: r.at };
    }
  }
  return undefined;
}

function keep(rows: Row[]): void {
  const db = Disk.open();
  db.transaction(() => rows.forEach((r) => db.query("insert or replace into answers (id, mon, at, text, sent, reply) values (?, ?, ?, ?, ?, ?)").run(r.id, r.mon, r.at, r.text, JSON.stringify(r.sent), JSON.stringify(r.reply)))).immediate();
  remember(rows);
}

function remember(rows: Row[]): void {
  ALL = [...all().filter((r) => !rows.some((x) => x.id === r.id)), ...rows];
}

function forget(gone: (r: Row) => boolean): void {
  const old = all().filter(gone);
  ALL = all().filter((r) => !gone(r));
  old.forEach((r) => Disk.open().query("delete from answers where id = ?").run(r.id));
}

function in_turn<T>(mon: MonId, run: () => Promise<T>): Promise<T> {
  const got = (TURNS.get(mon) ?? Promise.resolve()).then(run);
  TURNS.set(mon, got.catch(() => {}));
  return got;
}

async function tell(row: Row, again: boolean): Promise<string | null> {
  const { id, mon, text, sent, reply: { first, ...reply } } = row;
  const by_addon = first?.all.some((a) => a.call !== undefined && sent.some((s) => asked_name(s) === asked_name(a))) === true;
  const why = await HOME.tell(mon, id, text, by_addon ? "taken" : again ? "again" : "new").catch(err_why);
  if (why !== null && first !== undefined) {
    const untold: Row = { ...row, text: "", sent: [], reply: { ...reply, first: { ...first, state: "untold" } } };
    remember([untold]);
    keep([untold]);
  } else if (why !== null) {
    forget((r) => r.id === id);
  }
  return why;
}

async function sending(mon: MonId, { id, unanswered, answers }: Send): Promise<Replied | string> {
  const had = all().find((r) => r.id === id);
  if (had !== undefined && (had.reply.first === undefined || had.reply.first.state === "over")) {
    return replied(had);
  }
  if (full()) {
    return FULL;
  }
  const at = Date.now();
  const waits = Answers.waiting(mon).filter(takes_answer);
  const before = all().filter((r) => r.mon === mon && [...unanswered, id].includes(r.id));
  const fresh: Array<{ w: Asking; given: Given }> = [];
  const reply: Replied = { sent: [], left: [] };
  for (const given of answers) {
    const { addon, key } = given;
    const w = waits.find((w) => asked_name(asked_of(w)) === asked_name(given) && w.stamp === given.stamp);
    const known = w === undefined ? before.find((r) => r.sent.some((s) => asked_name(s) === asked_name(given) && s.stamp === given.stamp && same_answer(s, given))) : w.sent !== undefined && same_answer(w.sent, given) ? w.sent : undefined;
    if (known !== undefined) {
      reply.sent.push({ addon, key, at: known.at });
    } else if (w === undefined || !answers_it(w, given)) {
      reply.left.push({ addon, key });
    } else {
      fresh.push({ w, given });
      reply.sent.push({ addon, key, at });
    }
  }
  const still = (r: Row) => r.sent.some((s) => waits.some((w) => asked_name(asked_of(w)) === asked_name(s)));
  forget((r) => r.mon === mon && r.at < at - KEPT_MS && !still(r));
  const blocked = unanswered.filter((x) => !all().some((r) => r.id === x)).map((x): Row => ({ id: x, mon, at, text: "", sent: [], reply: { sent: [], left: [] } }));
  const asks = fresh.map(({ w, given }): Ask => {
    const call = w.$ === "put" ? Addons.answer_call(mon, w.addon, w.key) : undefined;
    return { ...given, since: w.since, to_mon: told({ w, given }), call, to_addon: is_check(w) ? given.words ?? "" : answer_said(given, "\n"), request: request_to_repeat(before, { ...given, since: w.since }) ?? crypto.randomUUID() };
  });
  const row: Row = { id, mon, at, text: "", sent: [], reply };
  if (asks.every((a) => a.call === undefined)) {
    const now = taken(row, asks);
    keep([...blocked, now]);
    return await finished(now, false);
  }
  const asking: Row = { ...row, reply: { ...reply, first: { state: "asking", all: asks } } };
  keep([...blocked, asking]);
  return await settled(asking, false);
}

type Answered = Given & { since: number };

function request_to_repeat(before: Row[], given: Answered): string | undefined {
  const is = (x: Answered) => asked_name(x) === asked_name(given) && x.stamp === given.stamp && x.since === given.since;
  const last = before.filter((r) => !r.sent.some(is)).flatMap((r) => r.reply.first?.all.filter(is) ?? []).at(-1);
  return last !== undefined && same_answer(last, given) ? last.request : undefined;
}

function taken(row: Row, asks: Ask[]): Row {
  return { ...row, text: asks.map((a) => a.to_mon).join("\n\n"), sent: asks.map(({ addon, key, stamp, pick, words, since }) => ({ addon, key, stamp, pick, words, since })) };
}

async function settled(row: Row, again: boolean): Promise<Replied | string> {
  const asks = row.reply.first?.all ?? [];
  const nos = await Promise.all(asks.map(async ({ addon, key, call, to_addon, request, since }) => (call === undefined || addon === null ? null : await Addons.give_answer(HOME.tools, row.mon, { addon, name: call, input: { key, text: to_addon, request }, since, again }, again ? BOOT_MS : ASK_MS))));
  const refused = asks.flatMap(({ addon, key }, k) => (nos[k] === null ? [] : [{ addon, key, why: nos[k] }]));
  const sent = row.reply.sent.filter((s) => !refused.some((r) => asked_name(r) === asked_name(s)));
  const now = taken({ ...row, reply: { sent, left: row.reply.left, refused, first: { state: "over", all: asks } } }, asks.filter((_, k) => nos[k] === null));
  keep([now]);
  return await finished(now, again);
}

async function finished(row: Row, again: boolean): Promise<Replied | string> {
  const why = row.text === "" ? null : await tell(row, again);
  HOME.changed();
  return why ?? replied(row);
}

function replied({ reply: { sent, left, refused } }: Row): Replied {
  return { sent, left, ...(refused === undefined ? {} : { refused }) };
}

function told({ w, given }: { w: Asking; given: Given }): string {
  const name = w.$ === "put" ? w.name ?? "Question" : "Question";
  const link = w.to === undefined ? "" : "[" + name.replace(/[[\]\\`]/g, "").replace(/\s+/g, " ").trim() + "](" + w.to + "): ";
  const asked = [w.text.replace(/\s+/g, " ").trim(), ...(w.$ === "own" ? w.say?.split("\n") ?? [] : w.asks === undefined ? [] : [w.asks.replace(/\s+/g, " ").trim()])];
  return "> " + link + asked.join("\n> ") + "\n\n" + answer_said(given, "\n");
}
