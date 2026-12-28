import { z } from "zod";
import type { Out } from "../../protocol/model.ts";
import { Memory } from "../../core/memory/memory.ts";
import { Submons } from "../submons/submons.ts";
import * as Timer from "../../lib/timer.ts";
import { tag_read } from "../../lib/timer-stored.ts";
import { type Ran, tool_def, type MonTools, type ToolDef, Tools } from "../../core/tools/tools.ts";
import { Owner, Token } from "../../core/auth/auth.ts";
import * as Chat from "../../core/chat/chat.ts";

const ZONE = z.string().describe("An IANA time zone, such as Europe/Amsterdam or UTC.");
const AT = z.string().describe("Once: YYYY-MM-DD HH:MM, in zone.");
const UNSCHEDULE = { name: "unschedule", info: "Cancel a timer, by its id.", input: z.object({ id: z.string() }) };

export const MON_TIMERS: ToolDef[] = [
  tool_def({
    name : "schedule",
    info : "Schedule a message to yourself (action wake, the default): at its time it reaches you as a new message from the timer, starting \"[Timer id]\", and starts a turn as a report does, whether or not the user is online. Write the message as the task to do then, whole: by then this turn is far back in the view. Or a command (action run): at its time it runs on device as a background job of yours, with MONLAND_TOKEN and MONLAND_URL set so it can call `monland message`, `monland notify`, `monland submon` and `monland addon` (the addon tool's list has the commands) as you, and wakes no one: the script decides whether to (its message is only a label). A run its device is offline for runs once the device is back; one still running when the next comes skips that one; you get one message when failures runs in a row failed, and another only after a run succeeds. Give `at` for once, or `cron` for again and again, and the time zone both are read in (the user's).",
    input: z.object({
      action  : z.enum(["wake", "run"]).optional(),
      message : z.string().optional(),
      at      : AT.optional(),
      cron    : z.string().describe("Again and again: minute hour day month weekday, as cron, in zone (\"0 8 * * mon-fri\": weekdays at 08:00); a wake's times at least 5 minutes apart, a run's at least one.").optional(),
      zone    : ZONE,
      device  : z.string().trim().brand<"DeviceName">().describe("Run: the device its command runs on, one listed under Devices.").optional(),
      command : z.string().describe("Run: a shell command, run in your scratch folder there.").optional(),
      failures: z.int().describe("Run: how many runs in a row fail before you're told; default 3.").optional(),
    }),
    who  : ["mon"],
    run  : (args, call) => {
      const timer = Timer.timer_new(args, Date.now());
      if (typeof timer !== "string" && timer.$ === "run" && !call.tools.devices.has(timer.run.device)) {
        return { text: "No device " + timer.run.device + " is known: one of " + ([...call.tools.devices.keys()].join(", ") || "none") + ".", fail: true };
      }
      return schedule(call.seat, timer);
    },
  }),
  tool_def({
    name : "schedules",
    info : "List the chat's timers: id, when each comes next, its message or command.",
    input: z.object({}),
    who  : ["mon"],
    rerun: true,
    run  : (_args, call) => {
      const lines = call.seat.mem.timers.map(Timer.timer_line);
      return { text: lines.length === 0 ? "No timers." : lines.join("\n"), fail: false };
    },
  }),
  tool_def({ ...UNSCHEDULE, who: ["mon"], run: (args, call) => (Chat.unschedule(call.seat, args.id) ? { text: "Cancelled " + args.id + ".", fail: false } : { text: "No timer " + args.id + ".", fail: true }) }),
];

export const LEAD_TIMERS: ToolDef[] = [
  tool_def({
    name : "schedule",
    info : "Schedule a message to yourself: at its time it reaches you as a new message from the timer, starting \"[Timer id]\", in your run if you're at work, else it starts your next run. Write the message as the task to do then, whole: by then this run is far back. Give `at` for once, or `cron` for again and again, and the time zone both are read in. Your timers are cancelled when you're stopped or archived.",
    input: z.object({
      message : z.string(),
      at      : AT.optional(),
      cron    : z.string().describe("Again and again: minute hour day month weekday, as cron, in zone (\"0 * * * *\": hourly), its times at least 5 minutes apart.").optional(),
      zone    : ZONE,
    }),
    who  : ["submon"],
    needs: ["lead"],
    run  : (args, call) => Submons.schedule(call.by.id, Timer.timer_new(args, Date.now())),
  }),
  tool_def({ name: "schedules", info: "List your timers: id, when each comes next, its message.", input: z.object({}), who: ["submon"], needs: ["lead"], rerun: true, run: (_args, call) => Submons.schedules(call.by.id) }),
  tool_def({ ...UNSCHEDULE, who: ["submon"], needs: ["lead"], run: (args, call) => Submons.unschedule(call.by.id, args.id) }),
];

