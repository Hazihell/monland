import { StopIcon } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { n_of } from "../../lib/figures.ts";
import { text_of } from "../../lib/json.ts";
import * as Md from "../../lib/md.ts";
import * as View from "./view.ts";
import { post } from "../../lib/post.ts";
import { clock, past_said } from "../../lib/time.ts";
import { led_by, submon_live, submon_troubled } from "../../lib/tree.ts";
import type { Meter, SubmonRow } from "../../protocol/app.ts";
import type { RunningRow } from "../../protocol/command.ts";
import { Ask } from "./Ask.tsx";
import { Face } from "./Avatar.tsx";
import { Button, Progress } from "./kit/kit.ts";
import { note, useMonland, submon_mood } from "./monland.ts";
import { Dots } from "./Dots.tsx";

const NO_SUBMONS: SubmonRow[] = [];

export function useSubmons(mon: string): SubmonRow[] {
  return useMonland((s) => s.team.find((m) => m.id === mon)?.submons ?? NO_SUBMONS);
}

export const RED = "font-semibold text-destructive";

export function submon_stoppable(submons: SubmonRow[], w: SubmonRow, rows: RunningRow[] | null): boolean {
  return submon_live(w) || w.next !== null || led_by(submons, w).some(submon_live) || commands_of(submons, w, rows).some((row) => row.away !== true);
}

export function submon_over(submons: SubmonRow[], w: SubmonRow, rows: RunningRow[]): boolean {
  return !submon_stoppable(submons, w, rows);
}

function commands_of(submons: SubmonRow[], w: SubmonRow, rows: RunningRow[] | null): RunningRow[] {
  const mine = [w, ...led_by(submons, w)];
  return (rows ?? []).filter((row) => mine.some((x) => x.id === row.submon));
}

// what a submon's face is drawn from: the same face wherever it shows
export function submon_seed(id: string): string {
  return "session/" + id;
}

// the time now, again each second while on
export function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

// how long its latest run has run: till now, or till it ended
function submon_span(w: SubmonRow, now: number): string {
  return View.lasted(Math.max(0, Math.round(((w.ended ?? now) - w.started) / 1000)));
}

export function SubmonFace({ w, size }: { w: SubmonRow; size: number }): ReactNode {
  return <Face picture="" id={submon_seed(w.id)} mood={submon_mood(w) ?? "idle"} size={size} />;
}

export const STATES: Record<SubmonRow["status"], string> = { running: "Running", done: "Done", failed: "Failed", stopped: "Stopped" };

export function plain(said: string): string {
  const bare = Md.md_flat(said.replace(/^#{1,6}\s+/, ""));
  const before = bare.slice(0, bare.indexOf("|")).trim();
  return !/\|\s*:?-{3,}/.test(bare) ? bare : before !== "" ? before : bare.replace(/\s*\|[\s|:-]*/g, " · ").replace(/^ · | · $/g, "");
}

function submon_state(w: SubmonRow, now: number): string {
  return w.limited === "limit" ? "Usage limit · " + (w.until === null || w.until <= now ? "trying again" : "resets " + clock(w.until, now))
    : w.limited === "offline" ? "No connection · goes on once it's back"
    : w.status === "running" ? ""
    : STATES[w.status];
}

// what it does, in words, tinted by it
export function SubmonState({ w, now }: { w: SubmonRow; now: number }): ReactNode {
  const said = submon_state(w, now);
  return said === "" ? null : <span className={w.limited !== null ? "font-semibold text-act-ink" : w.status === "failed" ? "text-destructive" : undefined}>{said}</span>;
}

function submon_how(w: SubmonRow): ReactNode[] {
  return [w.model, w.effort, w.script === "" ? "" : "script " + w.script, w.meter === null ? null : <SubmonMeter m={w.meter} />];
}

export function submon_said(w: SubmonRow, now: number): ReactNode {
  return <span className={submon_troubled(w, now) ? RED : undefined}>{(w.status === "running" ? "Ended" : STATES[w.status]) + " " + past_said(w.ended ?? w.started, now)}</span>;
}

export function SubmonLine({ w, now }: { w: SubmonRow; now: number }): ReactNode {
  return <Dots parts={[submon_state(w, now) === "" ? null : <SubmonState w={w} now={now} />, <span className="tabular-nums">{submon_span(w, now)}</span>, ...submon_how(w)]} />;
}

// how full its context was at its latest request, as a small bar
function SubmonMeter({ m }: { m: Meter }): ReactNode {
  const full = Math.ceil((m.tokens * 100) / m.window);
  return (
    <span className="inline-flex items-center gap-1.5 align-bottom tabular-nums">
      <Progress role="meter" aria-label="Context used" className="w-10 **:data-[slot=progress-indicator]:min-w-1 *:data-[slot=progress-track]:h-1.25" value={Math.min(100, full)} />{full}%
    </span>
  );
}

// rows: null while what runs isn't known yet
function stop_asked(submons: SubmonRow[], w: SubmonRow, rows: RunningRow[] | null): { title: string; about: string } {
  const led = led_by(submons, w).filter(submon_live);
  const commands = commands_of(submons, w, rows);
  const [on, ends] = [commands.filter((row) => row.away === true), commands.filter((row) => row.away !== true)];
  const its = [n_of(led.length, "submon"), n_of(ends.length, "command")].filter((_, i) => [led, ends][i].length > 0);
  const names = [...led, ...ends].map((x) => x.name);
  const about = [
    rows === null ? "All of it ends at once." : names.length === 0 ? "It ends at once." : (submon_live(w) || names.length > 1 ? "They end" : "It ends") + " at once: " + names.join(", ") + ".",
    w.next === null ? "" : "Its timers are cancelled.",
    ...on.map((row) => row.name + " goes on, as " + row.device + " is offline."),
    (w.branch === "" ? "Its folder stays" : "Its worktree and branch stay") + ", and a message starts it again.",
  ];
  return { title: "Stop " + w.name + (rows === null ? " and all it runs?" : its.length === 0 ? "?" : its.length === 1 ? " and its " + its[0] + "?" : ", its " + its.join(" and ") + "?"), about: about.filter((x) => x !== "").join(" ") };
}

export function SubmonStop({ submons, w, rows }: { submons: SubmonRow[]; w: SubmonRow; rows: RunningRow[] | null }): ReactNode {
  const [asked, setAsked] = useState({ title: "", about: "" });
  return (
    <Ask
      hint="Stop"
      {...asked}
      before_open={() => setAsked(stop_asked(submons, w, rows))}
      verb="Stop"
      yes={() => void submon_act(w.id, "stop")}
    >
      <Button variant="outline" size="icon-lg" className="size-11 shrink-0 in-[.offline]:opacity-45" aria-label={"Stop " + w.name}><StopIcon weight="fill" /></Button>
    </Ask>
  );
}

// the server's answer, or null when it refused (said in a note)
export async function submon_act(id: string, act: "say" | "stop" | "resume" | "archive", body: object = {}): Promise<Record<string, unknown> | null> {
  const out = await post("/api/submons/" + id + "/" + act, body);
  if (out.ok !== true) {
    note(text_of(out.error, "Could not " + act + " the submon."));
    return null;
  }
  return out;
}

