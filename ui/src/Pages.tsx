import { GearSixIcon, HandPalmIcon, PlusIcon, PushPinIcon, PushPinSlashIcon } from "@phosphor-icons/react";
import { Link, useLocation } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Pin } from "../../Pins.ts";
import type { SubmonRow } from "../../protocol/app.ts";
import type * as App from "../../protocol/app.ts";
import { Face } from "./Avatar.tsx";
import { Back } from "./Back.tsx";
import { MOODS, mood_of, show, useMontroop, submon_mood, submons_said } from "./Montroop.ts";
import { Minis, type Mini } from "./Minis.tsx";
import { submon_seed } from "./Submons.tsx";
import { Context, RunList, Todos } from "./Panel.tsx";

export function Dots({ parts }: { parts: ReactNode[] }): ReactNode {
  return <span className="dots">{parts.filter((p) => p !== null && p !== "").map((p, k) => <span key={k}>{k === 0 ? null : <i> · </i>}{p}</span>)}</span>;
}

// what is shown stays drawn, leaving, after it closes, until it says it
// is gone
export function useLeaving(on: boolean): ["on" | "leaving" | false, () => void] {
  const [kept, setKept] = useState(on);
  if (on && !kept) {
    setKept(true);
  }
  const gone = useCallback(() => setKept(false), []);
  return [on ? "on" : kept ? "leaving" : false, gone];
}

// once el, leaving, has finished its animations, gone
export function useGone(el: React.RefObject<HTMLElement | null>, leaving: boolean, gone: () => void): void {
  useEffect(() => {
    if (!leaving) {
      return undefined;
    }
    let on = true;
    void Promise.allSettled((el.current?.getAnimations() ?? []).map((move) => move.finished)).then(() => on && gone());
    return () => {
      on = false;
    };
  }, [el, leaving, gone]);
}

// " pop" once a count changed since it was first drawn, so its badge, keyed
// by the count, pops in at each change in sight: not as a page first draws
// it, nor as the same badge starts counting another agent's (of: whose)
export function usePop(n: number, of = ""): string {
  const [last, setLast] = useState({ n, of, changed: false });
  if (last.of !== of || last.n !== n) {
    setLast({ n, of, changed: last.of === of });
  }
  return last.changed ? " pop" : "";
}

// an agent's subagents that matter now, as small faces of their own
function minis_of(submons: SubmonRow[]): Mini[] {
  return submons.flatMap((w) => {
    const mood = submon_mood(w);
    return mood === null ? [] : [{ key: w.id, seed: submon_seed(w), mood }];
  });
}

// an agent as a row: its avatar acts out its mood, which only a screen
// reader hears said, and the line under its name holds its last words;
// beside its name, its subagents'
function MonItem({ m, size }: { m: App.MonRow; size: number }): ReactNode {
  const mood = useMontroop((s) => mood_of(m, s));
  const said = m.last === "" ? m.about : m.last;
  const pop = usePop(m.unread);
  const submons = m.works ?? [];
  return (
    <Link to="/a/$agent" params={{ agent: m.id }} className="ag">
      <Face picture={m.picture} id={m.id} mood={mood} size={size} />
      <div>
        <p className="named"><b>{m.name}</b><Minis items={minis_of(submons)} label={submons_said(submons)} /></p>
        <small>{MOODS[mood] === "" ? null : <span className="sr-only">{MOODS[mood] + ". "}</span>}{said}</small>
        <span className="trail">
          {m.waits.length > 0 ? <span className="waits-n" aria-label={m.waits.length + " waiting on you"}><HandPalmIcon size={16} />{m.waits.length}</span> : null}
          {m.unread > 0 ? <span key={m.unread} className={"badge" + pop} aria-label={m.unread + " unread"}>{m.unread > 99 ? "99+" : m.unread}</span> : null}
        </span>
      </div>
    </Link>
  );
}

function Waits({ side }: { side: boolean }): ReactNode {
  const n = useMontroop((s) => s.team.reduce((sum, m) => sum + (m.archived === 0 ? m.waits.length : 0), 0));
  const pop = usePop(n);
  const path = useLocation().pathname;
  const any = useMontroop((s) => s.team.some((m) => m.archived === 0));
  return (
    <Link to="/waiting" className={"waitrow" + (n === 0 ? " none" : "")} aria-current={side && path === "/" && any ? "page" : undefined}>
      <HandPalmIcon size={22} />
      <span>Waiting on you</span>
      <b key={n} className={"badge" + pop}>{n}</b>
    </Link>
  );
}

// the home screen: every agent with what it does now and its last words;
// on a wide screen, the list beside the open chat
export function Mons({ side = false }: { side?: boolean }): ReactNode {
  const team = useMontroop((s) => s.team).filter((m) => m.archived === 0);
  return (
    <section className={side ? "list" : "page"}>
      <header className="head">
        <h1>Mons</h1>
        <Link to="/new" className="round gl" aria-label="New mon"><PlusIcon size={22} weight="bold" /></Link>
        <Link to="/settings" className="round gl" aria-label="Montroop's settings"><GearSixIcon size={22} /></Link>
      </header>
      <Waits side={side} />
      <div className="scroll mons">
        {team.map((m) => <MonItem key={m.id} m={m} size={side ? 56 : 68} />)}
      </div>
    </section>
  );
}

