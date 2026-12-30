import { CaretDownIcon, CaretRightIcon, ClockCounterClockwiseIcon, MagnifyingGlassIcon, TerminalWindowIcon, XIcon } from "@phosphor-icons/react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { cn } from "cn";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { lasted, n_of } from "../../lib/figures.ts";
import { past_said } from "../../lib/time.ts";
import { submon_live } from "../../lib/tree.ts";
import type { SubmonRow } from "../../protocol/app.ts";
import type { EndedAsk, EndedCount, EndedRow } from "../../protocol/command.ts";
import { failure } from "./api.ts";
import { Face } from "./Avatar.tsx";
import { Dots } from "./Dots.tsx";
import { useFold } from "./folds.ts";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger, InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, Spinner } from "./kit/kit.ts";
import { useMonland } from "./monland.ts";
import { ended, ending, type Page, usePoll } from "./running.ts";
import { useSettled } from "./settled.ts";
import { useSteady } from "./steady.ts";
import { RED, submon_over, submon_said, submon_seed, useNow } from "./Submons.tsx";

export type Open = (id: string) => LinkProps;

type Shown = { mon: string | null; open: Open; on: string | undefined; beside: EndedRow | undefined; now: number };

const PAGE = 30;
const EARLIER = 5;
const TYPED = 250;
const LONG = 1000;

const ROW = "mx-1.5 flex min-h-14 items-center gap-3 rounded-2xl py-1.5 ps-4 pe-2.5";
const NAME = "font-medium wrap-anywhere in-[.panel]:text-sm";

const Loaded = createContext(() => {});

const cut_off = (n: number) => (n === 0 ? null : <span className={RED}>{n.toLocaleString("en-US")} cut off</span>);

const Line = ({ parts }: { parts: ReactNode[] }) => <div className="text-sm text-muted-foreground tabular-nums"><Dots parts={parts} /></div>;

const Go = () => <span className="grid size-8 shrink-0 place-items-center text-dim"><CaretRightIcon size={16} /></span>;

export const Down = () => <span className="grid size-8 shrink-0 place-items-center text-muted-foreground"><CaretDownIcon size={16} weight="bold" className="group-data-panel-open:rotate-180" /></span>;

export const Rail = ({ wide = false, children }: { wide?: boolean; children: ReactNode }) => <div className={cn("relative ps-3 before:absolute before:inset-y-1 before:start-0 before:w-0.5 before:rounded-full before:bg-border", wide ? "ms-10.25 me-1.5 mb-1" : "ms-9.25 me-1.5")}>{children}</div>;

// by_hand: what the user changes themselves, which holds up no press
export function Still({ at, by_hand, children }: { at: string[]; by_hand?: unknown; children: ReactNode }): ReactNode {
  const place = at.join(" ");
  const [first, setFirst] = useState<{ place: string | null; by_hand: unknown }>({ place, by_hand });
  if (first.by_hand !== by_hand) {
    setFirst({ place, by_hand });
  } else if (first.place !== null && first.place !== place) {
    setFirst({ place: null, by_hand });
  }
  const settled = useSettled(place);
  return <div className={place === first.place || settled ? undefined : "pointer-events-none"}>{children}</div>;
}

