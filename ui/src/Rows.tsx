import {
  AlarmIcon, BookOpenTextIcon, BrainIcon, CalendarBlankIcon, CaretDownIcon, CaretRightIcon, FilePlusIcon, type Icon, MagnifyingGlassIcon,
  MagnifyingGlassPlusIcon, PencilSimpleLineIcon, ScrollIcon, TerminalWindowIcon, UserCircleDashedIcon, WrenchIcon, XCircleIcon,
} from "@phosphor-icons/react";
import { cn } from "cn";
import { memo, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { create } from "zustand";
import * as Call from "../../lib/call.ts";
import type { Whose } from "../../protocol/model.ts";
import * as View from "./view.ts";
import { Face } from "./Avatar.tsx";
import { act, useMonhive } from "./monhive.ts";
import {
  Badge, Bubble, BubbleContent, CodeBlockCopyButton, Marker, MarkerContent, Message, MessageContent, MessageFooter, MessageHeader, Spinner,
  TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle,
} from "./kit/kit.ts";
import { Blocks, PROSE } from "./Markdown.tsx";
import { SignIn, useSigning } from "./SignIn.tsx";
import { Picture } from "./Viewer.tsx";
import { STATES, useSubmons, SubmonFace } from "./Submons.tsx";

type Of<K extends View.Row["$"]> = Extract<View.Row, { $: K }>;

// a run of finished tool calls, shown as one line saying what was done:
// opened, its calls follow it one by one
type Work = { $: "Work"; id: string; lines: Array<Of<"Line">>; open: boolean };

// the timeline's items: an opened fold's rows come flat after its head,
// one level deeper, so a long opened fold is drawn row by row as any other
export type Item = { key: string; depth: number; row: View.Row | Work };

const RUN = 2;

export const useWork = create<{ open: ReadonlySet<string> }>(() => ({ open: new Set() }));

function work_toggle(id: string): void {
  const open = new Set(useWork.getState().open);
  if (!open.delete(id)) {
    open.add(id);
  }
  useWork.setState({ open });
}

// after: the counts of the keys of the items before these, which a key
// made here goes on from
export function items_of(rows: View.Row[], open: ReadonlySet<string>, after?: Map<string, number>): { items: Item[]; seen: Map<string, number> } {
  const seen = new Map(after);
  const out: Item[] = [];
  const key = (base: string) => {
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return base + "." + n;
  };
  const one = (row: View.Row, depth: number) => {
    const id = row.$ === "Sum" || row.$ === "Box" ? row.id + "+" + row.n : row.$ === "Cap" || row.$ === "Mind" ? "" : String(row.id);
    out.push({ key: key(row.$ + id), depth, row });
  };
  const walk = (list: View.Row[], depth: number) => {
    for (let k = 0; k < list.length; k++) {
      const row = list[k];
      const run: Array<Of<"Line">> = [];
      for (let next = list[k + run.length]; next?.$ === "Line" && next.phase === undefined; next = list[k + run.length]) {
        run.push(next);
      }
      if (run.length >= RUN) {
        const id = "w" + String(run[0]?.id) + "d" + depth;
        out.push({ key: key(id), depth, row: { $: "Work", id, lines: run, open: open.has(id) } });
        open.has(id) && run.forEach((line) => one(line, depth + 1));
        k += run.length - 1;
      } else {
        one(row, depth);
        row.$ === "Box" && walk(row.rows, depth + 1);
      }
    }
  };
  walk(rows, 0);
  return { items: out, seen };
}

const TOOLS: Record<string, Icon> = {
  zoom       : MagnifyingGlassPlusIcon,
  search     : MagnifyingGlassIcon,
  date       : CalendarBlankIcon,
  shell      : TerminalWindowIcon,
  read       : BookOpenTextIcon,
  write      : FilePlusIcon,
  edit       : PencilSimpleLineIcon,
  schedule   : AlarmIcon,
  schedules  : AlarmIcon,
  unschedule : AlarmIcon,
};

function ToolIcon({ name }: { name: string }): ReactNode {
  const Shown = TOOLS[name] ?? WrenchIcon;
  return <Shown />;
}

const FOLD = "min-h-11 cursor-pointer items-start py-1.5 transition-colors hover:text-foreground";

function Sum({ row }: { row: Of<"Sum"> }): ReactNode {
  if (row.n === 1) {
    return <Marker><MarkerContent>{row.text}</MarkerContent></Marker>;
  }
  return (
    <Marker className={FOLD} render={<button type="button" aria-expanded={false} onClick={() => act({ $: "Open", id: row.id, n: row.n })} />}>
      <Badge variant="secondary">{row.msgs}</Badge>
      <MarkerContent className="line-clamp-2 flex-1">{row.text}</MarkerContent>
      <CaretRightIcon className="mt-0.5 shrink-0" />
    </Marker>
  );
}

function BoxHead({ row }: { row: Of<"Box"> }): ReactNode {
  return (
    <Marker className={FOLD} render={<button type="button" aria-expanded onClick={() => act({ $: "Shut", id: row.id, n: row.n })} />}>
      <Badge variant="secondary">{row.msgs}</Badge>
      <MarkerContent className="flex-1">messages, opened</MarkerContent>
      <CaretDownIcon className="mt-0.5 shrink-0" />
    </Marker>
  );
}

function Pics({ names }: { names: string[] }): ReactNode {
  const mon = useMonhive((s) => s.mon);
  return names.length === 0 ? null : <div className="mt-2 flex flex-wrap gap-2">{names.map((name) => <Picture key={name} src={"/image/" + mon + "/" + name} name={name} />)}</div>;
}

export function CallBody({ call }: { call: Call.Call }): ReactNode {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
      <p className="font-mono text-xs whitespace-pre-wrap">{call.head}</p>
      <Blocks x={call.blocks} />
    </div>
  );
}