// hold the agent for one of its pages, without its chat counted read
function useHold(mon: string): void {
  useEffect(() => {
    show(mon, false);
    return () => show(null);
  }, [mon]);
}

// what goes on for one agent without the owner: its subagents, background
// jobs and timers
export function Running({ mon }: { mon: string }): ReactNode {
  const name = useMontroop((s) => s.team.find((m) => m.id === mon)?.name ?? "");
  useHold(mon);
  return (
    <section className="page">
      <header className="head">
        <Back to={"/a/" + mon} label="Back to the chat" />
        <h1>Running</h1>
      </header>
      {name === "" ? null : <p className="lede">{name}'s submons, background jobs and timers.</p>}
      <div className="scroll"><RunList mon={mon} /></div>
    </section>
  );
}

export function Todo({ mon }: { mon: string }): ReactNode {
  const name = useMontroop((s) => s.team.find((m) => m.id === mon)?.name ?? "");
  useHold(mon);
  return (
    <section className="page">
      <header className="head">
        <Back to={"/a/" + mon} label="Back to the chat" />
        <h1>Todo</h1>
      </header>
      {name === "" ? null : <p className="lede">{name} keeps its plan here, and what you leave for later.</p>}
      <div className="scroll"><Todos mon={mon} /></div>
    </section>
  );
}

// a pin's line under its text: who it holds for, how long, when last used
function pin_note(pin: Pin, names: Map<string, string>): ReactNode {
  const scope = pin.mons === null ? "Shared" : pin.mons.map((id) => names.get(id) ?? id).join(", ");
  return <small><Dots parts={[scope, pin.until === null ? "lasting" : "until " + pin.until, "used " + pin.used]} /></small>;
}

export function MemoryHead({ mon }: { mon: string }): ReactNode {
  const name = useMontroop((s) => s.team.find((m) => m.id === mon)?.name ?? "");
  return (
    <>
      <header className="head">
        <Back to={"/a/" + mon} label="Back to the chat" />
        <h1>Memory</h1>
      </header>
      {name === "" ? null : <p className="lede">{name}'s context and memory.</p>}
      <nav className="seg gl mb-2" aria-label="Memory">
        <Link to="/a/$agent/memory" params={{ agent: mon }} replace>Pins</Link>
        <Link to="/a/$agent/tree" params={{ agent: mon }} hash="view" replace activeOptions={{ includeHash: true }}>View</Link>
        <Link to="/a/$agent/tree" params={{ agent: mon }} replace activeOptions={{ includeHash: true }}>Tree</Link>
      </nav>
    </>
  );
}

// what is kept: how full the agent's context is, and the pins, each
// shared or held for some agents, shown all or one scope's (filter: null
// for all, "" for the shared ones, else an agent's id)
export function Memory({ mon }: { mon: string }): ReactNode {
  const team = useMontroop((s) => s.team);
  const [pins, setPins] = useState<Pin[] | null | undefined>(undefined);
  const [filter, setFilter] = useState<string | null>(null);
  const names = new Map(team.map((m) => [m.id, m.name]));
  const context = useMontroop((s) => s.mon === mon && s.talk !== null);
  const all = pins ?? [];
  const scopes: [string | null, string][] = [
    [null, "All"],
    ...(all.some((p) => p.mons === null) ? [["", "Shared"] as [string, string]] : []),
    ...team.filter((m) => all.some((p) => p.mons?.includes(m.id) === true)).map((m): [string, string] => [m.id, m.name]),
  ];
  const on = scopes.some(([key]) => key === filter) ? filter : null;
  const shown = all.filter((p) => on === null || (on === "" ? p.mons === null : p.mons?.includes(on) === true));
  useHold(mon);
  const load = (unpin: number | null) => {
    const init = unpin === null ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unpin }) };
    void fetch("/api/pins", init).then((res) => (res.ok ? (res.json() as Promise<Pin[]>) : null), () => null).then(setPins);
  };
  useEffect(() => load(null), []);
  return (
    <section className="page">
      <MemoryHead mon={mon} />
      <div className="scroll">
        <Context mon={mon} label />
        {context ? <h2 className="label">Pins</h2> : null}
        <p className="lede pb-3">What your mons learned about you and keep outside the memory's compression, shared with every mon or held for a few.</p>
        {scopes.length < 3 ? null : (
          <div className="chips pb-2" role="group" aria-label="Show the pins of">
            {scopes.map(([key, text]) => <button key={key ?? "all"} type="button" aria-pressed={key === on} onClick={() => setFilter(key)}>{text}</button>)}
          </div>
        )}
        {pins === undefined ? null
          : pins === null ? <p className="lede">Could not read the pins. <button type="button" className="font-semibold text-act-ink underline" onClick={() => load(null)}>Try again</button></p>
          : pins.length === 0 ? <p className="empty">None yet. A mon pins what you teach it for good, for every mon or only the ones it fits.</p>
          : shown.map((pin) => (
            <div key={pin.id} className="item">
              <PushPinIcon size={20} />
              <p>{pin.text}{pin_note(pin, names)}</p>
              <button type="button" className="round gl" aria-label="Unpin" title="Unpin" onClick={() => confirm("Unpin this? Mons stop following it.") && load(pin.id)}><PushPinSlashIcon size={18} /></button>
            </div>
          ))}
      </div>
    </section>
  );
}