export function Fold({ icon, name, parts, end, open, marked = false, turn, children }: { icon: ReactNode; name: string; parts: ReactNode[]; end?: number; open: boolean; marked?: boolean; turn: (open: boolean) => void; children: ReactNode }): ReactNode {
  return (
    <Collapsible open={open} onOpenChange={turn}>
      <CollapsibleTrigger className={cn(ROW, "group w-[calc(100%-0.75rem)] text-start", marked && !open && "bg-muted")}>
        <span className="grid w-8 shrink-0 place-items-center text-dim">{icon}</span>
        <span className="min-w-0 flex-1"><span className={cn("block", NAME)}>{name}</span><Line parts={parts} /></span>
        {end === undefined ? null : <span className="text-sm text-muted-foreground tabular-nums">{end.toLocaleString("en-US")}</span>}
        <Down />
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}

function CommandLine({ row, who, shown: { open, on, now } }: { row: EndedRow; who?: string; shown: Shown }): ReactNode {
  const end = ending(row, now);
  const cut = row.how.$ === "cut";
  const said = end === null ? null : cut ? <span className={end.bad ? RED : undefined}>{end.said + " " + past_said(row.at, now)}</span> : end.said;
  const place = row.device === "" ? null : "on " + row.device;
  const never = row.waits === true ? "never started" : undefined;
  return (
    <Link {...open(row.id)} aria-current={row.id === on ? "page" : undefined} className="flex min-h-13 items-center gap-3 rounded-2xl ps-2 pe-2.5 aria-[current=page]:bg-muted">
      {cut ? <TerminalWindowIcon size={20} className="w-7 shrink-0 text-dim" /> : null}
      <span className="min-w-0 flex-1 py-1.5"><span className={cn("block", cut ? NAME : "wrap-anywhere in-[.panel]:text-sm")}>{row.name}</span><Line parts={(cut ? [said, who, never, place] : [who, past_said(row.at, now), never ?? "took " + lasted(row.at - row.since), said, place]).filter((x) => x !== undefined)} /></span>
      <Go />
    </Link>
  );
}

type Whole = Exclude<EndedAsk, { ids: string[] }>;

type Got = { rows: EndedRow[]; more: boolean; days: number };

function List({ ask, n, who, foot, shown }: { ask: Whole; n?: number; who?: (row: EndedRow) => string | undefined; foot?: (got: Got) => string; shown: Shown }): ReactNode {
  const [got, setGot] = useState<Got | null>(null);
  const [state, setState] = useState<"asks" | "rests" | { why: string }>("asks");
  const loaded = useContext(Loaded);
  const [asked] = useState(ask);
  const [whole] = useState(n);
  const load = useCallback(async (rows: EndedRow[]) => {
    const last = rows.at(-1);
    const more = await ended(last === undefined ? asked : { ...asked, before: { at: last.at, id: last.id } });
    setState(more.ok ? "rests" : { why: failure(more) });
    more.ok && setGot((was) => ((was?.rows.length ?? 0) === rows.length ? { ...more.data, rows: [...rows, ...more.data.rows] } : was));
    loaded();
  }, [asked, loaded]);
  const none = got === null;
  const first = useCallback(async () => {
    none && await load([]);
  }, [none, load]);
  usePoll(first, null);
  const rows = got?.rows ?? [];
  const again = () => {
    setState("asks");
    void load(rows);
  };
  const left = whole === undefined ? 0 : Math.min(PAGE, whole - rows.length);
  return (
    <>
      {rows.map((row) => <CommandLine key={row.id} row={row} who={who?.(row)} shown={shown} />)}
      {typeof state === "object" ? <p className="px-2 py-1 text-sm text-muted-foreground" role="alert">{state.why}</p> : null}
      {state === "asks" && got === null ? <Spinner className="m-3 text-muted-foreground" />
        : typeof state === "object" || got?.more === true ? <div className="px-2 py-1"><Button variant="outline" className="h-11" disabled={state === "asks"} onClick={again}>{typeof state === "object" ? "Try again" : left > 0 ? "Show " + left + " earlier" : "Show earlier ones"}</Button></div>
        : got === null || foot === undefined ? null : <p className="px-2 pt-1 pb-2 text-sm text-muted-foreground" role="status">{foot(got)}</p>}
    </>
  );
}

const found_said = ({ rows, days }: Got) => (rows.length === 0 ? "Nothing" : rows.length.toLocaleString("en-US")) + " found" + (days === 0 ? "." : " in the last " + n_of(days, "day") + ".");

type Who = { mon: EndedCount["mon"]; submon?: EndedCount["submon"]; name: string; n: number; last: number };

const id_of = ({ mon, submon }: Pick<Who, "mon" | "submon">) => submon ?? mon;

function whose(counts: EndedCount[], over: SubmonRow[]): Who[] {
  const ran = counts.map((c): Who => ({ mon: c.mon, submon: c.submon, name: c.submon_name ?? "A submon", n: c.n, last: Math.max(c.last, over.find((w) => w.id === c.submon)?.ended ?? 0) }));
  const idle = over.filter((w) => !counts.some((c) => c.submon === w.id)).map((w): Who => ({ mon: w.mon, submon: w.id, name: w.name, n: 0, last: w.ended ?? 0 }));
  return [...ran, ...idle].sort((a, b) => Number(a.submon !== undefined) - Number(b.submon !== undefined) || b.last - a.last);
}

function WhoRow({ who, name, count, w, since, shown }: { who: Who; name: string; count: EndedCount | undefined; w: SubmonRow | undefined; since: number; shown: Shown }): ReactNode {
  const [fold, turn] = useFold("ended " + id_of(who));
  const picture = useMonland((s) => (who.submon === undefined ? s.team.find((m) => m.id === who.mon)?.picture : undefined) ?? "");
  const face = <Face picture={picture} id={who.submon === undefined ? who.mon : submon_seed(who.submon)} mood="idle" size={who.submon === undefined ? 32 : 28} />;
  const parts = [w === undefined ? "last " + past_said(count?.last ?? who.last, shown.now) : submon_live(w) ? "at work" : submon_said(w, shown.now), cut_off(count?.cut ?? 0)];
  if (who.n === 0) {
    return <SubmonLink mon={who.mon} w={w} name={name} parts={parts} face={face} />;
  }
  return (
    <Fold icon={face} name={name} parts={parts} end={count?.n ?? who.n} open={fold === "open"} marked={shown.beside?.mon === who.mon && shown.beside.submon === who.submon} turn={turn}>
      <Rail>
        {w === undefined ? null : <Link to="/m/$mon/s/$submon" params={{ mon: w.mon, submon: w.id }} className="flex min-h-11 items-center gap-2 ps-2 pe-2.5 font-medium text-act-ink"><span className="min-w-0 flex-1 wrap-anywhere">Open {w.name}</span><Go /></Link>}
        <List ask={{ by: { mon: who.mon, submon: who.submon ?? null }, since }} n={count?.n} shown={shown} />
      </Rail>
    </Fold>
  );
}

function SubmonLink({ mon, w, name, parts, face }: { mon: string; w: SubmonRow | undefined; name: string; parts: ReactNode[]; face: ReactNode }): ReactNode {
  const row = <><span className="grid w-8 shrink-0 place-items-center">{face}</span><span className="min-w-0 flex-1"><span className={cn("block", NAME)}>{name}</span><Line parts={parts} /></span></>;
  return w === undefined ? <div className={ROW}>{row}</div> : <Link to="/m/$mon/s/$submon" params={{ mon, submon: w.id }} className={ROW}>{row}<Go /></Link>;
}

const Head = ({ children, end }: { children: string; end?: number }) => <h3 className="flex px-5.5 pt-2.5 pb-0.5 font-sans text-sm font-semibold text-muted-foreground tabular-nums"><span className="min-w-0 flex-1 truncate">{children}</span>{end === undefined ? null : <span className="pe-9 font-normal">{end.toLocaleString("en-US")}</span>}</h3>;

function Groups({ page, submons, shown }: { page: Page; submons: SubmonRow[]; shown: Shown }): ReactNode {
  const team = useMonland((s) => s.team);
  const name = (id: string) => team.find((m) => m.id === id)?.name ?? "A deleted mon";
  const over = submons.filter((w) => submon_over(submons, w, page.running));
  const today = page.midnight;
  const since_then = whose(page.counts, over.filter((w) => (w.ended ?? 0) >= today));
  const [all, setAll] = useState(since_then);
  if (all.length === 0 && since_then.length > 0) {
    setAll(since_then);
  }
  const [{ since, cut, cuts, before }] = useState(() => ({ since: today, cut: page.cut.filter((row) => row.at < today), cuts: page.cuts - page.counts.reduce((sum, c) => sum + c.cut, 0), before: over.filter((w) => (w.ended ?? 0) < today && !page.counts.some((c) => c.submon === w.id)).sort((a, b) => (b.ended ?? 0) - (a.ended ?? 0)).map((w) => w.id) }));
  const [most, setMost] = useState(EARLIER);
  const count_of = (who: Who) => page.counts.find((c) => c.mon === who.mon && c.submon === who.submon);
  const rows = (mine: Who[]) => mine.map((who) => <WhoRow key={id_of(who)} who={who} name={who.submon === undefined ? name(who.mon) + " itself" : who.name} count={count_of(who)} w={submons.find((w) => w.id === who.submon)} since={since} shown={shown} />);
  const mons = [...new Set(all.toSorted((a, b) => b.last - a.last).map((who) => who.mon))];
  const earlier = before.flatMap((id) => submons.find((w) => w.id === id) ?? []);
  return (
    <>
      {cuts > 0 ? <Cuts rows={cut} n={cuts} since={since} shown={shown} /> : null}
      {shown.mon !== null ? rows(all) : mons.map((mon) => (
        <section key={mon} aria-label={name(mon)}>
          <Head end={page.counts.reduce((n, c) => n + (c.mon === mon ? c.n : 0), 0)}>{name(mon)}</Head>
          {rows(all.filter((who) => who.mon === mon))}
        </section>
      ))}
      {earlier.length === 0 ? null : <Head>Submons that ended before today</Head>}
      {earlier.slice(0, most).map((w) => <SubmonLink key={w.id} mon={w.mon} w={w} name={w.name} parts={[submon_said(w, shown.now)]} face={<Face picture="" id={submon_seed(w.id)} mood="idle" size={28} />} />)}
      {earlier.length <= most ? null : <div className="px-5.5 py-1"><Button variant="outline" className="h-11" onClick={() => setMost(most + EARLIER)}>Show {Math.min(EARLIER, earlier.length - most)} more</Button></div>}
    </>
  );
}

function Find({ words, find, asks }: { words: string; find: (words: string) => void; asks: boolean }): ReactNode {
  return (
    <InputGroup className="mx-5.5 mt-1 mb-1.5 h-11 w-auto">
      <InputGroupAddon>{asks ? <Spinner className="size-5" /> : <MagnifyingGlassIcon className="size-5" />}</InputGroupAddon>
      <InputGroupInput className="h-full" type="text" maxLength={LONG} enterKeyHint="search" aria-label="Find a command" placeholder="Find a command" value={words} onChange={(ev) => find(ev.target.value)} onKeyDown={(ev) => (ev.nativeEvent.isComposing ? undefined : ev.key === "Escape" ? find("") : ev.key === "Enter" ? ev.currentTarget.blur() : undefined)} />
      {words === "" ? null : <InputGroupAddon align="inline-end" className="py-0 pe-0"><InputGroupButton size="icon-sm" className="size-11" aria-label="Clear" onClick={() => find("")}><XIcon /></InputGroupButton></InputGroupAddon>}
    </InputGroup>
  );
}

function useTyped(words: string): string {
  const [typed, setTyped] = useState(words);
  useEffect(() => {
    const timer = setTimeout(() => setTyped(words), TYPED);
    return () => clearTimeout(timer);
  }, [words]);
  return words === "" ? "" : typed;
}

function Found({ words, mon, hidden, ready, shown }: { words: string; mon: SubmonRow["mon"] | undefined; hidden: boolean; ready: (words: string) => void; shown: Shown }): ReactNode {
  const team = useMonland((s) => s.team);
  const here = useRef(false);
  const loaded = useContext(Loaded);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const done = useCallback(() => {
    here.current && ready(words);
    loaded();
  }, [words, ready, loaded]);
  const who = (row: EndedRow) => row.submon_name ?? team.find((m) => m.id === row.mon)?.name;
  return <Loaded value={done}><div hidden={hidden} className="mx-3.5"><List ask={{ words, mon }} who={who} foot={found_said} shown={shown} /></div></Loaded>;
}

function Cuts({ rows, n, since, shown }: { rows: EndedRow[]; n: number; since: number; shown: Shown }): ReactNode {
  const team = useMonland((s) => s.team);
  const [all, setAll] = useState(false);
  const mon_of = (row: EndedRow) => team.find((m) => m.id === row.mon)?.name;
  const who = (row: EndedRow) => [row.submon_name, shown.mon !== null && row.submon_name !== undefined ? undefined : mon_of(row)].filter((x) => x !== undefined).join(", ");
  const last = rows.at(-1);
  const before = last === undefined ? { at: since, id: "" } : { at: last.at, id: last.id };
  return (
    <Rail wide>
      {rows.map((row) => <CommandLine key={row.id} row={row} who={who(row)} shown={shown} />)}
      {n <= rows.length ? null
        : all ? <List key={before.id} ask={{ cut: true, mon: team.find((m) => m.id === shown.mon)?.id, before }} n={n - rows.length} who={who} shown={shown} />
        : <Button variant="ghost" className="h-11 px-2 font-normal text-destructive" onClick={() => setAll(true)}>{(n - rows.length).toLocaleString("en-US")} {last === undefined ? "cut off before today" : "more cut off"}<CaretDownIcon weight="bold" /></Button>}
    </Rail>
  );
}

export function EndedToday({ mon, page, arrival, submons, open, on, beside }: { mon: string | null; page: Page; arrival: Page | null; submons: SubmonRow[]; open: Open; on: string | undefined; beside: EndedRow | undefined }): ReactNode {
  const now = useNow(true);
  const team = useMonland((s) => s.team);
  const [fold, turn] = useFold("ended");
  const [words, find] = useState("");
  const typed = useTyped(words).trim();
  const [found, setFound] = useState("");
  if (typed === "" && found !== "") {
    setFound("");
  }
  const [sought, setSought] = useState(false);
  if (typed !== "" && !sought) {
    setSought(true);
  }
  const steady = useSteady(sought);
  const [loads, setLoads] = useState(0);
  const loaded = useCallback(() => setLoads((n) => n + 1), []);
  const known = useMonland((s) => mon === null || s.greeted);
  const shown = { mon, open, on, beside, now };
  const n = page.counts.reduce((sum, c) => sum + c.n, 0);
  const chosen_for = page.midnight + (n === 0 ? " none yet" : "");
  const over = submons.filter((w) => submon_over(submons, w, page.running) && (w.ended ?? 0) >= page.midnight).length;
  const count = [over === 0 ? "" : n_of(over, "submon"), n === 0 ? "" : n_of(n, "command")].filter((x) => x !== "").join(", ");
  const parts = [count, cut_off(page.cuts)];
  const mine = team.find((m) => m.id === mon)?.id;
  return (
    <Loaded value={loaded}>
      <Fold icon={<ClockCounterClockwiseIcon size={20} />} name="Ended today" parts={count === "" && page.cuts === 0 ? ["Nothing yet"] : parts} open={fold === "open"} marked={beside !== undefined} turn={(to) => {
        setSought(false);
        turn(to);
      }}>
        <Still at={[chosen_for, String(loads)]}>
          <Find words={words} find={find} asks={typed !== found} />
          <div ref={steady}>
            {arrival === null || !known ? null : <div hidden={found !== ""}><Groups key={page.midnight} page={page} submons={submons} shown={shown} /></div>}
            {[...new Set([found, typed])].filter((x) => x !== "").map((x) => <Found key={x} words={x} mon={mine} hidden={x !== found} ready={setFound} shown={shown} />)}
          </div>
        </Still>
      </Fold>
      {fold === undefined && arrival !== null && arrival.cuts > 0 ? <Cuts rows={arrival.cut} n={arrival.cuts} since={arrival.midnight} shown={shown} /> : null}
    </Loaded>
  );
}

export function EndedOf({ mon, submon, count, since, open }: { mon: EndedCount["mon"]; submon: SubmonRow["id"]; count: EndedCount; since: number; open: Open }): ReactNode {
  const now = useNow(true);
  const [fold, turn] = useFold("ended " + submon);
  return (
    <Collapsible open={fold === "open"} onOpenChange={turn}>
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-3 ps-2 pe-0.5 text-start text-sm tabular-nums">
        <span className="min-w-0 flex-1"><Dots parts={[count.n.toLocaleString("en-US") + " ended today", cut_off(count.cut)]} /></span>
        <Down />
      </CollapsibleTrigger>
      <CollapsibleContent><List key={since} ask={{ by: { mon, submon }, since }} n={count.n} shown={{ mon, open, on: undefined, beside: undefined, now }} /></CollapsibleContent>
    </Collapsible>
  );
}
