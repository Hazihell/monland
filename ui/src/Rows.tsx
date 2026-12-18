import {
  AlarmIcon, BookOpenTextIcon, CalendarBlankIcon, CaretDownIcon, CaretRightIcon, FilePlusIcon, type Icon, MagnifyingGlassIcon,
  MagnifyingGlassPlusIcon, PencilSimpleLineIcon, ScrollIcon, TerminalWindowIcon, UserCircleDashedIcon, WrenchIcon, XCircleIcon,
} from "@phosphor-icons/react";
import { memo, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { create } from "zustand";
import * as Call from "../../Call.ts";
import type { Whose } from "../../SignIns.ts";
import * as View from "../../View.ts";
import { Face } from "./Avatar.tsx";
import { act, useMontroop } from "./Montroop.ts";
import { Blocks, Copy } from "./Markdown.tsx";
import { Dots } from "./Pages.tsx";
import { SignIn, useSigning } from "./SignIn.tsx";
import { viewer_open } from "./Viewer.tsx";
import { STATES, useWorks, WorkFace } from "./Works.tsx";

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
    const id = row.$ === "Sum" || row.$ === "Box" ? row.id + "+" + row.n : row.$ === "Cap" ? "" : String(row.id);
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

export function ToolIcon({ name }: { name: string }): ReactNode {
  const Shown = TOOLS[name] ?? WrenchIcon;
  return <Shown size={17} />;
}

function Sum({ row }: { row: Of<"Sum"> }): ReactNode {
  if (row.n === 1) {
    return <p className="cap">{row.text}</p>;
  }
  return (
    <button type="button" className="fold" aria-expanded={false} onClick={() => act({ $: "Open", id: row.id, n: row.n })}>
      <span className="count">{row.msgs}</span>
      <span className="line-clamp-2 min-w-0 flex-1">{row.text}</span>
      <CaretRightIcon size={14} weight="bold" />
    </button>
  );
}

function BoxHead({ row }: { row: Of<"Box"> }): ReactNode {
  return (
    <button type="button" className="fold" aria-expanded onClick={() => act({ $: "Shut", id: row.id, n: row.n })}>
      <span className="count">{row.msgs}</span>
      <span className="min-w-0 flex-1">messages, opened</span>
      <CaretDownIcon size={14} weight="bold" />
    </button>
  );
}

function Pics({ names }: { names: string[] }): ReactNode {
  const agent = useMontroop((s) => s.agent);
  if (names.length === 0) {
    return null;
  }
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {names.map((name) => {
        const url = "/image/" + agent + "/" + name;
        return <img key={name} className="media" src={url} alt={name} loading="lazy" role="button" tabIndex={0} onClick={(ev) => viewer_open(ev.currentTarget)} onKeyDown={(ev) => ev.key === "Enter" && viewer_open(ev.currentTarget)} />;
      })}
    </div>
  );
}

export function CallBody({ call }: { call: Call.Call }): ReactNode {
  return (
    <>
      <p className="call">{call.head}</p>
      <Blocks x={call.blocks} />
    </>
  );
}

const SENT: Record<Exclude<View.Report["kind"], "subagent" | "agent">, Icon> = { job: TerminalWindowIcon, timer: AlarmIcon, script: ScrollIcon };

const OUTCOMES: Record<NonNullable<View.Report["outcome"]>, string> = { ...STATES, says: "Says" };

function ReportLine({ row, report }: { row: Of<"Msg">; report: View.Report }): ReactNode {
  const agent = useMontroop((s) => s.agent);
  const mate = useMontroop((s) => s.team.find((m) => m.id === row.from));
  const w = useWorks(agent).find((x) => x.name === report.name);
  const [open, setOpen] = useState(false);
  const Sent = report.kind === "subagent" || report.kind === "agent" ? null : SENT[report.kind];
  return (
    <details className="line wake" open={open} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
      <summary>
        {Sent !== null ? <Sent size={17} />
          : report.kind === "agent" ? <Face picture={mate?.picture ?? ""} id={row.from ?? ""} size={20} />
          : w === undefined ? <UserCircleDashedIcon size={17} /> : <WorkFace w={w} size={20} />}
        <b>{mate?.name ?? report.name}</b>
        <Dots parts={[report.outcome === null ? null : <span className={"state " + report.outcome}>{OUTCOMES[report.outcome]}</span>, open ? null : report.gist]} />
        {row.queued === true ? <span className="shrink-0 text-dim">Queued</span> : null}
        {report.device === "" ? null : <span className="shrink-0 text-dim">{report.device}</span>}
        <CaretRightIcon size={13} weight="bold" className="shrink-0 text-dim" />
      </summary>
      {open ? (
        <div className="prose mt-1.5">
          <Blocks x={row.body} />
          <Pics names={row.images} />
        </div>
      ) : null}
    </details>
  );
}

