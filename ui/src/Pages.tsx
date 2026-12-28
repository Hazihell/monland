import { DesktopIcon, GearSixIcon, HandPalmIcon, PlayIcon, PlusIcon, PushPinIcon, PushPinSlashIcon } from "@phosphor-icons/react";
import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import { useEffect, useState, type ReactNode } from "react";
import type { Pin, SubmonRow } from "../../protocol/app.ts";
import type * as App from "../../protocol/app.ts";
import { figures } from "../../lib/figures.ts";
import type { MonId } from "../../lib/ids.ts";
import { Blank } from "./Blank.tsx";
import { api } from "./api.ts";
import { Ask } from "./Ask.tsx";
import { Face } from "./Avatar.tsx";
import { Back } from "./Back.tsx";
import { Dots } from "./Dots.tsx";
import {
  Alert, AlertAction, AlertTitle, Badge, Button, buttonVariants, Item, ItemContent, ItemDescription, ItemMedia, ItemTitle, Tabs, TabsList, TabsTrigger,
  ToggleGroup, ToggleGroupItem,
} from "./kit/kit.ts";
import { MOODS, mood_of, show, useMonland, submon_mood, submons_said } from "./monland.ts";
import { Minis, type Mini } from "./Minis.tsx";
import { Commands } from "./Running.tsx";
import { useComputer } from "./running.ts";
import { submon_seed } from "./Submons.tsx";
import { Context, Heading, Todos, useContext, useGoing } from "./Panel.tsx";

// what makes a count's badge, keyed by the count, pop in once it changed in
// sight: not as a page first draws it, nor as the same badge starts counting
// another mon's (of: whose)
export function usePop(n: number, of = ""): string {
  const [last, setLast] = useState({ n, of, changed: false });
  if (last.of !== of || last.n !== n) {
    setLast({ n, of, changed: last.of === of });
  }
  return last.changed ? "animate-pop" : "";
}

// a mon's submons that matter now, as small faces of their own
function minis_of(submons: SubmonRow[]): Mini[] {
  return submons.flatMap((w) => {
    const mood = submon_mood(w);
    return mood === null ? [] : [{ key: w.id, seed: submon_seed(w), mood }];
  });
}

// a mon as a row: its avatar acts out its mood, which only a screen
// reader hears said, and the line under its name holds its last words;
// beside its name, its submons'
function MonItem({ m, side }: { m: App.MonRow; side: boolean }): ReactNode {
  const mood = useMonland((s) => mood_of(m, s));
  const said = m.last === "" ? m.about : m.last;
  const pop = usePop(m.unread);
  const submons = m.submons ?? [];
  const going = useGoing(m.id);
  return (
    <Item size="xs" className={cn("col-span-full mx-1.5 grid min-h-20 w-auto grid-cols-subgrid gap-x-3 py-1.25 pe-3.75 aria-[current=page]:bg-muted active:bg-muted", side ? "ps-2.25" : "ps-2")} render={<Link to="/m/$mon" params={{ mon: m.id }} />}>
      <ItemMedia className="group-has-data-[slot=item-description]/item:translate-y-0 group-has-data-[slot=item-description]/item:self-center"><Face picture={m.picture} id={m.id} mood={mood} size={side ? 56 : 68} /></ItemMedia>
      <ItemContent className="col-[2/-1] grid min-w-0 grid-cols-subgrid grid-rows-[auto_1.5rem] items-center group-data-[size=xs]/item:gap-y-1">
        <ItemTitle className="col-span-full line-clamp-none flex w-auto min-w-0 items-center gap-2"><b className="truncate font-heading text-xl/[1.15] font-bold tracking-[-0.015em]">{m.name}</b><Minis items={minis_of(submons)} label={submons_said(submons)} /></ItemTitle>
        <ItemDescription className="line-clamp-1 wrap-anywhere">{MOODS[mood] === "" ? null : <span className="sr-only">{MOODS[mood] + ". "}</span>}{said}</ItemDescription>
        <span className="flex items-center gap-2.5">
          {side && going > 0 ? <Badge variant="ghost" className="px-0 text-sm text-muted-foreground tabular-nums [&>svg]:size-4!" aria-label={going + " at work"}><PlayIcon />{going}</Badge> : null}
          {m.waiting.length > 0 ? <Badge variant="ghost" className="px-0 text-sm text-act-ink tabular-nums [&>svg]:size-4!" aria-label={m.waiting.length + " waiting on you"}><HandPalmIcon />{m.waiting.length}</Badge> : null}
          {m.unread > 0 ? <Badge key={m.unread} className={cn(COUNT, pop)} aria-label={m.unread + " unread"}>{m.unread > 99 ? "99+" : m.unread}</Badge> : null}
        </span>
      </ItemContent>
    </Item>
  );
}

const COUNT = "ms-auto h-6 min-w-6 px-1.5 font-bold tabular-nums";

