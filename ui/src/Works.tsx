import { CaretRightIcon, StopIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { text_of } from "../../Json.ts";
import * as Md from "../../Md.ts";
import * as View from "../../View.ts";
import { Face } from "./Avatar.tsx";
import { note, useMontroop, work_mood } from "./Montroop.ts";
import { Dots } from "./Pages.tsx";

// an agent's subagents as the app shows them: in its list of what runs,
// each lead's workers under it (each opens its page, one at work stops
// from there), and what they do

const NO_WORKS: View.SessionRow[] = [];

export function useWorks(agent: string): View.SessionRow[] {
  return useMontroop((s) => s.team.find((m) => m.id === agent)?.works ?? NO_WORKS);
}

export function work_live(w: View.SessionRow): boolean {
  return w.status === "running";
}

// the workers a lead started, newest first
export function work_workers(works: View.SessionRow[], w: View.SessionRow): View.SessionRow[] {
  return works.filter((x) => x.parent === w.id);
}

// whether a stop does something to it: it runs, has workers at work, or
// schedules that would wake it
export function work_stoppable(works: View.SessionRow[], w: View.SessionRow): boolean {
  return work_live(w) || w.next !== null || work_workers(works, w).some(work_live);
}

// what a lead waits on, in words: its workers at work and its next
// schedule; "" for nothing
function work_waits(works: View.SessionRow[], w: View.SessionRow, now: number): string {
  const n = work_workers(works, w).filter(work_live).length;
  return [n === 0 ? "" : n + (n === 1 ? " worker" : " workers") + " at work", w.next === null ? "" : "wakes " + View.clock(w.next, now)].filter((x) => x !== "").join(" · ");
}

// what a submon's face is drawn from: the same face wherever it shows
export function work_seed(w: View.SessionRow): string {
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
function work_span(w: View.SessionRow, now: number): string {
  const s = Math.max(0, Math.round(((w.ended ?? now) - w.started) / 1000));
  return s < 60 ? s + "s" : s < 3600 ? Math.floor(s / 60) + "m" : Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m";
}

export function WorkFace({ w, size }: { w: View.SessionRow; size: number }): ReactNode {
  return <Face picture="" id={work_seed(w)} mood={work_mood(w) ?? "idle"} size={size} />;
}

export const STATES: Record<View.SessionRow["status"], string> = { running: "Running", done: "Done", failed: "Failed", stopped: "Stopped" };

// its latest words without markdown's marks; of one that is a table, once
// a rule under its head shows it is one, the words before it, else its
// cells
function plain(said: string): string {
  const bare = Md.md_flat(said.replace(/^#{1,6}\s+/, ""));
  const before = bare.slice(0, bare.indexOf("|")).trim();
  return !/\|\s*:?-{3,}/.test(bare) ? bare : before !== "" ? before : bare.replace(/\s*\|[\s|:-]*/g, " · ").replace(/^ · | · $/g, "");
}

// what it does, in words: "" at work, as its face shows that
function work_state(w: View.SessionRow, now: number): string {
  return w.waits === "limit" ? "Usage limit · " + (w.until === null || w.until <= now ? "trying again" : "resets " + View.clock(w.until, now))
    : w.status === "running" ? ""
    : STATES[w.status];
}

// what it does, in words, tinted by it
export function WorkState({ w, now }: { w: View.SessionRow; now: number }): ReactNode {
  const said = work_state(w, now);
  return said === "" ? null : <span className={"state " + (w.waits === null ? w.status : "waiting")}>{said}</span>;
}

// how it runs: its model and effort, and the script that started it
function work_how(w: View.SessionRow): string[] {
  return [w.model, w.effort, w.script === "" ? "" : "script " + w.script];
}

// what it does, how long its latest run has run and what it waits on;
// how: how it runs and how full its context is too
export function WorkLine({ w, now, waits = "", how = false }: { w: View.SessionRow; now: number; waits?: string; how?: boolean }): ReactNode {
  const parts = [work_state(w, now) === "" ? null : <WorkState w={w} now={now} />, <span className="tabular-nums">{work_span(w, now)}</span>, waits];
  return <Dots parts={how ? metered([...parts, ...work_how(w)], w.meter) : parts} />;
}

// how full its context was at its latest request, as a small bar
function WorkMeter({ m }: { m: View.Meter }): ReactNode {
  const full = Math.ceil((m.tokens * 100) / m.window);
  return (
    <span className="gauge" role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={full}>
      <i><b style={{ width: Math.min(100, full) + "%" }} /></i>{full}%
    </span>
  );
}

// parts with the meter joined to the last, so a line never starts with the bar
function metered(parts: ReactNode[], m: View.Meter | null): ReactNode[] {
  const shown = parts.filter((p) => p !== null && p !== "");
  if (m === null) {
    return shown;
  }
  return shown.length === 0 ? [<WorkMeter m={m} />] : [...shown.slice(0, -1), <>{shown.at(-1)} · <WorkMeter m={m} /></>];
}

// how it runs, and how full its context is
function WorkHow({ w }: { w: View.SessionRow }): ReactNode {
  const parts = metered(work_how(w), w.meter);
  return parts.length === 0 ? null : <small className="how"><Dots parts={parts} /></small>;
}

// stops it, the same button wherever it shows
export function WorkStop({ works, w }: { works: View.SessionRow[]; w: View.SessionRow }): ReactNode {
  return <button type="button" className="round gl" aria-label={"Stop " + w.name} title="Stop" onClick={() => work_stop(works, w)}><StopIcon size={14} weight="fill" /></button>;
}

// the server's answer, or null when it refused (said in a note)
export async function work_act(id: string, act: "say" | "stop" | "resume" | "archive", body: object = {}): Promise<Record<string, unknown> | null> {
  const out = await View.post("/api/sessions/" + id + "/" + act, body);
  if (out.ok !== true) {
    note(text_of(out.error, "Could not " + act + " the submon."));
    return null;
  }
  return out;
}

function work_stop(works: View.SessionRow[], w: View.SessionRow): void {
  const lead = work_workers(works, w).length > 0 || w.next !== null;
  const asked = lead ? "Stop " + w.name + " and its workers? They stop at once and its schedules are cancelled; worktrees and branches stay, and a message starts each again." : "Stop " + w.name + "? It stops at once; its worktree and branch stay, and a message starts it again.";
  if (confirm(asked)) {
    void work_act(w.id, "stop");
  }
}

// the leads a stop does something to, or (ended) the rest, each with its
// workers under it
export function WorkRows({ agent, ended }: { agent: string; ended: boolean }): ReactNode {
  const works = useWorks(agent);
  const now = useNow(works.some(work_live));
  const leads = works.filter((w) => !works.some((x) => x.id === w.parent));
  const shown = leads.filter((w) => work_stoppable(works, w) !== ended).flatMap((w) => [w, ...work_workers(works, w)]);
  return shown.map((w) => {
    const sub = works.some((x) => x.id === w.parent);
    const waits = work_waits(works, w, now);
    const stoppable = work_stoppable(works, w);
    return (
      <div key={w.id} className={"item work" + (sub ? " sub" : "")}>
        <Link to="/a/$agent/w/$id" params={{ agent, id: w.id }} className="go">
          <WorkFace w={w} size={sub ? 28 : 32} />
          <p>
            <b className="font-semibold">{w.name}</b>
            <small><WorkLine w={w} now={now} waits={waits} /></small>
            {w.task === "" ? null : <small className="task">{w.task}</small>}
            {w.last === "" ? null : <small className={w.tool ? "said call" : "said"}>{w.tool ? w.last : plain(w.last)}</small>}
            <WorkHow w={w} />
          </p>
          {stoppable ? null : <CaretRightIcon size={16} className="self-center" />}
        </Link>
        {stoppable ? <WorkStop works={works} w={w} /> : null}
      </div>
    );
  });
}
