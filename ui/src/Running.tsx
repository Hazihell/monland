import { ClockClockwiseIcon, AlarmIcon, StopIcon, TerminalWindowIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { useState, type ReactNode } from "react";
import { figures, n_of, size, uses } from "../../lib/figures.ts";
import { going, type Row, type Tree } from "../../lib/tree.ts";
import { clock } from "../../lib/time.ts";
import { timer_every, timer_read, timer_runs, type StoredTimer } from "../../lib/timer.ts";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import type { MonRow, SubmonRow } from "../../protocol/app.ts";
import type { OutsideRow, Reading, Uses } from "../../protocol/command.ts";
import { Ask } from "./Ask.tsx";
import { Back } from "./Back.tsx";
import { Blank } from "./Blank.tsx";
import { Command } from "./Command.tsx";
import { Dots } from "./Dots.tsx";
import { EndedToday, Fold, type Open, Rail, Still } from "./Ended.tsx";
import { useFold } from "./folds.ts";
import { Button, Item, ItemContent, ItemDescription, ItemMedia, ItemTitle, Spinner } from "./kit/kit.ts";
import { drawn as drawn_of, drawn_in, row_drawn, type Seen, useLook } from "./look.ts";
import { BESIDE, useMedia } from "./media.ts";
import { act, note, useMonland } from "./monland.ts";
import { type Page, ran, type Runs, useRunning } from "./running.ts";
import { useSubmons } from "./Submons.tsx";
import { Deleted, Inside, MonNode } from "./Tree.tsx";

const of_team: Open = (command) => ({ to: "/pc/$command", params: { command } });
const of_mon = (mon: string): Open => (command) => ({ to: "/m/$mon/running/$command", params: { mon, command } });

const Idle = () => <p className="px-5.5 py-6 text-center text-muted-foreground">Nothing runs right now.</p>;

function Line({ children }: { children: ReactNode }): ReactNode {
  return <div className="h-lh overflow-hidden text-sm text-muted-foreground tabular-nums">{children}</div>;
}

function Group({ name, children }: { name: string; children: ReactNode }): ReactNode {
  return (
    <section className="pb-2">
      <h2 className="px-5.5 pt-2.5 pb-0.5 font-sans text-sm font-semibold text-muted-foreground">{name}</h2>
      {children}
    </section>
  );
}

const STOPS: Record<OutsideRow["kind"], string> = {
  service   : "It ends at once and doesn't start again with the computer.",
  timer     : "It ends at once, with what it runs now, and doesn't start again with the computer.",
  cron      : "It doesn't run again. A crontab's line becomes a comment and a script stays, but can't be run, so you can put it back. What it runs now goes on.",
  at        : "It's removed and won't run.",
  container : "The container ends, and only it.",
};

const same_outside = (a: OutsideRow, b: OutsideRow) => a.device === b.device && a.id === b.id;

function useOutside(page: Page, arrival: Page | null): OutsideRow[] {
  const [held, setHeld] = useState({ page, arrival, rows: page.outside });
  if (held.page === page && held.arrival === arrival) {
    return held.rows;
  }
  const was = held.arrival === arrival ? held.rows : [];
  const rows = [...was.map((row) => page.outside.find((x) => same_outside(x, row)) ?? row), ...page.outside.filter((row) => !was.some((x) => same_outside(x, row)))];
  setHeld({ page, arrival, rows });
  return rows;
}

function OutsideRowOf({ row, gone, now, again }: { row: OutsideRow; gone: boolean; now: number; again: () => Promise<void> }): ReactNode {
  const [did, setDid] = useState<"stopping" | "stop" | "mine" | null>(null);
  const tell = (what: "stop" | "mine", failed: string) => async () => {
    setDid(what === "stop" ? "stopping" : what);
    const out = await post("/api/outside", { device: row.device, id: row.id, do: what });
    setDid(out.ok === true ? what : null);
    if (out.ok !== true) {
      note(text_of(out.error, failed));
    }
    await again();
    return true;
  };
  if (gone) {
    return (
      <div className="mx-1.5 flex min-h-14 items-start gap-3 px-4 py-2 text-muted-foreground">
        <span className="grid w-8 shrink-0 place-items-center pt-0.5 text-dim"><WarningCircleIcon size={20} /></span>
        <span className="min-w-0 flex-1"><span className="block font-medium wrap-anywhere">{row.name}</span><span className="block text-sm">{did === "stopping" ? "Stopping" : did === "stop" ? "You stopped it" : did === "mine" ? "It's yours" : "It's over"}</span></span>
      </div>
    );
  }
  return (
    <div className="mx-1.5 flex items-start gap-2 px-4">
      <Ask title={"Is " + row.name + " yours?"} about="Then it isn't listed here again." verb="It's mine" no="Not mine" bad={false} yes={tell("mine", "It couldn't be kept.")}>
        <Item size="xs" className="min-w-0 flex-1 flex-nowrap items-start gap-3 px-0 py-2 text-start" render={<button type="button" />}>
          <ItemMedia className="w-8 pt-0.5 text-destructive"><WarningCircleIcon size={20} weight="fill" /></ItemMedia>
          <ItemContent className="min-w-0 gap-0.5!">
            <ItemTitle className="line-clamp-none w-full wrap-anywhere">{row.name}</ItemTitle>
            <Line><Dots parts={[row.kind === "container" ? "container" : row.kind === "cron" ? "cron" : null, row.since === null ? null : "since " + clock(row.since, now), row.device === "" ? null : "on " + row.device, "Is this yours?"]} /></Line>
          </ItemContent>
        </Item>
      </Ask>
      <Ask hint="Stop" title={"Stop " + row.name + "?"} about={STOPS[row.kind]} verb="Stop" no="Let it run" yes={tell("stop", "It couldn't be stopped.")}>
        <Button variant="outline" size="icon-lg" className="my-1.5 size-11 shrink-0 in-[.offline]:opacity-45" aria-label={"Stop " + row.name}><StopIcon weight="fill" /></Button>
      </Ask>
    </div>
  );
}

const SHADES = ["bg-act", "bg-act/55", "bg-act/30", "bg-act/75", "bg-act/42"];

type Part = { key: string; name: string; n: number; shade: string };

const percent = (use: Uses | null) => Math.round((use?.cpu ?? 0) * 100);

function parts_of({ mons, monland, others }: Tree, team: MonRow[], shown: Set<string>): Part[] {
  const listed = team.filter((m) => shown.has(m.id));
  return [
    ...listed.map((m, i) => ({ key: m.id, name: m.name, n: percent(mons.find((x) => x.id === m.id)?.uses ?? null), shade: SHADES[i % SHADES.length] })),
    { key: "monland", name: listed.some((m) => m.name === "Monland") ? "Monland itself" : "Monland", n: percent(monland), shade: "bg-dim/70" },
    { key: "others", name: "Other programs", n: percent(others), shade: "bg-dim/35" },
  ];
}

function Figure({ hot = false, value, label }: { hot?: boolean; value: string; label: string }): ReactNode {
  return <div><div className={cn("font-heading text-lg/6 font-bold whitespace-nowrap tabular-nums", hot && "text-destructive")}>{value}</div><div className="text-sm text-muted-foreground">{label}</div></div>;
}

function Computer({ pc, parts }: { pc: Reading; parts: Part[] }): ReactNode {
  const all = figures(pc);
  return (
    <div className="px-5.5 pb-4">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(4.75rem,1fr))] gap-2 pb-3.5">
        {all.cpu === null ? null : <Figure value={all.cpu.n + "%"} label="CPU" />}
        {all.temp === null ? null : <Figure hot={all.temp.hot} value={all.temp.n + " °C"} label="Temp" />}
        {pc.memory === null ? null : <Figure hot={all.memory?.hot} value={size(pc.memory.total - pc.memory.free)} label={"of " + Math.round(pc.memory.total / 2 ** 30) + " RAM"} />}
        {pc.disk === null ? null : <Figure hot={all.disk?.hot} value={size(pc.disk.free)} label="Disk free" />}
      </div>
      {parts.length === 0 ? null : (
        <>
          <div className="mt-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-secondary" aria-hidden="true">{parts.map((p) => (p.n === 0 ? null : <i key={p.key} className={cn("h-full", p.shade)} style={{ width: p.n + "%" }} />))}</div>
          <ul className="mt-2 flex flex-wrap gap-x-3.5 gap-y-0.5 text-sm text-muted-foreground tabular-nums" aria-label="CPU used by">{parts.map((p) => <li key={p.key} className="inline-flex max-w-full items-center gap-1.5"><i className={cn("size-2 shrink-0 rounded-full", p.shade)} /><span className="truncate">{p.name}</span> <span className="min-w-[3ch]">{p.n}%</span></li>)}</ul>
        </>
      )}
    </div>
  );
}

