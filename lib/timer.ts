import { delivery_text } from "./delivery.ts";
import { type DeviceName, short_id, type TimerId, type TokenId } from "./ids.ts";

// a run timer's job: its command, run on device as a background job with
// its mon's token in its environment, waking no one; its mon is told once
// tell runs in a row failed (failed: how many have; told: it was, since the
// last run that didn't fail); owed: the time of a run that waits for its
// device, offline then, or null
type Run = { device: DeviceName; command: string; tell: number; failed: number; told: boolean; owed: string | null };

type Times = { id: TimerId; at: string; cron: string | null; zone: string };

// label: "" shows its command
export type RunTimer = Times & { $: "run"; label: string; run: Run };

export type Timer = (Times & { $: "wake"; text: string }) | RunTimer;

// as it's stored and sent, which an older version reads and has written:
// a run timer's label is its text
export type StoredTimer = Times & { text: string; run?: Run };

type Given = { message?: string; at?: string; cron?: string; zone: string; action?: "wake" | "run"; device?: DeviceName; command?: string; failures?: number };

type Cron = { sets: Array<Set<number>>; day: boolean; week: boolean };

type Wall = { y: number; mo: number; d: number; h: number; mi: number; wd: number };

export const TIMERS = 50;
const TEXT   = 2000;

const LATE  = 60000;

const AHEAD = 8 * 366;

const MINUTE = 60000;

// the least minutes between a cron's times: a wake timer's starts a turn,
// a run timer's only a job
const GAP = { wake: 5, run: 1 };

// how many runs in a row fail before a run timer's mon is told, unless
// given, and the most
const TELL = 3;
const TELL_MOST = 100;

const FIELDS: Array<[number, number, string[]]> = [
  [0, 59, []],
  [0, 23, []],
  [1, 31, []],
  [1, 12, ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]],
  [0, 7, ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]],
];

const DAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const CLOCKS = new Map<string, Intl.DateTimeFormat>();

function clock(zone: string): Intl.DateTimeFormat | null {
  const had = CLOCKS.get(zone);
  if (had !== undefined) {
    return had;
  }
  try {
    const fields = { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short" } as const;
    const made = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", ...fields });
    CLOCKS.set(zone, made);
    return made;
  } catch {
    return null;
  }
}

function zone_ok(zone: string): boolean {
  return zone !== "" && clock(zone) !== null;
}

function wall(ms: number, zone: string): Wall {
  const c = clock(zone);
  if (c === null) {
    throw new Error("no time zone " + zone);
  }
  const parts = Object.fromEntries(c.formatToParts(ms).map((p) => [p.type, p.value]));
  return { y: Number(parts.year), mo: Number(parts.month), d: Number(parts.day), h: Number(parts.hour) % 24, mi: Number(parts.minute), wd: DAYS[parts.weekday] };
}

function wall_key(w: Wall): number {
  return (((w.y * 100 + w.mo) * 100 + w.d) * 100 + w.h) * 100 + w.mi;
}

function wall_show(ms: number, zone: string): string {
  const w = wall(ms, zone);
  const two = (n: number) => String(n).padStart(2, "0");
  return w.y + "-" + two(w.mo) + "-" + two(w.d) + " " + two(w.h) + ":" + two(w.mi);
}

function wall_time(w: Omit<Wall, "wd">, zone: string): number | null {
  return wall_times(w, zone)[0] ?? null;
}

function wall_times(w: Omit<Wall, "wd">, zone: string): number[] {
  const want = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi);
  const key = wall_key({ ...w, wd: 0 });
  const off = (ms: number) => {
    const at = wall(ms, zone);
    return Date.UTC(at.y, at.mo - 1, at.d, at.h, at.mi) - Math.floor(ms / MINUTE) * MINUTE;
  };
  const offs = new Set([-26, -14, 0, 14, 26].map((h) => off(want + h * 3600e3)));
  const times = [...offs].map((o) => want - o).filter((ms) => wall_key(wall(ms, zone)) === key);
  return [...new Set(times)].sort((a, b) => a - b);
}

