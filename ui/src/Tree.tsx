import { CaretRightIcon, StopIcon, TerminalWindowIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { lasted, n_of, uses } from "../../lib/figures.ts";
import { clock } from "../../lib/time.ts";
import { going, going_said, type Group, inside, type MonGroup, type Row, type SubmonGroup, submon_live, submon_troubled, type Trouble, trouble_said } from "../../lib/tree.ts";
import type { SubmonRow } from "../../protocol/app.ts";
import type { Uses } from "../../protocol/command.ts";
import { Face } from "./Avatar.tsx";
import { Dots } from "./Dots.tsx";
import { Down, type Open, Rail } from "./Ended.tsx";
import { useFold } from "./folds.ts";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from "./kit/kit.ts";
import { type Seen, troubles_in, works } from "./look.ts";
import { useMonland } from "./monland.ts";
import { ending, ran } from "./running.ts";
import { useSteady } from "./steady.ts";
import { StopCommand } from "./StopCommand.tsx";
import { plain, RED, submon_said, submon_stoppable, SubmonFace, SubmonState, SubmonStop } from "./Submons.tsx";

type Drawn = { seen: Seen; open: Open; on: string | undefined; again: () => Promise<void> };

type Hot = Array<keyof Uses>;

const GREY = "text-muted-foreground";

const ran_for = (w: SubmonRow, now: number) => lasted((w.ended ?? now) - w.started);

const Go = () => <span className="grid size-8 shrink-0 place-items-center text-dim"><CaretRightIcon size={16} /></span>;

const Icon = ({ small }: { small: boolean }) => <span className={cn("grid shrink-0 place-items-center text-dim", small ? "w-7" : "w-8")}><TerminalWindowIcon size={18} /></span>;

const figures_said = (use: Uses | null, hot: Hot): ReactNode[] => (use === null ? [] : uses(use).map((said, i) => (hot.includes(i === 0 ? "cpu" : "memory") ? <span key={i} className={RED}>{said}</span> : said)));

const hot_in = (most: Trouble[], has: (id: string) => boolean): Hot => most.flatMap((t) => (t.$ === "most" && has(t.id) ? [t.of] : []));

function CommandRow({ row, now, who, inset = false, open, on, hot = [], again }: { row: Row; now: number; who?: string; inset?: boolean; hot?: Hot } & Pick<Drawn, "open" | "on" | "again">): ReactNode {
  const over = ran(row);
  const end = over ? ending(row, now) : null;
  const place = row.device === "" ? null : "on " + row.device;
  const parts = over
    ? [end === null ? null : <span className={end.bad ? RED : undefined}>{end.said}</span>, who, clock(row.at, now), row.how.$ === "cut" ? null : "took " + lasted(row.at - row.since), place]
    : [who, lasted(now - row.since), ...figures_said(row.use, hot), row.away === true ? row.device + " is offline" : place];
  const box = useSteady(over);
  return (
    <div ref={box} className={cn("flex items-start gap-2 rounded-2xl", inset ? "px-2" : "px-4", row.id === on && "bg-muted")}>
      <Link {...open(row.id)} aria-current={row.id === on ? "page" : undefined} className="flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-2xl py-2">
        <span className={cn("grid shrink-0 place-items-center pt-0.5 text-dim", inset ? "w-7" : "w-8")}><TerminalWindowIcon size={20} /></span>
        <span className={cn("min-w-0 flex-1", over && GREY)}>
          <span className="block font-medium wrap-anywhere in-[.panel]:text-sm">{row.name}</span>
          <span className="block text-sm text-muted-foreground tabular-nums"><Dots parts={parts.filter((part) => part !== undefined)} /></span>
          {row.last === undefined ? null : <span className={cn("block truncate font-mono text-xs/5", row.last === "" && GREY)}>{row.last === "" ? "No output yet" : row.last}</span>}
        </span>
        {over ? <Go /> : null}
      </Link>
      {over ? null : <StopCommand row={row} stopped={again}><Button variant="outline" size="icon-lg" className="my-1.5 size-11 shrink-0 in-[.offline]:opacity-45" aria-label={"Stop " + row.name}><StopIcon weight="fill" /></Button></StopCommand>}
    </div>
  );
}

function Itself({ name, use, inset, hot }: { name: string; use: Uses; inset: boolean; hot: Hot }): ReactNode {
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
      {group.rest === null ? null : <li><Itself name={name} use={group.rest} inset={inset} hot={hot_in(drawn.seen.most, (id) => id === group.id)} /></li>}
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
    return group.id === id && group.rest !== null ? <Itself name={name} use={group.rest} inset hot={hot_in(drawn.seen.most, (x) => x === id)} /> : null;
  }
  return "submons" in top ? <SubmonHead group={top} drawn={drawn} inset /> : <CommandOf row={top} drawn={drawn} inset />;
}

