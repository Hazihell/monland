import { CaretRightIcon, StopIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useEffect, useState, type ReactNode } from "react";
import { n_of } from "../../lib/figures.ts";
import { text_of } from "../../lib/json.ts";
import * as Md from "../../lib/md.ts";
import * as View from "./view.ts";
import { post } from "../../lib/post.ts";
import { clock, DAY } from "../../lib/time.ts";
import type { Meter, SubmonRow } from "../../protocol/app.ts";
import type { RunningRow } from "../../protocol/command.ts";
import { Ask } from "./Ask.tsx";
import { Face } from "./Avatar.tsx";
import { Button, Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle, Progress } from "./kit/kit.ts";
import { note, useMonland, submon_mood } from "./monland.ts";
import { Dots } from "./Dots.tsx";

const NO_SUBMONS: SubmonRow[] = [];

export function useSubmons(mon: string): SubmonRow[] {
  return useMonland((s) => s.team.find((m) => m.id === mon)?.submons ?? NO_SUBMONS);
}

export function submon_live(w: SubmonRow): boolean {
  return w.status === "running";
}

// the submons a lead started, newest first
export function led_by(submons: SubmonRow[], w: SubmonRow): SubmonRow[] {
  return submons.filter((x) => x.lead === w.id);
}

export function submon_troubled(w: SubmonRow, now: number): boolean {
  return w.status === "failed" && now - (w.ended ?? now) < DAY;
}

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

function submon_waits(submons: SubmonRow[], w: SubmonRow, now: number): string[] {
  const n = led_by(submons, w).filter(submon_live).length;
  return [n === 0 ? "" : n + (n === 1 ? " submon" : " submons") + " at work", w.next === null ? "" : "timer " + clock(w.next, now)];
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

function plain(said: string): string {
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

export function SubmonLine({ w, now, waits = [], how = false }: { w: SubmonRow; now: number; waits?: string[]; how?: boolean }): ReactNode {
  const parts = [submon_state(w, now) === "" ? null : <SubmonState w={w} now={now} />, <span className="tabular-nums">{submon_span(w, now)}</span>, ...waits];
  return <Dots parts={how ? [...parts, ...submon_how(w)] : parts} />;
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
      <Button variant="outline" size="icon-lg" className="in-[.offline]:opacity-45" aria-label={"Stop " + w.name}><StopIcon weight="fill" /></Button>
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

function SubmonLineRow({ mon, submons, w, rows, now }: { mon: string; submons: SubmonRow[]; w: SubmonRow; rows: RunningRow[] | null; now: number }): ReactNode {
  const sub = submons.some((x) => x.id === w.lead);
  const stoppable = submon_stoppable(submons, w, rows);
  const how = submon_how(w);
  return (
    <div className={cn("relative flex items-center gap-1 ps-3.5 pe-5.5", sub && "ps-11.5 before:absolute before:inset-y-0 before:start-9.25 before:w-0.5 before:rounded-full before:bg-border")}>
      <Item size="xs" className="min-w-0 flex-1 flex-nowrap items-start gap-3 px-2 py-1.25" render={<Link to="/m/$mon/s/$submon" params={{ mon, submon: w.id }} />}>
        <ItemMedia><SubmonFace w={w} size={sub ? 28 : 32} /></ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="line-clamp-none flex max-w-full flex-wrap items-center gap-x-2 wrap-anywhere in-[.panel]:flex-col in-[.panel]:items-start in-[.panel]:text-sm">
            {w.name}
            <span className="text-sm font-normal text-muted-foreground"><SubmonLine w={w} now={now} waits={submon_waits(submons, w, now)} /></span>
          </ItemTitle>
          {w.task === "" ? null : <ItemDescription className="text-foreground wrap-anywhere">{w.task}</ItemDescription>}
          {w.last === "" ? null : <ItemDescription className={cn("line-clamp-1 break-all in-[.panel]:hidden", w.tool && "font-mono text-xs")}>{w.tool ? w.last : plain(w.last)}</ItemDescription>}
          {how.every((p) => p === null || p === "") ? null : <div className="text-xs text-muted-foreground in-[.panel]:hidden"><Dots parts={how} /></div>}
        </ItemContent>
        {stoppable ? null : <ItemActions className="self-center text-dim"><CaretRightIcon size={16} /></ItemActions>}
      </Item>
      {stoppable ? <SubmonStop submons={submons} w={w} rows={rows} /> : null}
    </div>
  );
}

export function SubmonRows({ mon, commands }: { mon: string; commands: RunningRow[] | null }): ReactNode {
  const submons = useSubmons(mon);
  const now = useNow(submons.some(submon_live));
  const leads = submons.filter((w) => !submons.some((x) => x.id === w.lead));
  const rows = leads.filter((w) => submon_stoppable(submons, w, commands) || submon_troubled(w, now)).flatMap((w) => [w, ...led_by(submons, w)]).map((w) => <SubmonLineRow key={w.id} mon={mon} submons={submons} w={w} rows={commands} now={now} />);
  return rows.length === 0 ? null : <><h2 className="px-5.5 pt-2.5 pb-0.5 font-sans text-sm font-semibold text-muted-foreground">Submons</h2>{rows}</>;
}
