import { CaretRightIcon, ClockClockwiseIcon, HourglassIcon, AlarmIcon, StopIcon, TerminalWindowIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { Link, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { useState, type ReactNode } from "react";
import { figures, lasted, percents, size, uses } from "../../lib/figures.ts";
import { clock } from "../../lib/time.ts";
import { timer_every, timer_read, timer_runs, type StoredTimer } from "../../lib/timer.ts";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import type { SubmonRow } from "../../protocol/app.ts";
import type { OutsideRow, Reading, Shares } from "../../protocol/command.ts";
import { Ask } from "./Ask.tsx";
import { Face } from "./Avatar.tsx";
import { Back } from "./Back.tsx";
import { Blank } from "./Blank.tsx";
import { Command } from "./Command.tsx";
import { Dots } from "./Dots.tsx";
import { EndedToday, type Open, Still } from "./Ended.tsx";
import { Button, Item, ItemContent, ItemDescription, ItemMedia, ItemTitle, Spinner } from "./kit/kit.ts";
import { BESIDE, useMedia } from "./media.ts";
import { act, note, useMonland } from "./monland.ts";
import { ending, ran, type Page, useRunning, waiting, type Row } from "./running.ts";
import { StopCommand } from "./StopCommand.tsx";
import { SubmonRows, submon_live, submon_troubled, useNow, useSubmons } from "./Submons.tsx";

const of_team: Open = (command) => ({ to: "/pc/$command", params: { command } });
const of_mon = (mon: string): Open => (command) => ({ to: "/m/$mon/running/$command", params: { mon, command } });

function Line({ children }: { children: ReactNode }): ReactNode {
  return <div className="h-lh overflow-hidden text-sm text-muted-foreground tabular-nums">{children}</div>;
}

const Whose = ({ children }: { children: string }) => <span className="inline-block max-w-40 truncate align-bottom">{children}</span>;

function CommandRow({ row, now, mine, open, on, again }: { row: Row; now: number; mine: boolean; open: Open; on: boolean; again: () => Promise<void> }): ReactNode {
  const mon = useMonland((s) => s.team.find((m) => m.id === row.mon)?.name ?? "");
  const over = ran(row);
  const end = over ? ending(row, now) : null;
  const who = row.submon_name ?? (over && !mine ? mon : undefined);
  const place = row.device === "" ? null : "on " + row.device;
  const parts = over
    ? [end === null ? null : <span className={end.bad ? "font-semibold text-destructive" : undefined}>{end.said}</span>, who === undefined ? null : <Whose>{who}</Whose>, clock(row.at, now), row.waits === true ? "never started" : row.how.$ === "cut" ? null : "took " + lasted(row.at - row.since), place]
    : [who === undefined ? null : <Whose>{who}</Whose>, ...(waiting(row) ? ["waits for room"] : [lasted(now - row.since), row.stays === true ? "stays on" : null, row.port === undefined ? null : "port " + row.port]), ...(row.use === null || waiting(row) || row.stays === true ? [] : uses(row.use)), row.away === true ? row.device + " is offline" : place];
  return (
    <div className={cn("mx-1.5 flex items-center gap-2 rounded-2xl px-4", on && "bg-muted")}>
      <Item size="xs" className="min-w-0 flex-1 flex-nowrap items-start gap-3 px-0 py-2" render={<Link {...open(row.id)} aria-current={on ? "page" : undefined} />}>
        <ItemMedia className="w-7 pt-0.5 text-dim">{waiting(row) ? <HourglassIcon size={20} /> : <TerminalWindowIcon size={20} />}</ItemMedia>
        <ItemContent className="min-w-0 gap-0.5!">
          <ItemTitle className="line-clamp-2 w-full wrap-anywhere in-[.panel]:text-sm">{row.name}</ItemTitle>
          <Line><Dots parts={parts} /></Line>
          {row.last === undefined || row.waits === true ? null : <div className={cn("truncate font-mono text-xs/5", row.last === "" ? "text-muted-foreground" : "text-foreground")}>{row.last === "" ? "No output yet" : row.last}</div>}
        </ItemContent>
        {over ? <CaretRightIcon size={16} className="me-3 shrink-0 self-center text-dim" /> : null}
      </Item>
      {over ? null : <StopCommand row={row} stopped={again}><Button variant="outline" size="icon-lg" className="in-[.offline]:opacity-45" aria-label={"Stop " + row.name}><StopIcon weight="fill" /></Button></StopCommand>}
    </div>
  );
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
  cron      : "Its line in the crontab becomes a comment, so you can put it back. What it runs now goes on.",
  at        : "It's removed and won't run.",
  container : "The container ends, and only it.",
};

function OutsideRowOf({ row, now, again }: { row: OutsideRow; now: number; again: () => Promise<void> }): ReactNode {
  const tell = (what: "stop" | "mine", failed: string) => async () => {
    const out = await post("/api/outside", { device: row.device, id: row.id, do: what });
    if (out.ok !== true) {
      note(text_of(out.error, failed));
    }
    await again();
    return true;
  };
  return (
    <div className="mx-1.5 flex items-center gap-2 px-4">
      <Ask title={"Is " + row.name + " yours?"} about="Then it isn't listed here again." verb="It's mine" no="Not mine" bad={false} yes={tell("mine", "It couldn't be kept.")}>
        <Item size="xs" className="min-w-0 flex-1 flex-nowrap items-start gap-3 px-0 py-2 text-start" render={<button type="button" />}>
          <ItemMedia className="w-7 pt-0.5 text-destructive"><WarningCircleIcon size={20} weight="fill" /></ItemMedia>
          <ItemContent className="min-w-0 gap-0.5!">
            <ItemTitle className="line-clamp-2 w-full wrap-anywhere">{row.name}</ItemTitle>
            <Line><Dots parts={[row.kind === "container" ? "container" : row.kind === "cron" ? "crontab" : null, row.since === null ? null : "since " + clock(row.since, now), row.device === "" ? null : "on " + row.device, "Is this yours?"]} /></Line>
          </ItemContent>
        </Item>
      </Ask>
      <Ask hint="Stop" title={"Stop " + row.name + "?"} about={STOPS[row.kind]} verb="Stop" no="Let it run" yes={tell("stop", "It couldn't be stopped.")}>
        <Button variant="outline" size="icon-lg" className="in-[.offline]:opacity-45" aria-label={"Stop " + row.name}><StopIcon weight="fill" /></Button>
      </Ask>
    </div>
  );
}

const SHADES = ["bg-act", "bg-act/55", "bg-act/30", "bg-act/75", "bg-act/42"];

type Part = { key: string; name: string; n: number; shade: string };

function parts_of(shares: Shares, names: Map<string, string>, shown: Set<string>): Part[] {
  const { mons, monland, others } = percents(shares);
  const listed = [...names].filter(([id]) => shown.has(id) || (mons.get(id as Shares["mons"][number]["mon"]) ?? 0) > 0);
  return [
    ...listed.map(([id, name], i) => ({ key: id, name, n: mons.get(id as Shares["mons"][number]["mon"]) ?? 0, shade: SHADES[i % SHADES.length] })),
    { key: "monland", name: listed.some(([, name]) => name === "Monland") ? "Monland itself" : "Monland", n: monland, shade: "bg-dim/70" },
    { key: "others", name: "Other programs", n: others, shade: "bg-dim/35" },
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

const NO_SUBMONS: SubmonRow[] = [];

function TeamList({ page, arrival, rows, open, on, again }: { page: Page; arrival: Page | null; rows: Row[]; open: Open; on: string | undefined; again: () => Promise<void> }): ReactNode {
  const team = useMonland((s) => s.team);
  const now = useNow(true);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const using = page.shares === null ? [] : [...percents(page.shares).mons].filter(([, n]) => n > 0).map(([id]) => id);
  const shown = [...rows.map((r) => r.mon), ...using];
  if (shown.some((id) => !seen.has(id))) {
    setSeen(new Set([...seen, ...shown]));
  }
  if (team.length === 0) {
    return <Spinner className="mx-5.5 my-2 text-muted-foreground" />;
  }
  const parts = page.shares === null ? [] : parts_of(page.shares, new Map(team.map((m) => [m.id, m.name])), seen);
  const row_of = (row: Row) => <CommandRow key={row.id} row={row} now={now} mine={false} open={open} on={row.id === on} again={again} />;
  const orphans = rows.filter((r) => !team.some((m) => m.id === r.mon));
  return (
    <Still at={[...parts.map((p) => p.key), ...rows.map((r) => r.id), "", ...page.outside.map((r) => r.id), "", ...arrival?.cut.map((r) => r.id) ?? []]}>
      <Computer pc={page.pc} parts={parts} />
      {rows.length + page.outside.length === 0 ? <Blank>Nothing runs right now.</Blank> : null}
      {team.filter((m) => rows.some((r) => r.mon === m.id)).map((m) => {
        const use = page.shares?.mons.find((x) => x.mon === m.id);
        return (
          <section key={m.id} className="pb-2" aria-label={m.name}>
            <div className="flex items-center gap-3 px-5.5 pt-2.5 pb-0.5">
              <Face picture={m.picture} id={m.id} mood="working" size={30} />
              <h2 className="min-w-0 truncate font-heading text-lg/7 font-bold tracking-[-0.015em]">{m.name}</h2>
              {use === undefined ? null : <span className="ms-auto shrink-0 text-sm text-muted-foreground tabular-nums">{uses(use).join(" · ")}</span>}
            </div>
            {rows.filter((r) => r.mon === m.id).map(row_of)}
          </section>
        );
      })}
      {orphans.length === 0 ? null : <Group name="Of a deleted mon">{orphans.map(row_of)}</Group>}
      {page.outside.length === 0 ? null : <Group name="Started outside Monland">{page.outside.map((row) => <OutsideRowOf key={row.device + " " + row.id} row={row} now={now} again={again} />)}</Group>}
      <EndedToday mon={null} page={page} arrival={arrival} submons={NO_SUBMONS} open={open} on={on} />
    </Still>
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
          <ItemTitle className={cn("line-clamp-2 wrap-anywhere in-[.panel]:text-sm", timer.$ === "run" && label === "" && "font-mono text-[0.84em]")}>{timer.$ === "run" && label === "" ? timer.run.command : label}</ItemTitle>
          <ItemDescription className="line-clamp-none">{next(Date.parse(timer.at)) + ", " + timer_every(timer) + timer_runs(timer)}</ItemDescription>
        </ItemContent>
      </Item>
      <Ask hint="Cancel" title="Cancel this timer?" verb="Cancel the timer" no="Keep it" yes={() => act({ $: "Unschedule", id: timer.id })}>
        <Button variant="outline" className="h-10 in-[.offline]:opacity-45" aria-label="Cancel the timer">Cancel</Button>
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

// as tall as a list with nothing in it, so what stands under it doesn't move when the answer comes
function Waiting(): ReactNode {
  return (
    <div className="relative">
      <Spinner className="absolute mx-5.5 my-2 text-muted-foreground" />
      <div className="invisible"><Blank>Nothing runs right now.</Blank><div className="h-14" /></div>
    </div>
  );
}

function MonList({ mon, held: { page, arrival, rows, why, again }, open, on }: { mon: string; held: ReturnType<typeof useRunning>; open: Open; on: string | undefined }): ReactNode {
  const submons = useSubmons(mon);
  const mine = useMonland((s) => s.mon === mon && s.loaded);
  const all = useMonland((s) => s.timers);
  const timers = mine ? all : NO_TIMERS;
  const now = useNow(rows.length > 0);
  if (!mine || (page === null && why === null)) {
    return <Waiting />;
  }
  const row_of = (row: Row) => <CommandRow key={row.id} row={row} now={now} mine open={open} on={row.id === on} again={again} />;
  const live = submons.filter((w) => submon_live(w) || submon_troubled(w, now)).map((w) => w.id);
  return (
    <Still at={[...live, "", ...rows.map((r) => r.id), "", ...timers.map((t) => t.id), "", ...arrival?.cut.map((r) => r.id) ?? []]}>
      {live.length + rows.length + timers.length === 0 ? <Blank>Nothing runs right now.</Blank> : null}
      <SubmonRows mon={mon} />
      {rows.length === 0 ? null : <Group name="Commands">{rows.map(row_of)}</Group>}
      {timers.length === 0 ? null : <Group name="Timers">{timers.map((t) => <TimerRow key={t.id} timer={t} />)}</Group>}
      {page === null ? null : <EndedToday mon={mon} page={page} arrival={arrival} submons={submons} open={open} on={on} />}
    </Still>
  );
}

export function RunList({ mon }: { mon: string }): ReactNode {
  return <MonList mon={mon} held={useRunning(mon)} open={of_mon(mon)} on={undefined} />;
}

export function Commands({ mon, head }: { mon: string | null; head: ReactNode }): ReactNode {
  const id = useParams({ strict: false, select: (p) => p.command });
  const beside = useMedia(BESIDE);
  const held = useRunning(mon);
  const [first, setFirst] = useState<string | null>(null);
  const { page, arrival, rows, why, again } = held;
  const top = rows.at(0)?.id;
  if (first === null && top !== undefined) {
    setFirst(top);
  }
  const back = mon === null ? "/pc" : "/m/" + mon + "/running";
  const open = mon === null ? of_team : of_mon(mon);
  const on = beside ? id ?? first ?? undefined : undefined;
  const list = mon !== null ? <MonList mon={mon} held={held} open={open} on={on} />
    : page !== null ? <TeamList page={page} arrival={arrival} rows={rows} open={open} on={on} again={again} />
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
        <div className="flex min-h-0 min-w-0 flex-col">{on !== undefined ? <Command key={on} id={on} back={null} /> : page === null ? null : <p className="m-auto text-muted-foreground">Choose a command to see its output.</p>}</div>
      </div>
    </section>
  );
}

export function ThisPc(): ReactNode {
  return <Commands mon={null} head={<header className="head"><Back to="/" label="Back to your mons" /><h1>This PC</h1></header>} />;
}
