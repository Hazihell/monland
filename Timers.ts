import { z } from "zod";
import type { Out } from "./protocol/model.ts";
import { Memory } from "./Memory.ts";
import { Submons } from "./Submons.ts";
import * as Timer from "./lib/timer.ts";
import { tool_def, type MonTools, type ToolDef } from "./Tools.ts";

const ZONE = z.string().describe("An IANA time zone, such as Europe/Amsterdam or UTC.");
const AT = z.string().describe("Once: YYYY-MM-DD HH:MM, in zone.");
const UNSCHEDULE = { name: "unschedule", info: "Cancel a timer, by its id.", input: z.object({ id: z.string() }) };

// a mon's timers, kept with its chat: a message to itself, or a command
// a device runs
export const MON_TIMERS: ToolDef[] = [
  tool_def({
    name : "schedule",
    info : "Schedule a message to yourself (action wake, the default): at its time it reaches you as a new message from the timer, starting \"[Timer id]\", and starts a turn as a report does, whether or not the user is online. Write the message as the task to do then, whole: by then this turn is far back in the view. Or a command (action run): at its time it runs on device as a background job of yours, with MONHIVE_TOKEN and MONHIVE_URL set so it can call `monhive message`, `monhive notify` and `monhive submon` as you, and wakes no one: the script decides whether to (its message is only a label). A run its device is offline for runs once the device is back; one still running when the next comes skips that one; you get one message when failures runs in a row failed, and another only after a run succeeds. Give `at` for once, or `cron` for again and again, and the time zone both are read in (the user's).",
    input: z.object({
      action  : z.enum(["wake", "run"]).optional(),
      message : z.string().optional(),
      at      : AT.optional(),
      cron    : z.string().describe("Again and again: minute hour day month weekday, as cron, in zone (\"0 8 * * mon-fri\": weekdays at 08:00); a wake's times at least 5 minutes apart, a run's at least one.").optional(),
      zone    : ZONE,
      device  : z.string().describe("Run: the device its command runs on, one listed under Devices.").optional(),
      command : z.string().describe("Run: a shell command, run in your scratch folder there.").optional(),
      failures: z.int().describe("Run: how many runs in a row fail before you're told; default 3.").optional(),
    }),
    who  : ["mon"],
    run  : (args, call) => {
      const timer = Timer.timer_new(args, Date.now());
      const run = typeof timer === "string" ? undefined : timer.run;
      if (run !== undefined && !call.tools.devices.has(run.device)) {
        return { text: "No device " + run.device + " is known: one of " + ([...call.tools.devices.keys()].join(", ") || "none") + ".", fail: true };
      }
      return schedule(call.mon, timer);
    },
  }),
  tool_def({
    name : "schedules",
    info : "List the chat's timers: id, when each comes next, its message or command.",
    input: z.object({}),
    who  : ["mon"],
    reads: true,
    run  : (_args, call) => {
      const lines = call.mon.mem.timers.map(Timer.timer_line);
      return { text: lines.length === 0 ? "No timers." : lines.join("\n"), fail: false };
    },
  }),
  tool_def({ ...UNSCHEDULE, who: ["mon"], run: (args, call) => (unschedule(call.mon, args.id) ? { text: "Cancelled " + args.id + ".", fail: false } : { text: "No timer " + args.id + ".", fail: true }) }),
];

// a lead's own timers, messages to itself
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
  tool_def({ name: "schedules", info: "List your timers: id, when each comes next, its message.", input: z.object({}), who: ["submon"], needs: ["lead"], reads: true, run: (_args, call) => Submons.schedules(call.by.id) }),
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

export function unschedule(mon: Pick<MonTools, "mem" | "timed">, id: string): boolean {
  const mem = mon.mem;
  const left = mem.timers.filter((t) => t.id !== id);
  if (left.length === mem.timers.length) {
    return false;
  }
  mem.timers = left;
  Memory.save(mem);
  mon.timed();
  return true;
}
