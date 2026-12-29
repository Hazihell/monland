import { z } from "zod";
import { Addons } from "../addons/addons.ts";
import { Owner } from "../auth/auth.ts";
import { Disk } from "../disk/disk.ts";
import { body, FULL, full, posted, type Route } from "../http/http.ts";
import { answer_said, asked_name, asked_of, same_answer, takes_answer, type Asking } from "../../lib/answers.ts";
import { err_why } from "../../lib/err.ts";
import type { MonId } from "../../lib/ids.ts";
import { TEXT_MOST } from "../../protocol/addon.ts";
import type { Api, Replied, Sent, Waiting } from "../../protocol/app.ts";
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

const ROW = z.object({
  id    : z.string(),
  mon   : z.string().brand<"MonId">(),
  at    : z.number(),
  text  : z.string(),
  sent  : Disk.json(z.array(z.object({ ...GIVEN, since: z.number() }))),
  reply : Disk.json(z.object({ sent: z.array(z.object({ ...ASKED, at: z.number() })), left: z.array(z.object(ASKED)) })),
});
type Row = z.infer<typeof ROW>;

type Home = {
  changed : () => void;
  tell    : (mon: MonId, id: string, text: string, at_boot: boolean) => Promise<string | null>;
};

const KEPT_MS = 30 * 86400e3;

let ALL: Row[] | null = null;
let HOME: Home;
const TURNS = new Map<MonId, Promise<unknown>>();

export namespace Answers {

  export function boot(home: Home): void {
    HOME = home;
    for (const { mon, id, text } of all().filter((r) => r.text !== "" && Owner.act_get(r.id) === null)) {
      void in_turn(mon, () => tell(mon, id, text, true)).then((why) => {
        if (why !== null) {
          console.error("monland: answers to " + mon + " weren't told: " + why);
          HOME.changed();
        }
      });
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
  db.transaction(() => rows.forEach((r) => db.query("insert into answers (id, mon, at, text, sent, reply) values (?, ?, ?, ?, ?, ?)").run(r.id, r.mon, r.at, r.text, JSON.stringify(r.sent), JSON.stringify(r.reply)))).immediate();
  ALL = [...all(), ...rows];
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

async function tell(mon: MonId, id: string, text: string, at_boot: boolean): Promise<string | null> {
  const why = await HOME.tell(mon, id, text, at_boot).catch(err_why);
  if (why !== null) {
    forget((r) => r.id === id);
  }
  return why;
}

async function sending(mon: MonId, { id, unanswered, answers }: Send): Promise<Replied | string> {
  const had = all().find((r) => r.id === id);
  if (had !== undefined) {
    return had.reply;
  }
  if (full()) {
    return FULL;
  }
  const at = Date.now();
  const waits = Answers.waiting(mon).filter(takes_answer);
  const before = all().filter((r) => r.mon === mon && unanswered.includes(r.id));
  const fresh: Array<{ w: Asking; given: Given }> = [];
  const reply: Replied = { sent: [], left: [] };
  for (const given of answers) {
    const { addon, key } = given;
    const w = waits.find((w) => asked_name(asked_of(w)) === asked_name(given) && w.stamp === given.stamp);
    const known = w === undefined ? before.find((r) => r.sent.some((s) => asked_name(s) === asked_name(given) && s.stamp === given.stamp && same_answer(s, given))) : w.sent !== undefined && same_answer(w.sent, given) ? w.sent : undefined;
    if (known !== undefined) {
      reply.sent.push({ addon, key, at: known.at });
    } else if (w === undefined || (given.pick !== undefined && w.options?.includes(given.pick) !== true)) {
      reply.left.push({ addon, key });
    } else {
      fresh.push({ w, given });
      reply.sent.push({ addon, key, at });
    }
  }
  const still = (r: Row) => r.sent.some((s) => waits.some((w) => asked_name(asked_of(w)) === asked_name(s)));
  forget((r) => r.mon === mon && r.at < at - KEPT_MS && !still(r));
  const text = fresh.map(told).join("\n\n");
  const blocked = unanswered.filter((x) => !all().some((r) => r.id === x)).map((x): Row => ({ id: x, mon, at, text: "", sent: [], reply: { sent: [], left: [] } }));
  keep([...blocked, { id, mon, at, text, sent: fresh.map(({ w, given }) => ({ ...given, since: w.since })), reply }]);
  const why = text === "" ? null : await tell(mon, id, text, false);
  HOME.changed();
  return why ?? reply;
}

function told({ w, given }: { w: Asking; given: Given }): string {
  const name = w.$ === "put" ? w.name ?? "Question" : "Question";
  const link = w.to === undefined ? "" : "[" + name.replace(/[[\]\\`]/g, "").replace(/\s+/g, " ").trim() + "](" + w.to + "): ";
  const asked = [w.text.replace(/\s+/g, " ").trim(), ...(w.$ === "own" && w.say !== undefined ? w.say.split("\n") : [])];
  return "> " + link + asked.join("\n> ") + "\n\n" + answer_said(given, "\n");
}