type Shows = { runs: Runs; seen: Seen; open: Open; on: string | undefined; beside: Row | undefined };

const NO_SUBMONS: SubmonRow[] = [];

const ended_only = (beside: Row | undefined, rows: Row[]) => (beside !== undefined && ran(beside) && !rows.some((row) => row.id === beside.id) ? beside : undefined);

const cut_ids = (arrival: Page | null) => arrival?.cut.map((r) => r.id) ?? [];

function List({ at, seen, why, children }: { at: string[]; seen: Seen; why: string | null; children: ReactNode }): ReactNode {
  return (
    <div onPointerLeave={(ev) => ev.pointerType === "mouse" && ev.currentTarget.querySelector(":focus-visible:not(input)") === null && seen.let_go(null)}>
      <Still at={[why === null ? "" : "why", ...at]} by_hand={seen.folds}>
        {why === null ? null : <p className="px-5.5 pb-2 text-muted-foreground" role="status">{why}</p>}
        {children}
      </Still>
    </div>
  );
}

function TeamList({ page, shows: { runs, seen, open, on, beside } }: { page: Page; shows: Shows }): ReactNode {
  const team = useMonland((s) => s.team);
  const [listed, setListed] = useState<Set<string>>(new Set());
  const [fold, turn] = useFold("deleted");
  const outside = useOutside(page, runs.arrival);
  const { arrival, again, rows } = runs;
  const { all, now } = seen;
  const groups = seen.look.mons.flatMap((id) => all.mons.find((m) => m.id === id) ?? []);
  const shown = all.mons.filter((m) => percent(m.uses) > 0).map((m) => m.id);
  if (shown.some((id) => !listed.has(id))) {
    setListed(new Set([...listed, ...shown]));
  }
  if (team.length === 0) {
    return <Spinner className="mx-5.5 my-2 text-muted-foreground" />;
  }
  const parts = page.shares === null ? [] : parts_of(all, team, listed);
  const drawn = { seen, open, on, again };
  const orphans = seen.rows.filter((r) => !team.some((m) => m.id === r.mon));
  const left = orphans.filter((row) => !ran(row)).length;
  return (
    <List seen={seen} why={runs.why} at={[...parts.map((p) => p.key), ...groups.flatMap((g) => drawn_of(g, seen)), "", ...(orphans.length === 0 ? [] : ["deleted", ...(fold === "open" ? orphans.map(row_drawn) : [])]), ...outside.map((r) => r.id), "", ...cut_ids(arrival)]}>
      <Computer pc={page.pc} parts={parts} />
      {groups.length + orphans.length + outside.length === 0 ? <Idle /> : null}
      {groups.map((group) => <MonNode key={group.id} group={group} drawn={drawn} />)}
      {orphans.length === 0 ? null : <Fold icon={<TerminalWindowIcon size={20} />} name={new Set(orphans.map((row) => row.mon)).size === 1 ? "A deleted mon" : "Deleted mons"} parts={[left > 0 ? n_of(left, "command") : n_of(orphans.length, "command") + " ended"]} open={fold === "open"} marked={orphans.some((row) => row.id === on)} turn={(to) => { to ? seen.opened({ submons: [], commands: orphans }) : runs.let_go((row) => orphans.some((x) => x.id === row.id)); turn(to); }}><Deleted rows={orphans} drawn={drawn} /></Fold>}
      {outside.length === 0 ? null : <Group name="Started outside Monland">{outside.map((row) => <OutsideRowOf key={row.device + " " + row.id} row={row} gone={!page.outside.some((x) => same_outside(x, row))} now={now} again={again} />)}</Group>}
      <EndedToday mon={null} page={page} arrival={arrival} submons={NO_SUBMONS} open={open} on={on} beside={ended_only(beside, rows)} />
    </List>
  );
}