function Msg({ row }: { row: Of<"Msg"> }): ReactNode {
  if (row.report !== undefined) {
    return <ReportLine row={row} report={row.report} />;
  }
  const state = (row.queued === true ? " queued" : "") + (row.writing === true ? " writing" : "");
  return (
    <div className={"msg " + row.kind + state}>
      {row.who === "" ? null : <p className="who"><b>{row.who}</b></p>}
      <div className="prose">{row.call === null ? <Blocks x={row.body} /> : <CallBody call={row.call} />}</div>
      {row.sign_in === undefined ? null : <SignedOut id={row.id} whose={row.sign_in} />}
      <Pics names={row.images} />
      {row.queued === true ? <p className="who">Queued</p> : null}
      {row.kind === "reply" ? <Copy text={row.text} /> : null}
    </div>
  );
}

// a turn's note that got no reply for a sign-in: its sign-in while it's
// the chat's last message, and as one goes on on the account's newest
function SignedOut({ id, whose }: { id: number | null; whose: Whose }): ReactNode {
  const last = useMontroop((s) => s.rows.at(-1));
  const newest = useMontroop((s) => s.rows.findLast((r) => r.$ === "Msg" && r.sign_in?.provider === whose.provider && r.sign_in.account === whose.account));
  const going = useSigning(whose);
  return (last?.$ === "Msg" && last.id === id) || (going && newest?.$ === "Msg" && newest.id === id) ? <SignIn whose={whose} /> : null;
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
  return <span className="shrink-0 font-mono text-[0.8125rem] whitespace-nowrap tabular-nums"><span className="text-ok">+{n[0]}</span> <span className="text-bad">−{n[1]}</span></span>;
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
    <button type="button" className="line work" aria-expanded={row.open} onClick={() => work_toggle(row.id)}>
      <TerminalWindowIcon size={17} />
      <span className="min-w-0 truncate">{did(row.lines)}</span>
      <CaretRightIcon size={13} weight="bold" className={"shrink-0 text-dim" + (row.open ? " rotate-90" : "")} />
      {sums.length === 0 ? null : <span className="ml-auto"><Changed n={[sums.reduce((sum, n) => sum + n[0], 0), sums.reduce((sum, n) => sum + n[1], 0)]} /></span>}
      {row.lines.some(failed) ? <XCircleIcon size={17} weight="fill" className={"shrink-0 text-bad" + (sums.length === 0 ? " ml-auto" : "")} aria-label="A call failed" /> : null}
    </button>
  );
}

function Line({ row }: { row: Of<"Line"> }): ReactNode {
  const [open, setOpen] = useState(false);
  const c = row.call;
  const files = c.name === "write" || c.name === "edit";
  const lines = changed(row);
  return (
    <details className={"line" + (row.phase === undefined ? "" : " " + row.phase)} open={open} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
      <summary>
        <ToolIcon name={c.name} />
        {c.name === "" ? null : <b>{c.name}</b>}
        <span className={files ? "arg path" : "arg"}><bdi>{c.head.trim().replace(/\s*\n\s*/g, " ")}</bdi></span>
        {lines === null ? null : <Changed n={lines} />}
        {failed(row) ? <XCircleIcon size={17} weight="fill" className="shrink-0 text-bad" aria-label="Failed" /> : null}
        {c.device === "" ? null : <span className="shrink-0 text-dim">{c.device}</span>}
        <CaretRightIcon size={13} weight="bold" className="shrink-0 text-dim" />
      </summary>
      {open ? (
        <div className="prose mt-1.5">
          {row.rows.map((part, k) => part.$ !== "Msg" ? null : (
            <div key={k}>
              {part.call === null ? <Blocks x={part.body} /> : <CallBody call={part.call} />}
              <Pics names={part.images} />
            </div>
          ))}
        </div>
      ) : null}
    </details>
  );
}

function Cap({ row }: { row: Of<"Cap"> }): ReactNode {
  if (row.wait === true) {
    return <p className="wait" role="status" aria-label="Working"><i /><i /><i /></p>;
  }
  return <p className={"cap" + (row.think === true ? " think" : " told")}>{row.text}</p>;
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

// rise: it just came, and comes in moving as it is first drawn
export const Row = memo(function Row({ item, rise }: { item: Item; rise: boolean }): ReactNode {
  const row = item.row;
  const [rose] = useState(() => rise && !ROSE.has(item.key));
  useEffect(() => {
    rose && ROSE.add(item.key);
  }, [rose, item.key]);
  return (
    <div className={"row" + (row.$ === "Line" || row.$ === "Work" || (row.$ === "Msg" && row.report !== undefined) ? " thin" : "") + (rose ? " rise" : "")} style={{ "--depth": item.depth } as CSSProperties}>
      {row.$ === "Work" ? <WorkHead row={row} />
        : row.$ === "Sum" ? <Sum row={row} />
        : row.$ === "Box" ? <BoxHead row={row} />
        : row.$ === "Msg" ? <Msg row={row} />
        : row.$ === "Line" ? <Line row={row} />
        : <Cap row={row} />}
    </div>
  );
}, same);