function cron_read(expr: string): Cron | string {
  const fields = expr.trim().toLowerCase().split(/\s+/);
  if (fields.length !== 5) {
    return "A cron has five fields (minute hour day month weekday), not " + fields.length + ".";
  }
  const sets: Array<Set<number>> = [];
  for (const [k, field] of fields.entries()) {
    const set = field_read(field, FIELDS[k]);
    if (typeof set === "string") {
      return set;
    }
    sets.push(set);
  }
  if (sets[4].delete(7)) {
    sets[4].add(0);
  }
  return { sets, day: !fields[2].startsWith("*"), week: !fields[4].startsWith("*") };
}

function field_read(field: string, [lo, hi, names]: [number, number, string[]]): Set<number> | string {
  const set = new Set<number>();
  const num = (s: string) => (names.includes(s) ? names.indexOf(s) + lo : /^\d+$/.test(s) ? Number(s) : NaN);
  for (const item of field.split(",")) {
    const m = /^(\*|([a-z0-9]+)(?:-([a-z0-9]+))?)(?:\/(\d+))?$/.exec(item);
    const [a, b] = m === null ? [NaN, NaN] : m[1] === "*" ? [lo, hi] : [num(m[2]), m[3] === undefined ? (m[4] === undefined ? num(m[2]) : hi) : num(m[3])];
    const step = Number(m?.[4] ?? 1);
    if (!(a >= lo && b <= hi && a <= b && step >= 1)) {
      return "No cron field " + JSON.stringify(field) + ": its values go from " + lo + " to " + hi + ".";
    }
    for (let n = a; n <= b; n += step) {
      set.add(n);
    }
  }
  return set;
}

function cron_day(c: Cron, w: Wall): boolean {
  const [day, week] = [c.sets[2].has(w.d), c.sets[4].has(w.wd)];
  return c.sets[3].has(w.mo) && (c.day && c.week ? day || week : day && week);
}

function cron_next(c: Cron, zone: string, after: number): number | null {
  const w = wall(after, zone);
  const [hours, minutes] = [c.sets[1], c.sets[0]].map((set) => [...set].sort((a, b) => a - b));
  for (let k = 0; k <= AHEAD; k++) {
    const date = new Date(Date.UTC(w.y, w.mo - 1, w.d + k));
    const day = { y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate() };
    if (!cron_day(c, { ...day, h: 0, mi: 0, wd: date.getUTCDay() })) {
      continue;
    }
    for (const h of hours) {
      for (const mi of minutes) {
        const first = wall_times({ ...day, h, mi }, zone)[0];
        if (first !== undefined && first > after) {
          return first;
        }
      }
    }
  }
  return null;
}

function cron_gap(c: Cron): number {
  const times = [...c.sets[1]].flatMap((h) => [...c.sets[0]].map((mi) => h * 60 + mi)).sort((a, b) => a - b);
  const gaps = times.map((_, k) => (k === 0 ? times[times.length - 1] - 1440 : times[k - 1])).map((prev, k) => times[k] - prev);
  return Math.min(...gaps);
}

function at_read(text: string, zone: string): number | string {
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::\d\d(?:\.\d+)?)?\s*(Z|[+-]\d\d:?\d\d)?$/i.exec(text.trim());
  const [y, mo, d, h, mi] = (m ?? []).slice(1, 6).map(Number);
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (m === null || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || h > 23 || mi > 59) {
    return "No time " + JSON.stringify(text) + ": give YYYY-MM-DD HH:MM.";
  }
  if (m[6] !== undefined) {
    return Date.parse(m.slice(1, 4).join("-") + "T" + m[4] + ":" + m[5] + ":00" + m[6].toUpperCase().replace(/^([+-]\d\d)(\d\d)$/, "$1:$2"));
  }
  const ms = wall_time({ y, mo, d, h, mi }, zone);
  return ms ?? text + " doesn't exist in " + zone + ": a daylight-saving change skips it.";
}

