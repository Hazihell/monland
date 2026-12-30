import { CaretRightIcon, HourglassIcon, StopIcon, TerminalWindowIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { lasted, lasted_about, n_of, uses } from "../../lib/figures.ts";
import { clock } from "../../lib/time.ts";
import { going, going_and_waiting_said, going_said, type Group, inside, type MonGroup, type Row, type SubmonGroup, submon_live, submon_troubled, type Trouble, trouble_said } from "../../lib/tree.ts";
import type { SubmonRow } from "../../protocol/app.ts";
import type { Uses } from "../../protocol/command.ts";
import { Face } from "./Avatar.tsx";
import { Dots } from "./Dots.tsx";
import { Down, type Open, Rail } from "./Ended.tsx";
import { useFold } from "./folds.ts";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from "./kit/kit.ts";
import { has_itself, has_line, has_more, lone_in, type Seen, troubles_in, works } from "./look.ts";
import { useMonland } from "./monland.ts";
import { ending, ran, waiting } from "./running.ts";
import { useSteady } from "./steady.ts";
import { StopCommand } from "./StopCommand.tsx";
import { plain, RED, submon_said, submon_stoppable, SubmonFace, SubmonState, SubmonStop } from "./Submons.tsx";

type Drawn = { seen: Seen; open: Open; on: string | undefined; again: () => Promise<void> };

type Hot = Array<keyof Uses>;

const GREY = "text-muted-foreground";

const ran_for = (w: SubmonRow, now: number) => lasted((w.ended ?? now) - w.started);

const Go = () => <span className="grid size-8 shrink-0 place-items-center text-dim"><CaretRightIcon size={16} /></span>;

const Icon = ({ small, waits = false }: { small: boolean; waits?: boolean }) => <span className={cn("grid shrink-0 place-items-center text-dim", small ? "w-7" : "w-8")}>{waits ? <HourglassIcon size={18} /> : <TerminalWindowIcon size={18} />}</span>;

const figures_said = (use: Uses | null, hot: Hot): ReactNode[] => (use === null ? [] : uses(use).map((said, i) => (hot.includes(i === 0 ? "cpu" : "memory") ? <span key={i} className={RED}>{said}</span> : said)));

const hot_in = (most: Trouble[], has: (id: string) => boolean): Hot => most.flatMap((t) => (t.$ === "most" && has(t.id) ? [t.of] : []));

function CommandRow({ row, now, who, inset = false, open, on, hot = [], again }: { row: Row; now: number; who?: string; inset?: boolean; hot?: Hot } & Pick<Drawn, "open" | "on" | "again">): ReactNode {
  const over = ran(row);
  const end = over ? ending(row, now) : null;
  const place = row.device === "" ? null : "on " + row.device;
  const parts = over
    ? [end === null ? null : <span className={end.bad ? RED : undefined}>{end.said}</span>, who, clock(row.at, now), place, row.waits === true ? "never started" : row.how.$ === "cut" ? null : "took " + lasted(row.at - row.since)]
    : [who, waiting(row) ? "waits for room" : (row.stays === true ? lasted_about : lasted)(now - row.since), ...figures_said(row.use, hot), row.port !== undefined ? "port " + row.port : row.stays === true && !waiting(row) ? "stays on" : null, row.away === true ? row.device + " is offline" : place];
  const box = useSteady(over);
  return (
    <div ref={box} className={cn("flex items-start gap-2 rounded-2xl", inset ? "px-2" : "px-4", row.id === on && "bg-muted")}>
      <Link {...open(row.id)} aria-current={row.id === on ? "page" : undefined} className="flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-2xl py-2">
        <span className={cn("grid shrink-0 place-items-center pt-0.5 text-dim", inset ? "w-7" : "w-8")}>{waiting(row) ? <HourglassIcon size={20} /> : <TerminalWindowIcon size={20} />}</span>
        <span className={cn("min-w-0 flex-1", over && GREY)}>
          <span className="block font-medium wrap-anywhere in-[.panel]:text-sm">{row.name}</span>
          <span className="block text-sm text-muted-foreground tabular-nums"><Dots parts={parts.filter((part) => part !== undefined)} oneLine={over} /></span>
          {row.last === undefined || row.waits === true ? null : <span className={cn("block truncate font-mono text-xs/5", row.last === "" && GREY)}>{row.last === "" ? "No output yet" : row.last}</span>}
        </span>
        {over ? <Go /> : null}
      </Link>
      {over ? null : <StopCommand row={row} stopped={again}><Button variant="outline" size="icon-lg" className="my-1.5 size-11 shrink-0 in-[.offline]:opacity-45" aria-label={"Stop " + row.name}><StopIcon weight="fill" /></Button></StopCommand>}
    </div>
  );
}

function Itself({ name, use, inset, hot }: { name: string; use: Uses | null; inset: boolean; hot: Hot }): ReactNode {
  return <p className={cn("flex min-h-11 items-center text-sm text-muted-foreground tabular-nums", inset ? "ps-12 pe-2" : "ps-15 pe-4")}><Dots parts={[name + " itself", ...figures_said(use, hot)]} /></p>;
}

function CommandOf({ row, drawn: { seen, ...its }, inset = false, who }: { row: Row; drawn: Drawn; inset?: boolean; who?: string }): ReactNode {
  return <CommandRow row={row} now={seen.now} who={who} inset={inset} hot={hot_in(seen.most, (id) => id === row.id)} {...its} />;
}

export function Inside({ group, name, drawn, inset = false }: { group: Group; name: string; drawn: Drawn; inset?: boolean }): ReactNode {
  return (
    <ul>
      {group.submons.map((s) => <li key={s.id}><SubmonNode group={s} drawn={drawn} inset={inset} /></li>)}
      {group.commands.map((row) => <li key={row.id}><CommandOf row={row} drawn={drawn} inset={inset} /></li>)}
      {has_itself(group, drawn.seen) ? <li><Itself name={name} use={group.rest} inset={inset} hot={"row" in group ? [] : hot_in(drawn.seen.most, (id) => id === group.id)} /></li> : null}
    </ul>
  );
}

const Nested = ({ inset = false, wide, children }: { inset?: boolean; wide?: boolean; children: ReactNode }) => <div className={inset ? "-ms-4 -me-1.5" : "-mx-1.5"}><Rail wide={wide}>{children}</Rail></div>;

function Troubles({ group, name, rows, drawn, inset = false }: { inset?: boolean; group: Group; name: string; rows: Trouble[]; drawn: Drawn }): ReactNode {
  const { most } = drawn.seen;
  const tops = Map.groupBy(rows.filter((t) => t.$ === "most"), (t) => t.id);
  return (
    <Nested inset={inset} wide={!("row" in group)}>
      {[...tops].map(([id, its]) => {
        const still = its.some((t) => most.some((x) => x.$ === "most" && x.of === t.of && x.id === id));
        return (
          <div key={id}>
            <p className={cn("px-2 pt-1 text-sm", still ? RED : GREY)}>{still ? "Uses" : "Used"} the most {its.map((t) => (t.of === "cpu" ? "CPU" : "memory")).join(" and ")}{still ? " now" : ""}</p>
            <Top group={group} id={id} name={name} drawn={drawn} />
          </div>
        );
      })}
      {rows.map((t) => (t.$ === "failed" ? <FailedRow key={t.id} id={t.id} drawn={drawn} /> : null))}
    </Nested>
  );
}

function found(group: Group, id: string): SubmonGroup | Row | undefined {
  return group.commands.find((row) => row.id === id) ?? group.submons.find((s) => s.id === id) ?? group.submons.map((s) => found(s, id)).find((x) => x !== undefined);
}

function Top({ group, id, name, drawn }: { group: Group; id: string; name: string; drawn: Drawn }): ReactNode {
  const top = found(group, id);
  if (top === undefined) {
    return group.id === id ? <Itself name={name} use={group.rest} inset hot={hot_in(drawn.seen.most, (x) => x === id)} /> : null;
  }
  return "submons" in top ? <SubmonHead group={top} drawn={drawn} inset /> : <CommandOf row={top} drawn={drawn} inset />;
}

function ToSubmon({ w, className, children }: { w: SubmonGroup["row"]; className: string; children: ReactNode }): ReactNode {
  return w.archived === true ? <div className={className}>{children}</div> : <Link to="/m/$mon/s/$submon" params={{ mon: w.mon, submon: w.id }} className={className}>{children}</Link>;
}

function FailedRow({ id, drawn: { seen } }: { id: string; drawn: Drawn }): ReactNode {
  const w = seen.look.submons.find((x) => x.id === id);
  const box = useSteady(true);
  if (w === undefined) {
    return null;
  }
  const said = <><SubmonFace w={w} size={28} /><span className="min-w-0 flex-1"><span className="block font-medium wrap-anywhere">{w.name}</span><span className="block text-sm text-muted-foreground tabular-nums"><Dots parts={[submon_live(w) ? "at work again" : submon_said(w, seen.now), submon_live(w) ? ran_for(w, seen.now) : "ran " + ran_for(w, seen.now)]} /></span></span></>;
  const row = "flex min-h-13 items-center gap-3 px-2 py-1";
  return <div ref={box}><ToSubmon w={w} className={row}>{said}{w.archived === true ? null : <Go />}</ToSubmon></div>;
}

function SubmonHead({ group: { id, row: w, uses: use }, drawn: { seen }, inset }: { group: SubmonGroup; drawn: Drawn; inset: boolean }): ReactNode {
  const { now, look, running, most, all } = seen;
  const live = submon_live(w);
  const stoppable = submon_stoppable(look.submons, w, running);
  const its = all.mons.flatMap((m) => m.submons.flatMap((s) => [s, ...s.submons])).find((s) => s.id === id);
  const hot = hot_in(most, (x) => x === id || (its !== undefined && inside(its, x)));
  const state = !live ? submon_said(w, now) : w.limited === null ? null : <SubmonState w={w} now={now} />;
  const parts = [state, w.next === null ? null : "timer " + clock(w.next, now), live ? ran_for(w, now) : stoppable ? null : "ran " + ran_for(w, now), ...(live || stoppable ? figures_said(use, hot) : [])];
  const said = (
    <>
      <SubmonFace w={w} size={inset ? 28 : 32} />
      <span className={cn("min-w-0 flex-1", !live && !submon_troubled(w, now) && !stoppable && GREY)}>
        <span className="block font-semibold wrap-anywhere in-[.panel]:text-sm">{w.name}</span>
        <span className="block text-sm text-muted-foreground tabular-nums"><Dots parts={parts} /></span>
        {w.task === "" ? null : <span className="block text-sm/5 text-pretty wrap-anywhere">{w.task}</span>}
      </span>
    </>
  );
  const row = "flex min-h-11 min-w-0 flex-1 items-start gap-3";
  const box = useSteady(!live);
  return (
    <div ref={box} className={cn("flex items-start gap-2 pt-2", inset ? "px-2" : "px-4")}>
      <ToSubmon w={w} className={row}>{said}{stoppable ? null : <span className="w-10 shrink-0">{w.archived === true ? null : <Go />}</span>}</ToSubmon>
      {stoppable ? <SubmonStop submons={look.submons} w={w} rows={running} /> : null}
    </div>
  );
}

const marked = (group: Group, open: boolean, rows: Trouble[], on: string | undefined) => !open && on !== undefined && inside(group, on) && !rows.some((t) => t.id === on);

// what stands in the box is a link or a button by turns: the focus goes from one to the other
function useFocusKept(ref: RefObject<HTMLDivElement | null>): Pick<React.ComponentProps<"div">, "onFocus" | "onBlur"> {
  const had = useRef(false);
  useLayoutEffect(() => {
    if (had.current && document.activeElement === document.body) {
      ref.current?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
    }
  });
  return { onFocus: () => { had.current = true; }, onBlur: () => { had.current = false; } };
}

function line_said(group: Group): string {
  const over = group.commands.filter(ran).length;
  return works(group) ? going_and_waiting_said(going(group)) : over === 0 ? "Nothing at work" : n_of(over, "command") + " ended";
}

function useTurn(group: Group, { seen }: Drawn): [boolean, (open: boolean) => void] {
  const [fold, turn] = useFold(group.id);
  return [fold === "open", (to) => {
    (!to || works(group)) && seen.let_go(group);
    to && seen.opened(group);
    turn(to);
  }];
}

function SubmonNode({ group, drawn, inset }: { group: SubmonGroup; drawn: Drawn; inset: boolean }): ReactNode {
  const { row: w, submons } = group;
  const { seen, on } = drawn;
  const [open, turn] = useTurn(group, drawn);
  const { rows, told } = troubles_in(group, seen);
  const some = has_more(group);
  const all = going(group);
  const one = submons.length === 0 && all.commands.length === 1 ? all.commands[0] : undefined;
  const lone = open ? undefined : lone_in(group);
  const line = cn("flex min-h-11 w-full items-center gap-3 rounded-2xl py-1 text-start text-sm", inset ? "ps-2 pe-3.5" : "ps-4 pe-5.5", marked(group, open, rows, on) && "bg-muted");
  const line_box = useSteady(!open);
  const focus = useFocusKept(line_box);
  const said = open ? line_said(group) : told.length > 0 ? trouble_said(told) : works(group) ? one?.name ?? going_and_waiting_said(all) : null;
  const words = <span className={cn("min-w-0 flex-1 truncate", GREY, w.tool && "font-mono text-xs")}>{w.tool ? w.last : plain(w.last)}</span>;
  return (
    <Collapsible open={open && some} onOpenChange={turn}>
      <SubmonHead group={group} drawn={drawn} inset={inset} />
      <div ref={line_box} {...focus}>
        {!has_line(group, seen) ? <div className="h-2" /> : some ? null
          : w.last === "" ? <div className={line} /> : <ToSubmon w={w} className={line}><span className={cn("shrink-0", inset ? "w-7" : "w-8")} />{words}</ToSubmon>}
        {!some ? null : lone !== undefined ? <Link {...drawn.open(lone.id)} className={line}><Icon small={inset} waits={waiting(lone)} /><span className="min-w-0 flex-1 wrap-anywhere">{lone.name}</span><Go /></Link>
          : <CollapsibleTrigger className={cn(line, "group")}><Icon small={inset} />{said === null ? words : <span className={cn("min-w-0 flex-1 wrap-anywhere", !open && told.length > 0 && RED)}>{said}</span>}<Down /></CollapsibleTrigger>}
      </div>
      <CollapsibleContent><Nested inset={inset}><Inside group={group} name={w.name} drawn={drawn} inset /></Nested></CollapsibleContent>
      {open || rows.length === 0 ? null : <Troubles group={group} name={w.name} rows={rows} drawn={drawn} inset={inset} />}
    </Collapsible>
  );
}

function mon_said(group: MonGroup, now: number): ReactNode {
  const { submons, commands } = going(group);
  if (submons.length + commands.length > 1) {
    return going_said({ submons, commands });
  }
  const [submon, command] = [submons.at(0), commands.at(0)];
  if (submon !== undefined || command !== undefined) {
    return <Dots parts={[submon?.name ?? command?.name, command === undefined ? null : command.away === true ? command.device + " is offline" : waiting(command) ? "waits for room" : null]} />;
  }
  if (group.busy) {
    return "Answering";
  }
  const over = [...group.commands, ...group.submons.flatMap((s) => s.commands)].filter(ran);
  const last = over.length === 1 ? over[0] : undefined;
  return last === undefined ? "Nothing at work" : <Dots parts={[last.name, ending(last, now)?.said ?? "took " + lasted(last.at - last.since)]} />;
}

export function MonNode({ group, drawn }: { group: MonGroup; drawn: Drawn }): ReactNode {
  const m = useMonland((s) => s.team.find((x) => x.id === group.id));
  const { seen, on } = drawn;
  const [open, turn] = useTurn(group, drawn);
  const { rows, told } = troubles_in(group, seen);
  const [cpu, memory] = figures_said(group.uses, hot_in(seen.most, (id) => inside(group, id)));
  const name = m?.name ?? "";
  const live = group.busy || works(group);
  const some = has_more(group);
  const shown = open && some;
  const red = !shown && told.length > 0;
  const row = useRef<HTMLDivElement>(null);
  const focus = useFocusKept(row);
  const line = "flex min-h-16 w-full items-center gap-3 rounded-3xl pe-2.5 text-start";
  const said = (
    <>
      <Face picture={m?.picture ?? ""} id={group.id} mood={live ? "working" : "idle"} size={40} />
      <span className="min-w-0 flex-1">
        <span className={cn("block font-heading text-lg/6 font-bold tracking-[-0.015em] wrap-anywhere", !live && GREY)}>{name}</span>
        <span className={cn("block text-sm/5 text-pretty wrap-anywhere", red ? RED : GREY)}>{red ? trouble_said(told) : mon_said(group, seen.now)}</span>
      </span>
      {group.uses === null ? null : <span className="shrink-0 text-end text-sm tabular-nums"><span className="block font-semibold">{cpu}</span> <span className="block text-muted-foreground">{memory}</span></span>}
    </>
  );
  return (
    <Collapsible open={shown} onOpenChange={turn} render={<section aria-label={name} />} className={cn("mx-1.5", shown && "my-1.5 rounded-3xl border border-border bg-card/60 pb-1.5")}>
      <div ref={row} {...focus}>
        {some ? <CollapsibleTrigger className={cn(line, "group", shown ? "ps-3.5" : "ps-4", marked(group, open, rows, on) && "bg-muted")}>{said}<Down /></CollapsibleTrigger>
          : <Link to="/m/$mon" params={{ mon: group.id }} className={cn(line, "ps-4")}>{said}<Go /></Link>}
      </div>
      <CollapsibleContent><Inside group={group} name={name} drawn={drawn} /></CollapsibleContent>
      {open || rows.length === 0 ? null : <Troubles group={group} name={name} rows={rows} drawn={drawn} />}
    </Collapsible>
  );
}

export function Deleted({ rows, drawn }: { rows: Row[]; drawn: Drawn }): ReactNode {
  return <Rail>{rows.map((row) => <CommandOf key={row.id} row={row} drawn={drawn} inset who={row.submon_name} />)}</Rail>;
}