function Waits({ side }: { side: boolean }): ReactNode {
  const n = useMonland((s) => s.team.reduce((sum, m) => sum + (m.archived === 0 ? m.waiting.length : 0), 0));
  const pop = usePop(n);
  const path = useLocation().pathname;
  const any = useMonland((s) => s.team.some((m) => m.archived === 0));
  return (
    <Item size="xs" className={cn("mx-[calc(var(--gut,0px)+0.375rem)] mb-1 w-auto flex-nowrap gap-3 pe-3.75 text-base font-semibold active:bg-muted", side ? "ps-2.25 aria-[current=page]:bg-muted" : "ps-2", n === 0 && "text-dim")} render={<Link to="/waiting" aria-current={side && path === "/" && any ? "page" : undefined} />}>
      <ItemMedia className={cn(side ? "w-14" : "w-17", n > 0 && "text-act-ink")}><HandPalmIcon size={22} /></ItemMedia>
      Waiting on you
      <Badge key={n} variant={n === 0 ? "secondary" : "default"} className={cn(COUNT, pop)}>{n}</Badge>
    </Item>
  );
}

function Computer({ side }: { side: boolean }): ReactNode {
  const now = useComputer();
  const { cpu, temp } = figures(now ?? { temp: null, cpu: null, memory: null, disk: null });
  const on = useLocation().pathname.startsWith("/pc");
  return (
    <Item size="xs" className={cn("mx-[calc(var(--gut,0px)+0.375rem)] mb-1 w-auto flex-nowrap gap-3 pe-3.75 text-base font-semibold aria-[current=page]:bg-muted active:bg-muted", side ? "ps-2.25" : "ps-2")} render={<Link to="/pc" aria-current={on ? "page" : undefined} />}>
      <ItemMedia className={side ? "w-14" : "w-17"}><DesktopIcon size={22} /></ItemMedia>
      This PC
      <span className="ms-auto text-sm font-normal text-muted-foreground tabular-nums"><Dots parts={[cpu === null ? null : cpu.n + (side ? "%" : "% CPU"), temp === null ? null : <span className={temp.hot ? "text-destructive" : undefined}>{temp.n + " °C"}</span>]} /></span>
    </Item>
  );
}

const PLACE = cn(buttonVariants({ variant: "outline", size: "icon-lg" }), "aria-[current=page]:bg-act/16 aria-[current=page]:text-act-ink");

// the home screen: every mon with what it does now and its last words;
// on a wide screen, the list beside the open chat
export function Mons({ side = false }: { side?: boolean }): ReactNode {
  const team = useMonland((s) => s.team).filter((m) => m.archived === 0);
  return (
    <section className={side ? "flex h-full flex-col" : "page"}>
      <header className={cn("head", side && "pl-21")}>
        <h1>Mons</h1>
        <Link to="/new" className={PLACE} aria-label="New mon"><PlusIcon weight="bold" className="size-5" /></Link>
        <Link to="/settings" className={PLACE} aria-label="Monland's settings"><GearSixIcon className="size-5" /></Link>
      </header>
      <Waits side={side} />
      <Computer side={side} />
      <div className="scroll grid grid-cols-[auto_minmax(0,1fr)_auto] content-start gap-x-3">
        {team.map((m) => <MonItem key={m.id} m={m} side={side} />)}
      </div>
    </section>
  );
}

function Lede({ children }: { children: ReactNode }): ReactNode {
  return <p className="mx-(--gut) px-5.5 pb-3 text-sm/snug text-balance text-muted-foreground">{children}</p>;
}

// hold the mon for one of its pages, without its chat counted read
export function useHold(mon: string): void {
  useEffect(() => {
    show(mon, false);
    return () => show(null);
  }, [mon]);
}

// what goes on for one mon without the owner: its submons, their commands
// and its own, and its timers
export function Running({ mon }: { mon: string }): ReactNode {
  const name = useMonland((s) => s.team.find((m) => m.id === mon)?.name ?? "");
  useHold(mon);
  return (
    <Commands
      mon={mon}
      head={(
        <>
          <header className="head">
            <Back to={"/m/" + mon} label="Back to the chat" />
            <h1>Running</h1>
          </header>
          {name === "" ? null : <Lede>What {name} has going, its submons too.</Lede>}
        </>
      )}
    />
  );
}

export function Todo({ mon }: { mon: string }): ReactNode {
  const name = useMonland((s) => s.team.find((m) => m.id === mon)?.name ?? "");
  useHold(mon);
  return (
    <section className="page">
      <header className="head">
        <Back to={"/m/" + mon} label="Back to the chat" />
        <h1>Todo</h1>
      </header>
      {name === "" ? null : <Lede>{name} keeps its plan here, and what you leave for later.</Lede>}
      <div className="scroll"><Todos mon={mon} /></div>
    </section>
  );
}

// a pin's line under its text: who it holds for, how long, when last used
function pin_note(pin: Pin, names: Map<string, string>): ReactNode {
  const scope = pin.for === null ? "Shared" : pin.for.map((id) => names.get(id) ?? id).join(", ");
  return <Dots parts={[scope, pin.until === null ? "lasting" : "until " + pin.until, "used " + pin.used]} />;
}