function TimerRow({ timer: stored }: { timer: StoredTimer }): ReactNode {
  const timer = timer_read(stored);
  const label = timer.$ === "wake" ? timer.text : timer.label;
  return (
    <div className="mx-1.5 flex items-center gap-2 px-4">
      <Item size="xs" className="min-w-0 flex-1 flex-nowrap items-start gap-3 px-0 py-2">
        <ItemMedia className="w-7 pt-0.5 text-dim">{timer.$ === "wake" ? <AlarmIcon size={20} /> : <ClockClockwiseIcon size={20} />}</ItemMedia>
        <ItemContent className="min-w-0 gap-0.5!">
          <ItemTitle className={cn("line-clamp-none wrap-anywhere in-[.panel]:text-sm", timer.$ === "run" && label === "" && "font-mono text-[0.84em]")}>{timer.$ === "run" && label === "" ? timer.run.command : label}</ItemTitle>
          <ItemDescription className="line-clamp-none">{next(Date.parse(timer.at)) + ", " + timer_every(timer) + timer_runs(timer)}</ItemDescription>
        </ItemContent>
      </Item>
      <Ask hint="Cancel" title="Cancel this timer?" verb="Cancel the timer" no="Keep it" yes={() => act({ $: "Unschedule", id: timer.id })}>
        <Button variant="outline" className="h-11 in-[.offline]:opacity-45" aria-label="Cancel the timer">Cancel</Button>
      </Ask>
    </div>
  );
}