function FailedRow({ id, drawn: { seen } }: { id: string; drawn: Drawn }): ReactNode {
  const w = seen.look.submons.find((x) => x.id === id);
  if (w === undefined) {
    return null;
  }
  const said = <><SubmonFace w={w} size={28} /><span className="min-w-0 flex-1"><span className="block font-medium wrap-anywhere">{w.name}</span><span className="block text-sm text-muted-foreground tabular-nums"><Dots parts={[submon_live(w) ? "at work again" : submon_said(w, seen.now), submon_live(w) ? ran_for(w, seen.now) : "ran " + ran_for(w, seen.now)]} /></span></span></>;
  const row = "flex min-h-13 items-center gap-3 px-2 py-1";
  return w.archived === true ? <div className={row}>{said}</div> : <Link to="/m/$mon/s/$submon" params={{ mon: w.mon, submon: w.id }} className={row}>{said}<Go /></Link>;
}

function SubmonHead({ group: { id, row: w, uses: use }, drawn: { seen }, inset }: { group: SubmonGroup; drawn: Drawn; inset: boolean }): ReactNode {
  const { now, look, running, most, all } = seen;
  const live = submon_live(w);
  const stoppable = submon_stoppable(look.submons, w, running);
  const its = all.mons.flatMap((m) => m.submons.flatMap((s) => [s, ...s.submons])).find((s) => s.id === id);
  const hot = hot_in(most, (x) => x === id || (its !== undefined && inside(its, x)));
  const state = !live ? submon_said(w, now) : w.limited === null ? null : <SubmonState w={w} now={now} />;
  const parts = [state, live ? ran_for(w, now) : stoppable ? null : "ran " + ran_for(w, now), ...(live || stoppable ? figures_said(use, hot) : []), w.next === null ? null : "timer " + clock(w.next, now)];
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
      {w.archived === true ? <div className={row}>{said}</div> : <Link to="/m/$mon/s/$submon" params={{ mon: w.mon, submon: w.id }} className={row}>{said}{stoppable ? null : <Go />}</Link>}
      {stoppable ? <SubmonStop submons={look.submons} w={w} rows={running} /> : null}
    </div>
  );
}

function line_said(group: Group): string {
  const all = going(group);
  const over = group.commands.filter(ran).length;
  return works(group) ? going_said(all) : over === 0 ? "Nothing at work" : n_of(over, "command") + " ended";
}

function useTurn(group: Group, { seen }: Drawn): [boolean, (open: boolean) => void] {
  const [fold, turn] = useFold(group.id);
  return [fold === "open", (to) => {
    (!to || works(group)) && seen.let_go(group);
    turn(to);
  }];
}

