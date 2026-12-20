import { CaretRightIcon, StopIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { text_of } from "../../lib/json.ts";
import * as Md from "../../lib/md.ts";
import * as View from "./View.ts";
import { post } from "../../lib/post.ts";
import { clock } from "../../lib/time.ts";
import type { Meter, SubmonRow } from "../../protocol/app.ts";
import { Face } from "./Avatar.tsx";
import { note, useMontroop, submon_mood } from "./Montroop.ts";
import { Dots } from "./Pages.tsx";

// an agent's subagents as the app shows them: in its list of what runs,
// each lead's workers under it (each opens its page, one at work stops
// from there), and what they do

const NO_SUBMONS: SubmonRow[] = [];

export function useSubmons(mon: string): SubmonRow[] {
  return useMontroop((s) => s.team.find((m) => m.id === mon)?.works ?? NO_SUBMONS);
}

export function submon_live(w: SubmonRow): boolean {
  return w.status === "running";
}

// the workers a lead started, newest first
export function led_by(submons: SubmonRow[], w: SubmonRow): SubmonRow[] {
  return submons.filter((x) => x.parent === w.id);
}

// whether a stop does something to it: it runs, has workers at work, or
// schedules that would wake it
export function submon_stoppable(submons: SubmonRow[], w: SubmonRow): boolean {
  return submon_live(w) || w.next !== null || led_by(submons, w).some(submon_live);
}

function submon_waits(submons: SubmonRow[], w: SubmonRow, now: number): string[] {
  const n = led_by(submons, w).filter(submon_live).length;
  return [n === 0 ? "" : n + (n === 1 ? " worker" : " workers") + " at work", w.next === null ? "" : "wakes " + clock(w.next, now)];
}

// what a submon's face is drawn from: the same face wherever it shows
export function submon_seed(w: SubmonRow): string {
  return "session/" + w.id;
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
  return <Face picture="" id={submon_seed(w)} mood={submon_mood(w) ?? "idle"} size={size} />;
}

export const STATES: Record<SubmonRow["status"], string> = { running: "Running", done: "Done", failed: "Failed", stopped: "Stopped" };

function plain(said: string): string {
  const bare = Md.md_flat(said.replace(/^#{1,6}\s+/, ""));
  const before = bare.slice(0, bare.indexOf("|")).trim();
  return !/\|\s*:?-{3,}/.test(bare) ? bare : before !== "" ? before : bare.replace(/\s*\|[\s|:-]*/g, " · ").replace(/^ · | · $/g, "");
}

function submon_state(w: SubmonRow, now: number): string {
  return w.waits === "limit" ? "Usage limit · " + (w.until === null || w.until <= now ? "trying again" : "resets " + clock(w.until, now))
    : w.status === "running" ? ""
    : STATES[w.status];
}

// what it does, in words, tinted by it
export function SubmonState({ w, now }: { w: SubmonRow; now: number }): ReactNode {
  const said = submon_state(w, now);
  return said === "" ? null : <span className={"state " + (w.waits === null ? w.status : "waiting")}>{said}</span>;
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
    <span className="gauge" role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={full}>
      <i><b style={{ width: Math.min(100, full) + "%" }} /></i>{full}%
    </span>
  );
}

function SubmonHow({ w }: { w: SubmonRow }): ReactNode {
  const parts = submon_how(w);
  return parts.every((p) => p === null || p === "") ? null : <small className="how"><Dots parts={parts} /></small>;
}

export function SubmonStop({ submons, w }: { submons: SubmonRow[]; w: SubmonRow }): ReactNode {
  return <button type="button" className="round gl" aria-label={"Stop " + w.name} title="Stop" onClick={() => submon_stop(submons, w)}><StopIcon size={14} weight="fill" /></button>;
}

// the server's answer, or null when it refused (said in a note)
export async function submon_act(id: string, act: "say" | "stop" | "resume" | "archive", body: object = {}): Promise<Record<string, unknown> | null> {
  const out = await post("/api/sessions/" + id + "/" + act, body);
  if (out.ok !== true) {
    note(text_of(out.error, "Could not " + act + " the submon."));
    return null;
  }
  return out;
}

function submon_stop(submons: SubmonRow[], w: SubmonRow): void {
  const lead = led_by(submons, w).length > 0 || w.next !== null;
  const asked = lead ? "Stop " + w.name + " and its workers? They stop at once and its schedules are cancelled; worktrees and branches stay, and a message starts each again." : "Stop " + w.name + "? It stops at once; its worktree and branch stay, and a message starts it again.";
  if (confirm(asked)) {
    void submon_act(w.id, "stop");
  }
}

export function SubmonRows({ mon, ended }: { mon: string; ended: boolean }): ReactNode {
  const submons = useSubmons(mon);
  const now = useNow(submons.some(submon_live));
  const leads = submons.filter((w) => !submons.some((x) => x.id === w.parent));
  const shown = leads.filter((w) => submon_stoppable(submons, w) !== ended).flatMap((w) => [w, ...led_by(submons, w)]);
  const rows = shown.map((w) => {
    const sub = submons.some((x) => x.id === w.parent);
    const waits = submon_waits(submons, w, now);
    const stoppable = submon_stoppable(submons, w);
    return (
      <div key={w.id} className={"item work" + (sub ? " sub" : "")}>
        <Link to="/a/$agent/w/$id" params={{ agent: mon, id: w.id }} className="go">
          <SubmonFace w={w} size={sub ? 28 : 32} />
          <p>
            <span className="named"><b className="font-semibold">{w.name}</b><small><SubmonLine w={w} now={now} waits={waits} /></small></span>
            {w.task === "" ? null : <small className="task">{w.task}</small>}
            {w.last === "" ? null : <small className={w.tool ? "said call" : "said"}>{w.tool ? w.last : plain(w.last)}</small>}
            <SubmonHow w={w} />
          </p>
          {stoppable ? null : <CaretRightIcon size={16} className="self-center" />}
        </Link>
        {stoppable ? <SubmonStop submons={submons} w={w} /> : null}
      </div>
    );
  });
  return ended && rows.length > 0 ? <div className="ended"><h3>Finished</h3>{rows}</div> : rows;
}
