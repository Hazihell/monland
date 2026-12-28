import { expect, test } from "bun:test";
import { timer_every, timer_failed, timer_fired, timer_line, timer_new, timer_ran, timer_say, timer_started, type RunTimer, type Timer } from "../../lib/timer.ts";
import { device_name, timer_id } from "../ids.ts";

// Wednesday 2026-11-25, 10:00 UTC
const NOW = Date.parse("2026-11-25T10:00:00Z");

function at(t: Timer | string): string {
  return typeof t === "string" ? t : t.at;
}

test("a one-off time is read in the zone given", () => {
  expect(timer_new({ message: "Stand-up", at: "2026-11-25 09:30", zone: "America/Sao_Paulo" }, NOW)).toMatchObject({ text: "Stand-up", at: "2026-11-25T12:30:00.000Z", cron: null, zone: "America/Sao_Paulo" });
});

test("a one-off time with an offset of its own is read at that offset, whatever the zone", () => {
  expect(at(timer_new({ message: "x", at: "2026-11-25T09:30+01:00", zone: "UTC" }, Date.parse("2026-11-25T08:00:00Z")))).toBe("2026-11-25T08:30:00.000Z");
});

test("a one-off time that has passed is refused, saying the time there now", () => {
  expect(timer_new({ message: "x", at: "2026-11-25 06:30", zone: "America/Sao_Paulo" }, NOW)).toBe("2026-11-25 06:30 America/Sao_Paulo has passed; it is 2026-11-25 07:00 there now.");
});

test("a time a daylight-saving change skips is refused", () => {
  expect(timer_new({ message: "x", at: "2027-03-28 02:30", zone: "Europe/Amsterdam" }, NOW)).toBe("2027-03-28 02:30 doesn't exist in Europe/Amsterdam: a daylight-saving change skips it.");
});

test("a day that doesn't exist is no time", () => {
  expect(timer_new({ message: "x", at: "2027-02-30 10:00", zone: "UTC" }, NOW)).toBe("No time \"2027-02-30 10:00\": give YYYY-MM-DD HH:MM.");
});

test("a cron comes next on its next matching minute in its zone", () => {
  expect(at(timer_new({ message: "x", cron: "0 9 * * mon-fri", zone: "UTC" }, Date.parse("2026-11-28T12:00:00Z")))).toBe("2026-11-30T09:00:00.000Z");
  expect(at(timer_new({ message: "x", cron: "30 8 * * *", zone: "America/Sao_Paulo" }, NOW))).toBe("2026-11-25T11:30:00.000Z");
});

test("a cron's weekday 7 is Sunday", () => {
  expect(at(timer_new({ message: "x", cron: "0 9 * * 7", zone: "UTC" }, NOW))).toBe("2026-11-29T09:00:00.000Z");
});

test("a cron with both a day of the month and a weekday comes on either", () => {
  expect(at(timer_new({ message: "x", cron: "0 12 1 * fri", zone: "UTC" }, NOW))).toBe("2026-11-27T12:00:00.000Z");
});

test("a cron is refused when its times come less than 5 minutes apart", () => {
  expect(timer_new({ message: "x", cron: "*/2 * * * *", zone: "UTC" }, NOW)).toBe("A cron's times must be at least 5 minutes apart (*/5 is the most often).");
  expect(timer_new({ message: "x", cron: "58,1 * * * *", zone: "UTC" }, NOW)).toBe("A cron's times must be at least 5 minutes apart (*/5 is the most often).");
  expect(at(timer_new({ message: "x", cron: "*/5 * * * *", zone: "UTC" }, NOW))).toBe("2026-11-25T10:05:00.000Z");
});

test("a cron that isn't five fields in range is refused, saying why", () => {
  expect(timer_new({ message: "x", cron: "0 9 * *", zone: "UTC" }, NOW)).toBe("A cron has five fields (minute hour day month weekday), not 4.");
  expect(timer_new({ message: "x", cron: "0 25 * * *", zone: "UTC" }, NOW)).toBe("No cron field \"25\": its values go from 0 to 23.");
});

test("a schedule takes either a time or a cron, a message and a real zone", () => {
  expect(timer_new({ message: "x", at: "2026-12-01 10:00", cron: "0 9 * * *", zone: "UTC" }, NOW)).toBe("Give either at (once) or cron (again and again), not both or neither.");
  expect(timer_new({ message: "x", at: "2026-12-01 10:00", zone: "Mars/Base" }, NOW)).toBe("No time zone \"Mars/Base\": give an IANA name, such as Europe/Amsterdam or UTC.");
  expect(timer_new({ message: " ", at: "2026-12-01 10:00", zone: "UTC" }, NOW)).toBe("A schedule's message has 1 to 2000 characters.");
});

test("a cron that came is set to its next time; a one-off isn't", () => {
  const daily: Timer = { id: timer_id("t1"), $: "wake", text: "x", at: "2026-11-25T09:00:00.000Z", cron: "0 9 * * *", zone: "UTC" };
  expect(timer_fired(daily, Date.parse("2026-11-25T09:00:30Z"), true)?.at).toBe("2026-11-26T09:00:00.000Z");
  expect(timer_fired({ ...daily, cron: null }, NOW, true)).toBeNull();
});

test("a schedule that comes over a minute late says so", () => {
  const t: Timer = { id: timer_id("t1"), $: "wake", text: "Water the plants.", at: "2026-11-25T09:00:00.000Z", cron: null, zone: "UTC" };
  expect(timer_say(t, Date.parse("2026-11-25T09:00:59Z"))).not.toContain("came late");
  expect(timer_say(t, Date.parse("2026-11-25T09:05:00Z"))).toEndWith("Water the plants.\n\n(Due 2026-11-25 09:00 UTC; it came late, at 2026-11-25 09:05.)");
});