function next(at: number): string {
  const day = (days: number) => new Date(new Date().setDate(new Date().getDate() + days)).toDateString();
  const on = new Date(at).toDateString();
  return on === day(0) ? "Today " + clock(at) : on === day(1) ? "Tomorrow " + clock(at, at) : clock(at);
}

const NO_TIMERS: StoredTimer[] = [];

function Timers({ mon, timers }: { mon: string; timers: StoredTimer[] }): ReactNode {
  const [fold, turn] = useFold("timers " + mon);
  const rows = timers.map((t) => <TimerRow key={t.id} timer={t} />);
  if (rows.length < 2) {
    return rows;
  }
  const first = next(Math.min(...timers.map((t) => Date.parse(t.at))));
  return <Fold icon={<ClockClockwiseIcon size={20} />} name={n_of(rows.length, "timer")} parts={["Next: " + first.replace(/^T/, "t")]} open={fold === "open"} turn={turn}><Rail>{rows}</Rail></Fold>;
}

// as tall as a list with nothing in it, so what stands under it doesn't move when the answer comes
function Waiting(): ReactNode {
  return (
    <div className="relative">
      <Spinner className="absolute mx-5.5 my-2 text-muted-foreground" />
      <div className="invisible"><div className="h-8" /><Idle /><div className="h-14" /></div>
    </div>
  );
}