export function MemoryHead({ mon, at }: { mon: string; at: "pins" | "view" | "tree" }): ReactNode {
  const name = useMonland((s) => s.team.find((m) => m.id === mon)?.name ?? "");
  return (
    <>
      <header className="head">
        <Back to={"/m/" + mon} label="Back to the chat" />
        <h1>Memory</h1>
      </header>
      {name === "" ? null : <Lede>{name}'s context and memory.</Lede>}
      <Tabs value={at} render={<nav aria-label="Memory" />} className="mx-[calc(var(--gut)+1.375rem)] mb-2">
        <TabsList className="w-full max-w-88 group-data-horizontal/tabs:h-11">
          <TabsTrigger value="pins" className={TAB_AREA} nativeButton={false} render={<Link to="/m/$mon/memory" params={{ mon }} replace />}>Pins</TabsTrigger>
          <TabsTrigger value="view" className={TAB_AREA} nativeButton={false} render={<Link to="/m/$mon/tree" params={{ mon }} hash="view" replace activeOptions={{ includeHash: true }} />}>View</TabsTrigger>
          <TabsTrigger value="tree" className={TAB_AREA} nativeButton={false} render={<Link to="/m/$mon/tree" params={{ mon }} replace activeOptions={{ includeHash: true }} />}>Tree</TabsTrigger>
        </TabsList>
      </Tabs>
    </>
  );
}

const TAB_AREA = "before:absolute before:inset-x-0 before:-inset-y-1";

type Scope = MonId | "" | null;

// what is kept: how full the mon's context is, and the pins, each
// shared or held for some mons, shown all or one scope's (filter: null
// for all, "" for the shared ones, else a mon's id)
export function Memory({ mon }: { mon: string }): ReactNode {
  const team = useMonland((s) => s.team);
  const [pins, setPins] = useState<Pin[] | null | undefined>(undefined);
  const [filter, setFilter] = useState<Scope>(null);
  const names = new Map(team.map((m) => [m.id, m.name]));
  const context = useContext(mon) !== null;
  const all = pins ?? [];
  const scopes: [Scope, string][] = [
    [null, "All"],
    ...(all.some((p) => p.for === null) ? [["", "Shared"] as [Scope, string]] : []),
    ...team.filter((m) => all.some((p) => p.for?.includes(m.id) === true)).map((m): [Scope, string] => [m.id, m.name]),
  ];
  const at = Math.max(0, scopes.findIndex(([key]) => key === filter));
  const [on] = scopes[at];
  const shown = all.filter((p) => on === null || (on === "" ? p.for === null : p.for?.includes(on) === true));
  useHold(mon);
  const load = (unpin: number | null) => {
    const init = unpin === null ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unpin }) };
    void api("/api/pins", { init }).then((got) => setPins(got.ok ? got.data : null));
  };
  useEffect(() => load(null), []);
  return (
    <section className="page">
      <MemoryHead mon={mon} at="pins" />
      <div className="scroll">
        <Context mon={mon} label />
        {context ? <Heading>Pins</Heading> : null}
        <Lede>What your mons learned about you and keep outside the memory's compression, shared with every mon or held for a few.</Lede>
        {scopes.length < 3 ? null : (
          <div className="scroll-fade-x scrollbar-none overflow-x-auto px-5.5 py-1">
            <ToggleGroup spacing={1} aria-label="Show the pins of" value={[String(at)]} onValueChange={([to]) => to !== undefined && setFilter(scopes[Number(to)][0])}>
              {scopes.map(([key, text], k) => <ToggleGroupItem key={key ?? "all"} value={String(k)}>{text}</ToggleGroupItem>)}
            </ToggleGroup>
          </div>
        )}
        {pins === undefined ? null
          : pins === null ? <Alert variant="destructive" className="mx-5.5 w-auto has-data-[slot=alert-action]:pe-28"><AlertTitle>Could not read the pins.</AlertTitle><AlertAction className="top-1.5"><Button variant="outline" size="sm" className="text-foreground" onClick={() => load(null)}>Try again</Button></AlertAction></Alert>
          : pins.length === 0 ? <Blank>None yet. A mon pins what you teach it for good, for every mon or only the ones it fits.</Blank>
          : shown.map((pin) => (
            <Item key={pin.id} size="xs" className="flex-nowrap gap-3 px-5.5">
              <ItemMedia className="w-8 text-dim"><PushPinIcon size={20} /></ItemMedia>
              <ItemContent className="min-w-0">
                <ItemTitle className="line-clamp-none font-normal text-pretty wrap-anywhere">{pin.text}</ItemTitle>
                <ItemDescription className="line-clamp-none">{pin_note(pin, names)}</ItemDescription>
              </ItemContent>
              <Ask hint="Unpin" title="Unpin this?" about="Mons stop following it." verb="Unpin" yes={() => load(pin.id)}><Button variant="outline" size="icon-lg" className="text-muted-foreground in-[.offline]:opacity-45" aria-label="Unpin"><PushPinSlashIcon /></Button></Ask>
            </Item>
          ))}
      </div>
    </section>
  );
}