test("a run timer runs a command on a device, every minute at most often, its label optional; a wake timer takes neither", () => {
  expect(timer_new({ action: "run", device: device_name("box"), command: "./check.sh", cron: "* * * * *", zone: "UTC" }, NOW)).toMatchObject({ $: "run", label: "", at: "2026-11-25T10:01:00.000Z", run: { device: "box", command: "./check.sh", tell: 3, failed: 0, told: false, owed: null } });
  expect(timer_new({ action: "run", command: "./check.sh", cron: "* * * * *", zone: "UTC" }, NOW)).toBe("A run timer needs device: the device its command runs on.");
  expect(timer_new({ action: "run", device: device_name("box"), command: " ", cron: "* * * * *", zone: "UTC" }, NOW)).toBe("A run timer's command has 1 to 2000 characters.");
  expect(timer_new({ action: "run", device: device_name("box"), command: "x", failures: 0, cron: "* * * * *", zone: "UTC" }, NOW)).toBe("failures is a whole number from 1 to 100: how many runs in a row fail before you're told.");
  expect(timer_new({ message: "x", device: device_name("box"), cron: "0 9 * * *", zone: "UTC" }, NOW)).toBe("device, command and failures are a run timer's: give action run.");
});

test("a run timer that came due owes its run till it starts: a cron's goes on to its next time, a once one stays till its run", () => {
  const run = { device: device_name("box"), command: "x", tell: 3, failed: 0, told: false, owed: null };
  const cron: RunTimer = { id: timer_id("t1"), $: "run", label: "", at: "2026-11-25T10:00:00.000Z", cron: "*/5 * * * *", zone: "UTC", run };
  const once: RunTimer = { ...cron, cron: null };
  const at = Date.parse("2026-11-25T10:00:10Z");
  expect(timer_fired(cron, at, true)).toEqual({ ...cron, at: "2026-11-25T10:05:00.000Z", run: { ...run, owed: "2026-11-25T10:00:00.000Z" } });
  expect(timer_fired(once, at, true)).toEqual({ ...once, run: { ...run, owed: "2026-11-25T10:00:00.000Z" } });
  expect(timer_fired(once, at, false)).toBeNull();
  expect(timer_started({ ...cron, run: { ...run, owed: "2026-11-25T10:00:00.000Z" } })).toEqual(cron);
  expect(timer_started({ ...once, run: { ...run, owed: "2026-11-25T10:00:00.000Z" } })).toBeNull();
});

test("a run timer is listed by its command, its device, a run it owes and its failures in a row", () => {
  const run = { device: device_name("box"), command: "./check.sh  --all", tell: 3, failed: 2, told: false, owed: "2026-11-25T10:00:00.000Z" };
  const t: RunTimer = { id: timer_id("t1"), $: "run", label: "", at: "2026-11-25T10:05:00.000Z", cron: "*/5 * * * *", zone: "UTC", run };
  expect(timer_line(t)).toBe("t1: cron */5 * * * *, next 2026-11-25 10:05 UTC, runs on box (a run waits for it to be open), 2 failed in a row: run \"./check.sh --all\"");
  expect(timer_line({ ...t, label: "Nightly check", run: { ...run, failed: 0, owed: null } })).toBe("t1: cron */5 * * * *, next 2026-11-25 10:05 UTC, runs on box: run \"./check.sh --all\" (Nightly check)");
});

test("a run timer tells its mon once its failures in a row come to its number, and again only after a run succeeded", () => {
  const made = timer_new({ action: "run", device: device_name("box"), command: "x", failures: 2, cron: "* * * * *", zone: "UTC" }, NOW);
  if (typeof made === "string" || made.$ !== "run") {
    throw new Error("not a run timer");
  }
  let t = made;
  const told: boolean[] = [];
  for (const ok of [false, false, false, true, false, false]) {
    const ran = timer_ran(t, ok);
    t = ran.timer;
    told.push(ran.tell);
  }
  expect(told).toEqual([false, true, false, false, false, true]);
  expect(t.run).toMatchObject({ failed: 2, told: true });
});

test("a run timer's failures are told with the last run's report; a once timer's one run as itself", () => {
  expect(timer_failed({ id: timer_id("t1"), cron: "* * * * *", run: { device: device_name("box"), failed: 3 } }, "exit 1")).toBe("[Timer t1]\nIts command, run on box, failed 3 times in a row. It goes on running; you're told again only once a run succeeds and later ones fail. The last run: exit 1");
  expect(timer_failed({ id: timer_id("t2"), cron: null, run: { device: device_name("box"), failed: 1 } }, "exit 1")).toBe("[Timer t2]\nIts one run, on box, failed. The last run: exit 1");
});

test("how often a timer comes is said in words where its cron is a plain one, else as its cron", () => {
  const said = [null, "0 6 * * *", "30 9 * * 1-5", "0 9 * * 1", "0 9 * * sun", "15 * * * *", "*/10 * * * *", "* * * * *", "0 9 1 * *", "0 9,18 * * *"].map((cron) => timer_every({ $: "wake", id: timer_id("t1"), text: "x", at: "2026-11-25T12:30:00.000Z", cron, zone: "UTC" }));
  expect(said).toEqual(["once", "every day", "every weekday", "every Monday", "every Sunday", "every hour", "every 10 minutes", "every minute", "cron 0 9 1 * *, UTC", "cron 0 9,18 * * *, UTC"]);
});