function MonList({ mon, shows: { runs: { page, arrival, rows, why, again }, seen, open, on, beside } }: { mon: string; shows: Shows }): ReactNode {
  const submons = useSubmons(mon);
  const m = useMonland((s) => s.team.find((x) => x.id === mon));
  const mine = useMonland((s) => s.mon === mon && s.loaded);
  const all = useMonland((s) => s.timers);
  const timers = mine ? all : NO_TIMERS;
  const group = seen.all.mons.find((x) => x.id === mon);
  if (!mine || m === undefined || group === undefined || (page === null && why === null)) {
    return <Waiting />;
  }
  const drawn = { seen, open, on, again };
  const { submons: live, commands } = going(group);
  const idle = !m.busy && live.length + commands.length === 0;
  return (
    <List seen={seen} why={why} at={[...drawn_in(group, seen), "", ...(timers.length > 1 ? ["timers"] : timers.map((t) => t.id)), "", ...cut_ids(arrival)]}>
      {page?.shares == null ? null : <p className="min-h-8 px-5.5 pb-2 text-muted-foreground tabular-nums">{idle || group.uses === null ? null : m.name + " uses " + uses(group.uses).join(" and ") + " now."}</p>}
      {page !== null && group.submons.length + group.commands.length + timers.length === 0 ? <Idle /> : null}
      {group.submons.length + group.commands.length === 0 ? null : <div className="mx-1.5"><Inside group={group} name={m.name} drawn={drawn} /></div>}
      <Timers mon={mon} timers={timers} />
      {page === null ? null : <EndedToday mon={mon} page={page} arrival={arrival} submons={submons} open={open} on={on} beside={ended_only(beside, rows)} />}
    </List>
  );
}

export function RunList({ mon }: { mon: string }): ReactNode {
  const runs = useRunning(mon);
  return <MonList mon={mon} shows={{ runs, seen: useLook(runs), open: of_mon(mon), on: undefined, beside: undefined }} />;
}

export function Commands({ mon, head }: { mon: string | null; head: ReactNode }): ReactNode {
  const id = useParams({ strict: false, select: (p) => p.command });
  const beside = useMedia(BESIDE);
  const runs = useRunning(mon);
  const seen = useLook(runs);
  const [first, setFirst] = useState<string | null>(null);
  const [read, setRead] = useState<Row>();
  const { page, arrival, rows, why } = runs;
  const longest = arrival === null ? undefined : rows.at(0)?.id;
  if (first === null && longest !== undefined) {
    setFirst(longest);
  }
  const back = mon === null ? "/pc" : "/m/" + mon + "/running";
  const on = beside ? id ?? first ?? undefined : undefined;
  const shows = { runs, seen, open: mon === null ? of_team : of_mon(mon), on, beside: read?.id === on ? read : undefined };
  const list = mon !== null ? <MonList mon={mon} shows={shows} />
    : page !== null ? <TeamList page={page} shows={shows} />
    : why !== null ? <Blank>{why}</Blank>
    : <Spinner className="mx-5.5 my-2 text-muted-foreground" />;
  if (!beside) {
    // the list stays, so it is where it was on the way back
    return (
      <>
        <section className={cn("page", id !== undefined && "hidden")}>{head}<div className="scroll">{list}</div></section>
        {id === undefined ? null : <section className="page"><Command key={id} id={id} back={back} /></section>}
      </>
    );
  }
  return (
    <section className="page pb-0!">
      <div className="grid min-h-0 flex-1 grid-cols-[27rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
        <div className="flex min-h-0 flex-col border-r border-border">{head}<div className="scroll">{list}</div></div>
        <div className="flex min-h-0 min-w-0 flex-col">{on !== undefined ? <Command key={on} id={on} back={null} read={setRead} /> : arrival === null ? null : <p className="m-auto text-muted-foreground">Choose a command to see its output.</p>}</div>
      </div>
    </section>
  );
}

export function ThisPc(): ReactNode {
  return <Commands mon={null} head={<header className="head"><Back to="/" label="Back to your mons" /><h1>This PC</h1></header>} />;
}