const SENT: Record<Exclude<View.Report["kind"], "submon" | "mon">, Icon> = { job: TerminalWindowIcon, timer: AlarmIcon, script: ScrollIcon };

const OUTCOMES: Record<NonNullable<View.Report["outcome"]>, string> = { ...STATES, says: "Says" };

const LINE = "touch-target min-h-8 pointer-coarse:min-h-10";
const OPENED = cn(PROSE, "text-sm text-foreground");

function ReportLine({ row, report }: { row: Of<"Msg">; report: View.Report }): ReactNode {
  const mon = useMonhive((s) => s.mon);
  const mon_row = useMonhive((s) => s.team.find((m) => m.id === row.from));
  const w = useSubmons(mon).find((x) => x.name === report.name);
  const [open, setOpen] = useState(false);
  const Sent = report.kind === "submon" || report.kind === "mon" ? null : SENT[report.kind];
  return (
    <TraceCollapsible open={open} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger className="min-h-11">
        <TraceLine className="flex-1">
          <TraceIcon className="size-5">
            {Sent !== null ? <Sent />
              : report.kind === "mon" ? <Face picture={mon_row?.picture ?? ""} id={row.from ?? ""} size={20} />
              : w === undefined ? <UserCircleDashedIcon /> : <SubmonFace w={w} size={20} />}
          </TraceIcon>
          <TraceTitle className="max-w-1/2 shrink-0 font-medium text-foreground">{mon_row?.name ?? report.name}</TraceTitle>
          {report.outcome === null ? null : <Badge variant={report.outcome === "failed" ? "destructive" : "secondary"}>{OUTCOMES[report.outcome]}</Badge>}
          {open || report.gist === "" ? null : <span className="min-w-0 truncate">{report.gist}</span>}
          {row.queued === true ? <Badge variant="outline">Queued</Badge> : null}
          {report.device === "" ? null : <TraceDescription className="ms-auto">{report.device}</TraceDescription>}
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className={OPENED}>
        <Blocks x={row.body} />
        <Pics names={row.images} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

const WRITING = "*:last:after:ms-[0.25em] *:last:after:inline-block *:last:after:size-[0.5em] *:last:after:animate-[ebb_1s_ease-in-out_infinite] *:last:after:rounded-full *:last:after:bg-act-ink *:last:after:content-[''] *:last:data-[slot=code-block]:after:ms-3 *:last:data-[slot=code-block]:after:mb-3";

// what the user said; why: why the mon has not taken it in, if so
export function Said({ why = "", children }: { why?: string; children: ReactNode }): ReactNode {
  const taken = why === "";
  return (
    <Message align="end">
      <MessageContent>
        <Bubble align="end" variant={taken ? "default" : "outline"} className={taken ? undefined : "*:data-[slot=bubble-content]:border-dashed *:data-[slot=bubble-content]:border-act *:data-[slot=bubble-content]:bg-act/12"}>
          <BubbleContent className={cn(PROSE, "**:data-[slot=code-block]:bg-card **:data-[slot=code-block]:text-foreground", taken && "selection:bg-primary-foreground/30 [&_:not(pre)>code]:bg-primary-foreground/15 [&_a:not([data-slot=badge])]:text-inherit")}>{children}</BubbleContent>
        </Bubble>
        {taken ? null : <MessageFooter>{why}</MessageFooter>}
      </MessageContent>
    </Message>
  );
}

function Msg({ row }: { row: Of<"Msg"> }): ReactNode {
  if (row.report !== undefined) {
    return <ReportLine row={row} report={row.report} />;
  }
  const body = row.call === null ? <Blocks x={row.body} /> : <CallBody call={row.call} />;
  if (row.kind === "user") {
    return <Said why={row.queued === true ? "Queued" : ""}>{body}<Pics names={row.images} /></Said>;
  }
  return (
    <Message>
      <MessageContent>
        {row.who === "" ? null : <MessageHeader className="px-0 font-semibold text-foreground">{row.who}</MessageHeader>}
        <div className={cn(PROSE, row.kind !== "reply" && "text-sm text-muted-foreground", row.writing === true && WRITING)}>{body}</div>
        {row.signed_out === undefined ? null : <SignedOut id={row.id} whose={row.signed_out} />}
        <Pics names={row.images} />
        {row.queued === true ? <MessageFooter className="px-0">Queued</MessageFooter> : null}
        {row.kind === "reply" ? <MessageFooter className="-mt-1.5 -mb-0.5 -ms-2.25 px-0"><CodeBlockCopyButton value={row.text} size="icon-sm" /></MessageFooter> : null}
      </MessageContent>
    </Message>
  );
}

function SignedOut({ id, whose }: { id: number | null; whose: Whose }): ReactNode {
  const place = useMonhive((s) => s.mon) + "#" + String(id);
  const last = useMonhive((s) => s.rows.at(-1));
  const going = useSigning(place);
  return (last?.$ === "Msg" && last.id === id) || going ? <SignIn whose={whose} place={place} /> : null;
}

function failed(row: Of<"Line">): boolean {
  return row.echo?.startsWith("error") === true;
}

// the lines a write or an edit added and took out, as its result's diff says
function changed(row: Of<"Line">): [number, number] | null {
  if ((row.call.name !== "write" && row.call.name !== "edit") || row.echo === null || failed(row)) {
    return null;
  }
  const lines = row.echo.split("\n");
  return [lines.filter((l) => /^\+(?!\+\+)/.test(l)).length, lines.filter((l) => /^-(?!--)/.test(l)).length];
}

function Changed({ n }: { n: [number, number] }): ReactNode {
  return <span className="shrink-0 font-mono text-xs whitespace-nowrap tabular-nums"><span className="text-ok">+{n[0]}</span> <span className="text-bad">−{n[1]}</span></span>;
}

const DID: Array<[string[], string, string]> = [[["shell"], "ran", "command"], [["write", "edit"], "edited", "file"], [["read"], "read", "file"], [["search", "zoom"], "looked back", "time"]];

// what a run of calls did, by its two largest kinds, the rest counted
function did(lines: Array<Of<"Line">>): string {
  const count = (names: string[]) => lines.filter((l) => names.includes(l.call.name)).length;
  const said = DID.map(([names, verb, thing]) => [count(names), verb, thing] as const).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).slice(0, 2);
  const rest = lines.length - said.reduce((sum, [n]) => sum + n, 0);
  const all = [...said.map(([n, verb, thing]) => verb + " " + n + " " + thing + (n === 1 ? "" : "s")), ...(rest === 0 ? [] : said.length === 0 ? ["used " + rest + " tools"] : [rest + " more"])].join(", ");
  return all.charAt(0).toUpperCase() + all.slice(1);
}

function WorkHead({ row }: { row: Work }): ReactNode {
  const sums = row.lines.map(changed).filter((n) => n !== null);
  return (
    <TraceCollapsible open={row.open} onOpenChange={() => work_toggle(row.id)}>
      <TraceCollapsibleTrigger className="min-h-11">
        <TraceLine>
          <TraceIcon><TerminalWindowIcon /></TraceIcon>
          <TraceTitle>{did(row.lines)}</TraceTitle>
          {sums.length === 0 ? null : <Changed n={[sums.reduce((sum, n) => sum + n[0], 0), sums.reduce((sum, n) => sum + n[1], 0)]} />}
          {row.lines.some(failed) ? <XCircleIcon weight="fill" className="size-4 shrink-0 text-bad" aria-label="A call failed" /> : null}
        </TraceLine>
      </TraceCollapsibleTrigger>
    </TraceCollapsible>
  );
}

export function ToolLine({ icon, name, gist, keep_end = false, state, children, aside = null }: {
  icon: string; name: string; gist: string; keep_end?: boolean; state: "running" | "error" | undefined; children: ReactNode; aside?: ReactNode;
}): ReactNode {
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger className={LINE}>
        <TraceLine status={state} className="flex-1">
          <TraceIcon><ToolIcon name={icon} /></TraceIcon>
          {name === "" ? null : <TraceTitle className="shrink-0 font-medium">{name}</TraceTitle>}
          <span className={cn("min-w-0 flex-1 truncate font-mono text-xs", keep_end && "text-left [direction:rtl]")}><bdi>{gist}</bdi></span>
          {aside}
          {state === "error" ? <XCircleIcon weight="fill" className="size-4 shrink-0" aria-label="Failed" /> : null}
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className={OPENED}>{children}</TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function Line({ row }: { row: Of<"Line"> }): ReactNode {
  const c = row.call;
  const lines = changed(row);
  return (
    <ToolLine
      icon={c.name}
      name={c.name}
      gist={c.head.trim().replace(/\s*\n\s*/g, " ")}
      keep_end={c.name === "write" || c.name === "edit"}
      state={row.phase !== undefined ? "running" : failed(row) ? "error" : undefined}
      aside={<>{lines === null ? null : <Changed n={lines} />}{c.device === "" ? null : <TraceDescription>{c.device}</TraceDescription>}</>}
    >
      {row.rows.map((part, k) => part.$ !== "Msg" ? null : (
        <div key={k}>
          {part.call === null ? <Blocks x={part.body} /> : <CallBody call={part.call} />}
          <Pics names={part.images} />
        </div>
      ))}
    </ToolLine>
  );
}

function Mind({ row }: { row: Of<"Mind"> }): ReactNode {
  const line = (
    <TraceLine status={row.going ? "running" : undefined}>
      <TraceIcon><BrainIcon /></TraceIcon>
      <TraceTitle>{row.going ? "Thinking…" : row.secs === null ? "Thought" : "Thought for " + View.lasted(row.secs)}</TraceTitle>
    </TraceLine>
  );
  return row.body.length === 0 ? <div className={cn("flex", LINE)}>{line}</div> : (
    <TraceCollapsible>
      <TraceCollapsibleTrigger className={LINE}>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className={cn(PROSE, "text-sm")}><Blocks x={row.body} /></TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function Cap({ row }: { row: Of<"Cap"> }): ReactNode {
  return row.wait === true ? <Working /> : <Marker className="justify-center"><MarkerContent className="text-center text-balance">{row.text}</MarkerContent></Marker>;
}

export function Working({ label = "Working" }: { label?: string }): ReactNode {
  return <Spinner aria-label={label} className="my-1 size-5 text-act-ink" />;
}

// the view makes a tool line anew at each draw, around the same call and
// result: it is the same line while those are. Rise counts only as a row is
// first drawn
function same(a: { item: Item; rise: boolean }, b: { item: Item; rise: boolean }): boolean {
  const [x, y] = [a.item.row, b.item.row];
  if (a.item.depth !== b.item.depth) {
    return false;
  }
  if (x.$ === "Line" && y.$ === "Line") {
    return x.rows[0] === y.rows[0] && x.echo === y.echo && x.phase === y.phase;
  }
  if (x.$ === "Box" && y.$ === "Box") {
    return x.id === y.id && x.n === y.n && x.msgs === y.msgs;
  }
  if (x.$ === "Work" && y.$ === "Work") {
    return x.id === y.id && x.open === y.open && x.lines.length === y.lines.length && x.lines.at(-1)?.echo === y.lines.at(-1)?.echo;
  }
  return x === y;
}

// the keys of the rows that rose in, so one drawn again, as the list
// scrolls back to it, stays still; a key gone from the end is forgotten,
// and the next row to take it rises in
const ROSE = new Set<string>();

export function rose_keep(keys: ReadonlySet<string>): void {
  [...ROSE].filter((key) => !keys.has(key)).forEach((key) => ROSE.delete(key));
}

export function Place({ depth = 0, thin = false, rise = false, children }: { depth?: number; thin?: boolean; rise?: boolean; children: ReactNode }): ReactNode {
  return (
    <div data-slot="row" className={cn("mx-auto max-w-[calc(var(--line)+2*var(--side))] ps-[calc(var(--side)+var(--depth)*0.75rem)] pe-(--side) wrap-anywhere", thin ? "py-0.5" : "py-2", rise && "animate-in duration-200 ease-out slide-in-from-bottom-2")} style={{ "--depth": depth } as CSSProperties}>{children}</div>
  );
}

const thin = (row: Item["row"]): boolean => row.$ === "Line" || row.$ === "Work" || row.$ === "Mind" || (row.$ === "Msg" && row.report !== undefined);

// rise: it just came, and comes in moving as it is first drawn
export const Row = memo(function Row({ item, rise }: { item: Item; rise: boolean }): ReactNode {
  const row = item.row;
  const [rose] = useState(() => rise && !ROSE.has(item.key));
  useEffect(() => {
    rose && ROSE.add(item.key);
  }, [rose, item.key]);
  return (
    <Place depth={item.depth} thin={thin(row)} rise={rose}>
      {row.$ === "Work" ? <WorkHead row={row} />
        : row.$ === "Sum" ? <Sum row={row} />
        : row.$ === "Box" ? <BoxHead row={row} />
        : row.$ === "Msg" ? <Msg row={row} />
        : row.$ === "Line" ? <Line row={row} />
        : row.$ === "Mind" ? <Mind row={row} />
        : <Cap row={row} />}
    </Place>
  );
}, same);