export function timer_new(args: Given, now: number): Timer | string {
  const text = (args.message ?? "").trim();
  const zone = args.zone;
  const [at, cron] = [args.at, args.cron].map((x) => (x === undefined || x === "" ? null : x));
  const run = args.action === "run" ? run_new(args) : null;
  if (typeof run === "string") {
    return run;
  }
  if (run === null && [args.device, args.command, args.failures].some((x) => x !== undefined)) {
    return "device, command and failures are a run timer's: give action run.";
  }
  if ((run === null && text === "") || text.length > TEXT) {
    return run === null ? "A schedule's message has 1 to " + TEXT + " characters." : "A run timer's message, its label, has at most " + TEXT + " characters.";
  }
  if (!zone_ok(zone)) {
    return "No time zone " + JSON.stringify(zone) + ": give an IANA name, such as Europe/Amsterdam or UTC.";
  }
  if ((at === null) === (cron === null)) {
    return "Give either at (once) or cron (again and again), not both or neither.";
  }
  const read = cron === null ? null : cron_read(cron);
  if (typeof read === "string") {
    return read;
  }
  const gap = GAP[run === null ? "wake" : "run"];
  if (read !== null && cron_gap(read) < gap) {
    return run === null ? "A cron's times must be at least " + gap + " minutes apart (*/" + gap + " is the most often)." : "A cron's times must be at least a minute apart.";
  }
  const ms = read !== null ? cron_next(read, zone, now) : at !== null ? at_read(at, zone) : null;
  if (typeof ms === "string") {
    return ms;
  }
  if (ms === null || Number.isNaN(ms)) {
    return "That cron never comes.";
  }
  if (ms <= now) {
    return wall_show(ms, zone) + " " + zone + " has passed; it is " + wall_show(now, zone) + " there now.";
  }
  const id = short_id(6) as TimerId;
  const times = { id, at: new Date(ms).toISOString(), cron: cron === null ? null : cron.trim(), zone };
  return run === null ? { ...times, $: "wake", text } : { ...times, $: "run", label: text, run };
}

function run_new(args: Given): Run | string {
  const device = args.device;
  const command = (args.command ?? "").trim();
  const tell = args.failures ?? TELL;
  if (device === undefined || device === "") {
    return "A run timer needs device: the device its command runs on.";
  }
  if (command === "" || command.length > TEXT) {
    return "A run timer's command has 1 to " + TEXT + " characters.";
  }
  if (tell < 1 || tell > TELL_MOST) {
    return "failures is a whole number from 1 to " + TELL_MOST + ": how many runs in a row fail before you're told.";
  }
  return { device, command, tell, failed: 0, told: false, owed: null };
}

function timer_after<T extends Timer>(t: T, now: number): T | null {
  const read = t.cron === null ? null : cron_read(t.cron);
  const next = read === null || typeof read === "string" ? null : cron_next(read, t.zone, now);
  return next === null ? null : { ...t, at: new Date(next).toISOString() };
}

export function timer_say(t: Timer, now: number): string {
  const due = Date.parse(t.at);
  const late = now - due > LATE ? "\n\n(Due " + wall_show(due, t.zone) + " " + t.zone + "; it came late, at " + wall_show(now, t.zone) + ".)" : "";
  return delivery_text("timer", t.id, (t.$ === "wake" ? t.text : t.label) + late);
}

// a run timer's job's tag: the timer, its run's token, whether it runs
// once, its device; told back by the device as the job ends
export type Tag = { timer: TimerId; run: TokenId; once: boolean; device: DeviceName };

export function timer_read({ text, run, ...t }: StoredTimer): Timer {
  return run === undefined ? { ...t, $: "wake", text } : { ...t, $: "run", label: text, run };
}

export function timer_stored(timer: Timer): StoredTimer {
  if (timer.$ === "wake") {
    const { $: _, id, text, ...t } = timer;
    return { id, text, ...t };
  }
  const { $: _, id, label, ...t } = timer;
  return { id, text: label, ...t };
}

export function timer_owes(t: Timer): t is RunTimer {
  return t.$ === "run" && t.run.owed !== null;
}

