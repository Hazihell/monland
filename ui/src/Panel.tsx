import { AlarmIcon, ClockClockwiseIcon, GearSixIcon, ListChecksIcon, PaintBrushIcon, PlayIcon, TerminalWindowIcon, TreeStructureIcon, BrainIcon, XIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";
import { Dots, useGone } from "./Pages.tsx";
import { timer_runs, type Timer } from "../../lib/timer.ts";
import * as View from "./View.ts";
import { clock } from "../../lib/time.ts";
import type { BgJob } from "../../protocol/app.ts";
import { act, useMontroop } from "./Montroop.ts";
import { todo_left, TodoList, useTodo } from "./Todo.tsx";
import { useSubmons, submon_live, SubmonRows } from "./Submons.tsx";

// everything about one agent past its chat: what goes on for it, its memory,
// its settings; a menu dropped from its face on a phone, a column beside the
// chat on a screen wide enough

const NO_JOBS: BgJob[] = [];
const NO_TIMERS: Timer[] = [];

// the client holds one agent at a time: its jobs, timers and context are
// known only while it is that one
function useHeld(mon: string): boolean {
  return useMontroop((s) => s.mon === mon && s.loaded);
}

// how many things work for the agent now: its subagents at work and its
// background jobs; timers wait, so they don't count
export function useGoing(mon: string): number {
  return useMontroop((s) => {
    const mon_row = s.team.find((m) => m.id === mon);
    return (mon_row?.works?.filter(submon_live).length ?? 0) + (s.mon === mon ? s.jobs.length : 0);
  });
}

function useContext(mon: string): number | null {
  return useMontroop((s) => (s.mon === mon && s.talk !== null ? View.conversation_percent(s.talk) : null));
}

function Loading(): ReactNode {
  return <p className="wait px-5.5" role="status" aria-label="Loading"><i /><i /><i /></p>;
}

// the agent's subagents, background jobs and timers
export function RunList({ mon }: { mon: string }): ReactNode {
  const held = useHeld(mon);
  const submons = useSubmons(mon);
  const allJobs = useMontroop((s) => s.jobs);
  const allTimers = useMontroop((s) => s.timers);
  const jobs = held ? allJobs : NO_JOBS;
  const timers = held ? allTimers : NO_TIMERS;
  if (submons.length + jobs.length + timers.length === 0) {
    return held ? <p className="empty">Nothing runs right now.</p> : <Loading />;
  }
  return (
    <div className="pb-2">
      <SubmonRows mon={mon} ended={false} />
      {jobs.map((job) => (
        <div key={job.device + job.id} className="item">
          <TerminalWindowIcon size={18} />
          <p>Job <span className="font-mono text-[0.84em]">{job.id}</span><small>on {job.device}</small></p>
        </div>
      ))}
      {timers.map((timer) => (
        <div key={timer.id} className="item">
          {timer.run === undefined ? <AlarmIcon size={22} /> : <ClockClockwiseIcon size={22} />}
          <p>
            {timer.run === undefined || timer.text !== "" ? <span className="line-clamp-2 text-pretty">{timer.text}</span> : <span className="line-clamp-2 font-mono text-[0.84em]">{timer.run.command}</span>}
            <small>Next {clock(Date.parse(timer.at))}</small>
            <small className="one"><Dots parts={timer.cron === null ? ["Once" + timer_runs(timer)] : [<>cron <span className="font-mono text-[0.8125rem]">{timer.cron}</span></>, timer.zone + timer_runs(timer)]} /></small>
          </p>
          <button type="button" className="round gl" aria-label="Cancel the timer" title="Cancel" onClick={() => confirm("Cancel this timer?") && act({ $: "Unschedule", id: timer.id })}><XIcon size={16} weight="bold" /></button>
        </div>
      ))}
      <SubmonRows mon={mon} ended />
    </div>
  );
}

export function Todos({ mon }: { mon: string }): ReactNode {
  return useHeld(mon) ? <HeldTodos key={mon} mon={mon} /> : <Loading />;
}

function HeldTodos({ mon }: { mon: string }): ReactNode {
  const [items, send] = useTodo(useMontroop((s) => s.todo), "/api/agents/" + mon + "/todo");
  return <TodoList items={items} send={send} mon={mon} />;
}

// how full the agent's context is
export function Context({ mon, label = false }: { mon: string; label?: boolean }): ReactNode {
  const talk = useMontroop((s) => (s.mon === mon ? s.talk : null));
  if (talk === null) {
    return null;
  }
  const full = View.conversation_percent(talk);
  return (
    <>
      {label ? <h2 className="label pt-2">Context</h2> : null}
      <div className="px-5.5 pt-1 pb-2">
        <p><b className="font-display text-3xl font-extrabold tracking-tight tabular-nums">{full}%</b> <span className="text-mid">of its context</span></p>
        <div className="my-2 h-2 overflow-hidden rounded-full bg-raise" role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={full}>
          <div className="h-full rounded-full bg-act" style={{ width: Math.min(100, full) + "%" }} />
        </div>
        <p className="text-[0.875rem] text-mid">{View.conversation_tokens(talk)}</p>
      </div>
    </>
  );
}

// the agent as the head of its column, in words: the chat's header beside
// it already shows its face, and the face its mood
function Who({ mon }: { mon: string }): ReactNode {
  const mon_row = useMontroop((s) => s.team.find((m) => m.id === mon));
  return (
    <header className="mast">
      <h2>{mon_row?.name ?? ""}</h2>
      <p>{mon_row?.about ?? ""}</p>
    </header>
  );
}

// where to go from the agent, past what runs for it, which the column shows
function Places({ mon }: { mon: string }): ReactNode {
  const full = useContext(mon);
  return (
    <nav className="places" aria-label="The mon">
      <Link to="/a/$agent/memory" params={{ agent: mon }} title="Context and pins">
        <BrainIcon size={20} />Memory
        {full === null ? null : <small>{full}%</small>}
      </Link>
      <Link to="/a/$agent/tree" params={{ agent: mon }} title="All it remembers, as summaries of summaries">
        <TreeStructureIcon size={20} />Tree
      </Link>
      <hr />
      <Link to="/a/$agent/edit" params={{ agent: mon }} title="Prompt, account, MCP servers, history">
        <GearSixIcon size={20} />Mon settings
      </Link>
      <Link to="/a/$agent/look" params={{ agent: mon }} title="Draw its avatar">
        <PaintBrushIcon size={20} />Its look
      </Link>
    </nav>
  );
}

// a phone's menu of the agent's places, dropped from its face over the chat.
// Each place takes the menu's step in the history, so back from it lands on
// the chat. Leaving: it takes nothing more, and says when it is gone
export function Menu({ mon, face, close, leaving, gone }: { mon: string; face: HTMLElement | null; close: () => void; leaving: boolean; gone: () => void }): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const mon_row = useMontroop((s) => s.team.find((m) => m.id === mon));
  const going = useGoing(mon);
  const full = useContext(mon);
  const left = useMontroop((s) => (s.mon === mon && s.loaded ? todo_left(s.todo) : 0));
  const waits = useMontroop((s) => (s.mon === mon && s.loaded ? s.todo.filter((i) => i.state === "waiting").length : 0));
  const offline = useMontroop((s) => s.offline);
  const name = mon_row?.name ?? "";
  const note = offline ? "Offline" : (mon_row?.archived ?? 0) !== 0 ? "Archived" : "";
  useGone(box, leaving, gone);
  useEffect(() => {
    if (leaving) {
      face?.focus({ preventScroll: true });
    }
  }, [leaving, face]);
  useEffect(() => {
    const el = box.current;
    if (el === null || leaving) {
      return undefined;
    }
    const items = () => [...el.querySelectorAll<HTMLElement>("[role=menuitem]")];
    items()[0]?.focus({ preventScroll: true });
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" || ev.key === "Tab") {
        ev.preventDefault();
        close();
        return;
      }
      const all = items();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const from = at < 0 && ev.key === "ArrowUp" ? all.length : at;
      const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: all.length - 1 }[ev.key];
      if (to !== undefined) {
        ev.preventDefault();
        all[(to + all.length) % all.length]?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close, leaving]);
  return (
    <>
      <button type="button" className="veil" tabIndex={-1} aria-hidden inert={leaving} onClick={close} />
      <div ref={box} className={"menu" + (leaving ? " leaving" : "")} inert={leaving}>
        <p>{name}{note === "" ? null : <i>{note}</i>}</p>
        <div role="menu" aria-label={name || "The mon"}>
          <Link role="menuitem" to="/a/$agent/running" params={{ agent: mon }} replace>
            <PlayIcon size={20} />Running
            {going > 0 ? <small>{going} at work</small> : null}
          </Link>
          <Link role="menuitem" to="/a/$agent/todo" params={{ agent: mon }} replace>
            <ListChecksIcon size={20} />Todo
            {left === 0 ? null : <small><Dots parts={[waits === 0 ? "" : waits + " waiting", left === waits ? "" : left - waits + " open"]} /></small>}
          </Link>
          <Link role="menuitem" to="/a/$agent/memory" params={{ agent: mon }} replace>
            <BrainIcon size={20} />Memory
            {full === null ? null : <small>{full}%</small>}
          </Link>
          <Link role="menuitem" to="/a/$agent/tree" params={{ agent: mon }} replace>
            <TreeStructureIcon size={20} />Tree
          </Link>
          <hr />
          <Link role="menuitem" to="/a/$agent/edit" params={{ agent: mon }} replace>
            <GearSixIcon size={20} />Mon settings
          </Link>
          <Link role="menuitem" to="/a/$agent/look" params={{ agent: mon }} replace>
            <PaintBrushIcon size={20} />Its look
          </Link>
        </div>
      </div>
    </>
  );
}

// a wide screen's column beside the chat: its places, what runs for the
// agent, then its todo list, which grows down with nothing under it. What
// runs and the todo come with the chat, so only the chat says it loads
export function Panel({ mon }: { mon: string }): ReactNode {
  const held = useHeld(mon);
  return (
    <aside className="panel" aria-label="The mon">
      <Who mon={mon} />
      <Places mon={mon} />
      <Context mon={mon} />
      <h2 className="label">Running</h2>
      {held ? <RunList mon={mon} /> : <div className="h-12" />}
      <h2 className="label">Todo</h2>
      {held ? <Todos mon={mon} /> : null}
    </aside>
  );
}
