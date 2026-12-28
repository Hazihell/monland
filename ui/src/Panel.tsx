import { AlarmIcon, ClockClockwiseIcon, GearSixIcon, ListChecksIcon, PaintBrushIcon, PlayIcon, TerminalWindowIcon, TreeStructureIcon, BrainIcon, XIcon } from "@phosphor-icons/react";
import { Link, type LinkProps, Navigate, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { type Dispatch, type SetStateAction, useEffect, useState, type ReactNode } from "react";
import { Asked, useWaiting } from "./Asked.tsx";
import type { Needs } from "./Back.tsx";
import { Blank } from "./Blank.tsx";
import { Ask } from "./Ask.tsx";
import { Dots } from "./Dots.tsx";
import { Hint } from "./Hint.tsx";
import {
  Badge, Button, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, Item, ItemContent, ItemDescription, ItemMedia, ItemTitle,
  Progress, Separator, Spinner, ToggleGroup, ToggleGroupItem,
} from "./kit/kit.ts";
import { type StoredTimer, timer_read, timer_runs } from "../../lib/timer.ts";
import * as View from "./view.ts";
import { clock } from "../../lib/time.ts";
import type { BgJob, Waiting } from "../../protocol/app.ts";
import { act, useMonland } from "./monland.ts";
import { MenuPieces, PanelParts, PanelPieces } from "./Pieces.tsx";
import { useSettled } from "./settled.ts";
import { paged, todo_left, TodoList, useTodo } from "./Todo.tsx";
import { useSubmons, submon_live, SubmonRows } from "./Submons.tsx";

// everything about one mon past its chat: what goes on for it, its memory,
// its settings; a menu dropped from its face on a phone, a column beside the
// chat on a screen wide enough

const NO_JOBS: BgJob[] = [];
const NO_TIMERS: StoredTimer[] = [];

// the client holds one mon at a time: its jobs, timers and context are
// known only while it is that one
export function useHeld(mon: string): boolean {
  return useMonland((s) => s.mon === mon && s.loaded);
}

// how many things work for the mon now: its submons at work and its
// background jobs; timers wait, so they don't count
export function useGoing(mon: string): number {
  return useMonland((s) => {
    const mon_row = s.team.find((m) => m.id === mon);
    return (mon_row?.submons?.filter(submon_live).length ?? 0) + (s.mon === mon ? s.jobs.length : 0);
  });
}

export function useContext(mon: string): number | null {
  return useMonland((s) => (s.mon === mon && s.talk?.meter ? View.conversation_percent(s.talk.meter) : null));
}

export function Loading(): ReactNode {
  return <Spinner className="mx-5.5 my-2 text-muted-foreground" />;
}

// the mon's submons, background jobs and timers
export function RunList({ mon }: { mon: string }): ReactNode {
  const held = useHeld(mon);
  const submons = useSubmons(mon);
  const allJobs = useMonland((s) => s.jobs);
  const allTimers = useMonland((s) => s.timers);
  const jobs = held ? allJobs : NO_JOBS;
  const timers = held ? allTimers : NO_TIMERS;
  if (submons.length + jobs.length + timers.length === 0) {
    return held ? <Blank>Nothing runs right now.</Blank> : <Loading />;
  }
  return (
    <div className="pb-2">
      <SubmonRows mon={mon} ended={false} />
      {jobs.map((job) => (
        <Item key={job.device + job.id} size="xs" className="flex-nowrap gap-3 px-5.5">
          <ItemMedia className="w-8 text-dim"><TerminalWindowIcon size={18} /></ItemMedia>
          <ItemContent>
            <ItemTitle className="in-[.panel]:text-sm">Job <span className="font-mono text-[0.84em]">{job.id}</span></ItemTitle>
            <ItemDescription>on {job.device}</ItemDescription>
          </ItemContent>
          <Ask hint="Stop" title={"Stop job " + job.id + "?"} verb="Stop the job" no="Let it run" yes={() => act({ $: "StopJob", job })}>
            <Button variant="outline" size="icon-lg" className="text-muted-foreground in-[.offline]:opacity-45" aria-label={"Stop job " + job.id}><XIcon weight="bold" /></Button>
          </Ask>
        </Item>
      ))}
      {timers.map(timer_read).map((timer) => (
        <Item key={timer.id} size="xs" className="flex-nowrap gap-3 px-5.5">
          <ItemMedia className="w-8 text-dim">{timer.$ === "wake" ? <AlarmIcon size={22} /> : <ClockClockwiseIcon size={22} />}</ItemMedia>
          <ItemContent className="min-w-0">
            <ItemTitle className={cn("line-clamp-2 wrap-anywhere in-[.panel]:text-sm", timer.$ !== "wake" && timer.label === "" && "font-mono text-[0.84em]")}>{timer.$ === "wake" ? timer.text : timer.label !== "" ? timer.label : timer.run.command}</ItemTitle>
            <ItemDescription>Next {clock(Date.parse(timer.at))}</ItemDescription>
            <ItemDescription className="line-clamp-none"><Dots oneLine parts={timer.cron === null ? ["Once" + timer_runs(timer)] : [<>cron <span className="font-mono text-xs">{timer.cron}</span></>, timer.zone + timer_runs(timer)]} /></ItemDescription>
          </ItemContent>
          <Ask hint="Cancel" title="Cancel this timer?" verb="Cancel the timer" no="Keep it" yes={() => act({ $: "Unschedule", id: timer.id })}>
            <Button variant="outline" size="icon-lg" className="text-muted-foreground in-[.offline]:opacity-45" aria-label="Cancel the timer"><XIcon weight="bold" /></Button>
          </Ask>
        </Item>
      ))}
      <SubmonRows mon={mon} ended />
    </div>
  );
}

export function Todos({ mon, beside = false }: { mon: string; beside?: boolean }): ReactNode {
  const held = useHeld(mon);
  const waiting = useWaiting(mon);
  const needs = useSearch({ strict: false, select: (s: Needs) => s.needs === 1 });
  const navigate = useNavigate();
  const asked = (needs || !beside) && waiting.some((w) => w.$ !== "todo");
  return (
    <>
      <ToggleGroup spacing={1} className="px-5.5 pt-1 pb-2" aria-label="Show" value={[needs ? "needs" : "all"]} onValueChange={([to]) => to !== undefined && void navigate({ to: ".", search: (s) => ({ ...s, needs: to === "needs" ? 1 : undefined }), replace: true })}>
        <ToggleGroupItem value="all">All</ToggleGroupItem>
        <ToggleGroupItem value="needs">Needs you<Badge variant="secondary" className="tabular-nums">{waiting.length}</Badge></ToggleGroupItem>
      </ToggleGroup>
      {asked ? <div className="grid grid-cols-1 gap-2 px-5.5 pt-1 pb-3"><Asked mon={mon} waiting={waiting} /></div> : null}
      {needs && waiting.length === 0 ? <Blank>Nothing waits on you.</Blank> : held ? null : <Loading />}
      {held ? <HeldTodos key={mon} mon={mon} needs={needs} waiting={waiting} /> : null}
    </>
  );
}

// back: the page went back to it within the list, which then stays
type Named = { id: string; arrivals: number; met: boolean; back: boolean };

// the place in the history the browser last went back or forward to: a list
// opened at it again is no new arrival
let returned: string | undefined;
window.addEventListener("popstate", (ev: PopStateEvent) => {
  returned = (ev.state as { __TSR_key?: string } | null)?.__TSR_key;
}, true);

// a link to where the page is already leaves the address as it was, but loads
// it again
function useNamed(): [Named, Dispatch<SetStateAction<Named>>] {
  const router = useRouter();
  const [named, setNamed] = useState<Named>(() => {
    const { hash, state } = router.state.location;
    const id = state.__TSR_key === returned ? "" : hash;
    return { id, arrivals: id === "" ? 0 : 1, met: false, back: false };
  });
  useEffect(() => router.subscribe("onBeforeLoad", ({ pathChanged }) => pathChanged || setNamed((was) => ({ ...was, id: "" }))), [router]);
  useEffect(() => router.subscribe("onLoad", ({ toLocation: { hash, state }, pathChanged, hrefChanged }) => pathChanged || hash === "" || setNamed((was) => ({ id: hash, arrivals: was.arrivals + 1, met: false, back: hrefChanged && state.__TSR_key === returned }))), [router]);
  return [named, setNamed];
}

function HeldTodos({ mon, needs, waiting }: { mon: string; needs: boolean; waiting: Waiting[] }): ReactNode {
  const [items, send] = useTodo(useMonland((s) => s.todo), "/api/mons/:id/todo", mon);
  const [{ id, arrivals, met, back }, setNamed] = useNamed();
  // an item answered leaves at once, and the next moves under the finger
  const settled = useSettled([...waiting.map((w) => w.since), ...items.filter((i) => i.state === "waiting").map((i) => i.id)].join(" "));
  const landed = useSettled(arrivals + " " + met);
  const current = useMonland((s) => s.greeted || s.offline);
  const named = items.find((i) => String(i.id) === id);
  if (named !== undefined && paged(named) && !back) {
    return <Navigate to="/m/$mon/todo/$item" params={{ mon, item: id }} replace />;
  }
  // till the server's list has come this can be an older one, without the
  // spec the item got since
  if (met && current && id !== "") {
    setNamed({ id: "", arrivals, met, back });
  }
  // the owner is at something in the list: the page stays
  const stay = () => setNamed((was) => (was.id === "" ? was : { ...was, id: "" }));
  return <div onClickCapture={stay} onFocusCapture={stay} className={(needs && !settled) || (arrivals > 0 && !landed) ? "pointer-events-none" : undefined}><TodoList items={items} send={send} mon={mon} needs={needs} named={met ? undefined : named?.id} met={() => setNamed((was) => ({ ...was, met: true }))} /></div>;
}

export function Heading({ className, children }: { className?: string; children: ReactNode }): ReactNode {
  return <h2 className={cn("px-5.5 pt-9 pb-2 text-xl leading-(--text-base--line-height) font-bold tracking-[-0.015em]", className)}>{children}</h2>;
}

// how full the mon's context is
export function Context({ mon, label = false }: { mon: string; label?: boolean }): ReactNode {
  const talk = useMonland((s) => (s.mon === mon ? s.talk : null));
  if (!talk?.meter) {
    return null;
  }
  const full = View.conversation_percent(talk.meter);
  return (
    <>
      {label ? <Heading className="pt-2">Context</Heading> : null}
      <div className="px-5.5 pt-1 pb-2">
        <p><b className="font-display text-3xl font-extrabold tracking-tight tabular-nums">{full}%</b> <span className="text-mid">of its context</span></p>
        <Progress role="meter" aria-label="Context used" className="my-2 *:data-[slot=progress-track]:h-2" value={full} />
        <p className="text-sm text-mid">{View.conversation_tokens(talk, talk.meter)}</p>
      </div>
    </>
  );
}

// the mon as the head of its column, in words: the chat's header beside
// it already shows its face, and the face its mood
function Who({ mon }: { mon: string }): ReactNode {
  const mon_row = useMonland((s) => s.team.find((m) => m.id === mon));
  return (
    <header className="px-5.5 pt-3 pb-2">
      <h2 className="truncate text-3xl/9 font-extrabold tracking-[-0.035em]">{mon_row?.name ?? ""}</h2>
      <p className="mt-1 min-h-lh text-sm/snug text-pretty wrap-anywhere text-muted-foreground in-[.paned:has([data-about])]:invisible in-[.paned:has([data-about])]:h-lh">{mon_row?.about ?? ""}</p>
    </header>
  );
}

function Place({ hint, icon, end, children, ...to }: { hint: string; icon: ReactNode; end?: string; children: string } & LinkProps): ReactNode {
  return (
    <Hint text={hint}>
      <Item size="xs" className="min-h-11 flex-nowrap gap-4.5 py-0 ps-5.5 pe-4 font-medium [&_svg]:shrink-0 [&_svg]:text-act-ink" render={<Link {...to} />}>
        {icon}{children}
        {end === undefined ? null : <span className="ms-auto font-normal text-muted-foreground tabular-nums">{end}</span>}
      </Item>
    </Hint>
  );
}

// where to go from the mon, past what runs for it, which the column shows
function Places({ mon }: { mon: string }): ReactNode {
  const full = useContext(mon);
  return (
    <nav className="px-1.5 pt-1" aria-label="The mon">
      <Place to="/m/$mon/memory" params={{ mon }} hint="Context and pins" icon={<BrainIcon size={20} />} end={full === null ? undefined : full + "%"}>Memory</Place>
      <Place to="/m/$mon/tree" params={{ mon }} hint="All it remembers, as summaries of summaries" icon={<TreeStructureIcon size={20} />}>Tree</Place>
      <Separator className="mx-4 my-1 data-horizontal:w-auto" />
      <Place to="/m/$mon/edit" params={{ mon }} hint="Prompt, account, MCP servers, history" icon={<GearSixIcon size={20} />}>Mon settings</Place>
      <Place to="/m/$mon/look" params={{ mon }} hint="Draw its look" icon={<PaintBrushIcon size={20} />}>Its look</Place>
      <PanelPieces mon={mon} />
    </nav>
  );
}

function MenuPlace({ icon, end = null, children, ...to }: { icon: ReactNode; end?: ReactNode; children: string } & LinkProps): ReactNode {
  return (
    <DropdownMenuItem className="gap-3.5 pointer-coarse:min-h-11 [&_svg]:text-act-ink" render={<Link {...to} replace />}>
      {icon}{children}
      {end === null ? null : <DropdownMenuShortcut className="text-sm font-normal tracking-normal tabular-nums">{end}</DropdownMenuShortcut>}
    </DropdownMenuItem>
  );
}

// a phone's menu of the mon's places, dropped from its face over the chat.
// Each place takes the menu's step in the history, so back from it lands on
// the chat
export function Menu({ mon }: { mon: string }): ReactNode {
  const going = useGoing(mon);
  const full = useContext(mon);
  const left = useMonland((s) => (s.mon === mon && s.loaded ? todo_left(s.todo) : 0));
  const waiting = useWaiting(mon);
  const open = left - waiting.filter((w) => w.$ === "todo").length;
  return (
    <DropdownMenuContent align="center" sideOffset={24} className="w-70 max-w-(--available-width)">
      <MenuPlace to="/m/$mon/running" params={{ mon }} icon={<PlayIcon className="size-5" />} end={going > 0 ? going + " at work" : null}>Running</MenuPlace>
      <MenuPlace to="/m/$mon/todo" params={{ mon }} icon={<ListChecksIcon className="size-5" />} end={waiting.length + left === 0 ? null : <Dots parts={[waiting.length === 0 ? "" : waiting.length + " waiting", open <= 0 ? "" : open + " open"]} />}>Todo</MenuPlace>
      <MenuPlace to="/m/$mon/memory" params={{ mon }} icon={<BrainIcon className="size-5" />} end={full === null ? null : full + "%"}>Memory</MenuPlace>
      <MenuPlace to="/m/$mon/tree" params={{ mon }} icon={<TreeStructureIcon className="size-5" />}>Tree</MenuPlace>
      <DropdownMenuSeparator />
      <MenuPlace to="/m/$mon/edit" params={{ mon }} icon={<GearSixIcon className="size-5" />}>Mon settings</MenuPlace>
      <MenuPlace to="/m/$mon/look" params={{ mon }} icon={<PaintBrushIcon className="size-5" />}>Its look</MenuPlace>
      <MenuPieces mon={mon} />
    </DropdownMenuContent>
  );
}

// a wide screen's column beside the chat: its places, what runs for the
// mon, then its todo list, which grows down with nothing under it. What
// runs and the todo come with the chat, so only the chat says it loads
export function Panel({ mon }: { mon: string }): ReactNode {
  const held = useHeld(mon);
  return (
    <aside className="panel fixed inset-y-0 right-0 z-2 w-88 overflow-y-auto overscroll-contain border-l border-border px-1 pt-[calc(var(--head-top)-0.25rem)] pb-4 text-sm leading-(--text-base--line-height)" aria-label="The mon">
      <Who mon={mon} />
      <Places mon={mon} />
      <Context mon={mon} />
      <Heading>Running</Heading>
      {held ? <RunList mon={mon} /> : <div className="h-12" />}
      <Heading>Todo</Heading>
      {held ? <Todos mon={mon} beside /> : null}
      <PanelParts mon={mon} />
    </aside>
  );
}