function schedule(mon: MonTools, timer: Timer.Timer | string): Out {
  const mem = mon.mem;
  if (typeof timer !== "string" && mem.timers.length >= Timer.TIMERS) {
    timer = "The chat has " + Timer.TIMERS + " timers, the most it keeps: cancel one first.";
  }
  if (typeof timer === "string") {
    return { text: timer, fail: true };
  }
  mem.timers = [...mem.timers, timer];
  Memory.save(mem);
  mon.timed();
  return { text: "Scheduled " + timer.id + ": " + Timer.timer_when(timer) + ".", fail: false };
}

// the runs run timers owe, each started when it can be (run); a
// once timer's goes with its run
export function owed(chat: Chat.Chat): void {
  if (Chat.archived(chat)) {
    return;
  }
  const mem = chat.mem;
  let changed = false;
  mem.timers = mem.timers.flatMap((t): Timer.Timer[] => {
    if (!Timer.timer_owes(t)) {
      return [t];
    }
    const act = "timer " + t.id + " " + t.run.owed;
    if (Owner.act_get(act) === null && !run(chat, t, act)) {
      return [t];
    }
    changed = true;
    const next = Timer.timer_started(t);
    return next === null ? [] : [next];
  });
  if (changed) {
    Memory.save(mem);
    Chat.timed(chat);
  }
}

// a run timer's command started as a job on its device, with a token of
// its own for its mon, held till the device tells its end (ran, or
// Token.settle); false: its device isn't linked now, or hasn't said yet
// what it runs
function run(chat: Chat.Chat, t: Timer.RunTimer, act: string): boolean {
  const run = t.run;
  const signin = Tools.signin(chat.tools, run.device);
  if (signin === null) {
    return false;
  }
  Owner.act_put(act, {});
  const name = "timer " + t.id;
  if (Token.running(chat.id, name, signin) || Tools.tags(chat.tools).some((x) => x.mon === chat.id && tag_read(x.tag)?.timer === t.id)) {
    console.log("monland: timer " + t.id + "'s last run still runs: this one skipped");
    return true;
  }
  const { token, secret } = Token.make(chat.id, name, "run", { device: run.device, login: signin });
  const tag: Timer.Tag = { timer: t.id, run: token.id, once: t.cron === null, device: run.device };
  const job = { name: "run", input: { command: run.command, name: t.label, env: { MONLAND_TOKEN: secret }, tag: JSON.stringify(tag) }, cwd: chat.id };
  void Tools.on_device(chat.tools, run.device, job, new AbortController().signal, crypto.randomUUID()).then((out) => out.fail && console.error("monland: timer " + t.id + "'s run: " + out.text));
  return true;
}

// a run timer's run ended: its token revoked; one that failed counted,
// its mon told once they come to the timer's number (Timer.timer_ran);
// the one run of a once timer that failed told at once. Told as a wake of
// the run's, so a restart doesn't repeat it, and the timer saved told only
// once the wake is logged or queued, so a restart before that doesn't lose
// it (one after it, before the save, may have the next failure tell again)
export function ran(chat: Chat.Chat, text_tag: string, ran: Ran, text: string): void {
  const tag = tag_read(text_tag);
  if (tag === null) {
    return;
  }
  Token.revoke(tag.run);
  const t = chat.mem.timers.find((x) => x.id === tag.timer);
  const tell = (said: string) => Chat.wake(chat, { id: "timer " + tag.timer + " run " + tag.run, mon: chat.id, text: said }).then((out) => {
    if (out.error !== undefined) {
      console.error("monland: timer " + tag.timer + ": its mon wasn't told: " + out.error);
    }
  });
  if (ran === "gone") {
    return;
  }
  if (ran === "cut") {
    void tell(Timer.timer_cut(tag.timer, text));
    return;
  }
  if (t?.$ !== "run") {
    if (ran === "failed" && tag.once) {
      void tell(Timer.timer_failed({ id: tag.timer, cron: null, run: { device: tag.device, failed: 1 } }, text));
    }
    return;
  }
  const { timer, tell: told } = Timer.timer_ran(t, ran === "ok");
  chat.mem.timers = chat.mem.timers.map((x) => (x === t ? timer : x));
  void (told ? tell(Timer.timer_failed(timer, text)) : Promise.resolve()).then(() => {
    Memory.save(chat.mem);
    Chat.change(chat);
  });
}