function SubmonNode({ group, drawn, inset }: { group: SubmonGroup; drawn: Drawn; inset: boolean }): ReactNode {
  const { row: w, submons, commands } = group;
  const { seen, on } = drawn;
  const [open, turn] = useTurn(group, drawn);
  const { rows, told } = troubles_in(group, seen);
  const some = submons.length + commands.length > 0;
  const one = !open && submons.length === 0 ? commands.at(0) : undefined;
  const line = cn("flex min-h-11 w-full items-center gap-3 rounded-2xl text-start text-sm", inset ? "ps-2 pe-3.5" : "ps-4 pe-5.5", !open && on !== undefined && inside(group, on) && "bg-muted");
  return (
    <Collapsible open={open && some} onOpenChange={turn}>
      <SubmonHead group={group} drawn={drawn} inset={inset} />
      {some ? null : seen.arrived.some((t) => t.id === w.id) && !submon_live(w) ? <div className="h-2" />
        : <p className={cn(line, GREY)}><span className={cn("shrink-0", inset ? "w-7" : "w-8")} /><span className={cn("min-w-0 flex-1 truncate", w.tool && "font-mono text-xs")}>{w.tool ? w.last : plain(w.last)}</span></p>}
      {!some ? null : one !== undefined && commands.length === 1 ? <Link {...drawn.open(one.id)} className={cn(line, ran(one) && GREY)}><Icon small={inset} /><span className="min-w-0 flex-1 wrap-anywhere">{one.name}</span><Go /></Link>
        : <CollapsibleTrigger className={cn(line, "group")}><Icon small={inset} /><span className={cn("min-w-0 flex-1 wrap-anywhere", !open && told.length > 0 && RED)}>{!open && told.length > 0 ? trouble_said(told) : line_said(group)}</span><Down /></CollapsibleTrigger>}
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
    return <Dots parts={[submon?.name ?? command?.name, command?.away === true ? command.device + " is offline" : null]} />;
  }
  const over = [...group.commands, ...group.submons.flatMap((s) => s.commands)].filter(ran);
  const last = over.length === 1 ? over[0] : undefined;
  return last === undefined ? "No submon or command at work" : <Dots parts={[last.name, ending(last, now)?.said ?? "took " + lasted(last.at - last.since)]} />;
}

export function MonNode({ group, drawn }: { group: MonGroup; drawn: Drawn }): ReactNode {
  const m = useMonland((s) => s.team.find((x) => x.id === group.id));
  const { seen, on } = drawn;
  const [open, turn] = useTurn(group, drawn);
  const { rows, told } = troubles_in(group, seen);
  const [cpu, memory] = figures_said(group.uses, hot_in(seen.most, (id) => inside(group, id)));
  const name = m?.name ?? "";
  const red = !open && told.length > 0;
  return (
    <Collapsible open={open} onOpenChange={turn} render={<section aria-label={name} />} className={cn("mx-1.5", open && "my-1.5 rounded-3xl border border-border bg-card/60 pb-1.5")}>
      <CollapsibleTrigger className={cn("group flex min-h-16 w-full items-center gap-3 rounded-3xl pe-2.5 text-start", open ? "ps-3.5" : "ps-4", !open && on !== undefined && inside(group, on) && "bg-muted")}>
        <Face picture={m?.picture ?? ""} id={group.id} mood={works(group) ? "working" : "idle"} size={40} />
        <span className="min-w-0 flex-1">
          <span className={cn("block font-heading text-lg/6 font-bold tracking-[-0.015em] wrap-anywhere", !works(group) && GREY)}>{name}</span>
          <span className={cn("block text-sm/5 text-pretty wrap-anywhere", red ? RED : GREY)}>{red ? trouble_said(told) : mon_said(group, seen.now)}</span>
        </span>
        {group.uses === null ? null : <span className="shrink-0 text-end text-sm tabular-nums"><span className="block font-semibold">{cpu}</span> <span className="block text-muted-foreground">{memory}</span></span>}
        <Down />
      </CollapsibleTrigger>
      <CollapsibleContent><Inside group={group} name={name} drawn={drawn} /></CollapsibleContent>
      {open || rows.length === 0 ? null : <Troubles group={group} name={name} rows={rows} drawn={drawn} />}
    </Collapsible>
  );
}

export function Deleted({ rows, drawn }: { rows: Row[]; drawn: Drawn }): ReactNode {
  return <Rail>{rows.map((row) => <CommandOf key={row.id} row={row} drawn={drawn} inset who={row.submon_name} />)}</Rail>;
}