// a once run timer whose run waits for its device: due no more
export function timer_waits(t: Timer): boolean {
  return t.cron === null && timer_owes(t);
}

// a timer that came due at at, as it's kept: a wake timer's next time
// (null: none); a run timer's too, owing the run due now (fresh: not
// started before) or the one it owed; a once run timer stays till its run
export function timer_fired(t: Timer, at: number, fresh: boolean): Timer | null {
  if (t.$ === "wake") {
    return timer_after(t, at);
  }
  const next = timer_after(t, at);
  const owed = fresh ? t.at : t.run.owed;
  const kept = next ?? (owed === null ? null : t);
  return kept === null ? null : { ...kept, run: { ...t.run, owed } };
}

// a run timer whose owed run started, or was skipped: a cron's owes none,
// a once one is gone
export function timer_started(t: RunTimer): RunTimer | null {
  return t.cron === null ? null : { ...t, run: { ...t.run, owed: null } };
}

// a run timer's run ended: ok, or failed; tell: its mon is told now, its
// failures in a row having come to its number since it was last told
export function timer_ran(t: RunTimer, ok: boolean): { timer: RunTimer; tell: boolean } {
  const failed = ok ? 0 : t.run.failed + 1;
  const tell = !ok && !t.run.told && failed >= t.run.tell;
  return { timer: { ...t, run: { ...t.run, failed, told: !ok && (t.run.told || tell) } }, tell };
}

// what its mon is told of a run timer's failures: their number, the last
// one's report, its job's (last)
export function timer_failed(t: { id: string; cron: string | null; run: Pick<Run, "device" | "failed"> }, last: string): string {
  const runs = t.cron === null ? "Its one run, on " + t.run.device + ", failed." : "Its command, run on " + t.run.device + ", failed " + t.run.failed + " time" + (t.run.failed === 1 ? "" : "s") + " in a row. It goes on running; you're told again only once a run succeeds and later ones fail.";
  return delivery_text("timer", t.id, runs + " The last run: " + last);
}

export function timer_cut(id: string, last: string): string {
  return delivery_text("timer", id, "A run of its command didn't finish. The run: " + last);
}

export function timer_when(t: Timer): string {
  const next = wall_show(Date.parse(t.at), t.zone) + " " + t.zone;
  const when = t.cron === null ? (timer_owes(t) ? "once, due " + next : "once, " + next) : "cron " + t.cron + ", next " + next;
  return when + timer_runs(t);
}

// how often it comes, in words where its cron is a plain one
export function timer_every({ cron, zone }: Timer): string {
  if (cron === null) {
    return "once";
  }
  const [minute, hour, day, month, week] = cron.split(/\s+/);
  const at = (field: string) => /^\d+$/.test(field);
  const every = /^\*(?:\/(\d+))?$/.exec(minute);
  const weekday = Object.keys(DAYS).findIndex((name, i) => week === String(i) || week.toLowerCase() === name.toLowerCase());
  if (day === "*" && month === "*") {
    if (at(minute) && at(hour) && (week === "*" || week === "1-5" || weekday !== -1)) {
      return "every " + (week === "*" ? "day" : week === "1-5" ? "weekday" : WEEK[weekday]);
    }
    if (hour === "*" && week === "*" && (at(minute) || every !== null)) {
      return every === null ? "every hour" : every[1] === undefined || every[1] === "1" ? "every minute" : "every " + every[1] + " minutes";
    }
  }
  return "cron " + cron + ", " + zone;
}

export function timer_runs(t: Timer): string {
  return t.$ === "wake" ? "" : ", runs on " + t.run.device + (t.run.owed !== null ? " (a run waits for it to be open)" : "") + (t.run.failed > 0 ? ", " + t.run.failed + " failed in a row" : "");
}

export function timer_line(t: Timer): string {
  const what = t.$ === "wake" ? t.text : "run " + JSON.stringify(t.run.command) + (t.label === "" ? "" : " (" + t.label + ")");
  return t.id + ": " + timer_when(t) + ": " + what.replace(/\s+/g, " ");
}
