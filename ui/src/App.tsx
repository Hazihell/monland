import { HandPalmIcon, PlayIcon, SidebarSimpleIcon } from "@phosphor-icons/react";
import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Link, Outlet, parseSearchWith, stringifySearchWith, useLocation, useMatches, useNavigate, useRouter } from "@tanstack/react-router";
import { cn } from "cn";
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Blank } from "./Blank.tsx";
import { Avatar, Face, look_of } from "./Avatar.tsx";
import { Composer } from "./Composer.tsx";
import { Hint } from "./Hint.tsx";
import { Badge, Button, buttonVariants, DropdownMenu, DropdownMenuTrigger, Empty, EmptyDescription, EmptyMedia, Input, Spinner, Toaster, toast, TooltipProvider } from "./kit/kit.ts";
import { useMedia } from "./media.ts";
import { faded, intro_end, MOODS, mood_of, noted, show, useMonland, welcomed } from "./monland.ts";
import { Back, needs_of, steps_of, turn, TURNS, useBack, useEdgeBack, useStep } from "./Back.tsx";
import { Mons, Memory, Running, Todo, usePop } from "./Pages.tsx";
import { Menu, Panel, useGoing } from "./Panel.tsx";
import { AddonPage, AddonSettings, usePieces } from "./Pieces.tsx";
import { ThisPc } from "./Running.tsx";
import { list_set, panel_set, usePrefs } from "./prefs.ts";
import { Timeline } from "./Timeline.tsx";
import { Viewer } from "./Viewer.tsx";
import { TodoPage } from "./TodoPage.tsx";
import { Waiting } from "./Waiting.tsx";

const APP_LOOK = look_of("av:pill.dot.none.pom.19c2a0.2bb3ff", "");

// the pages few visits open come when first opened
const Importer  = lazy(() => import("./Importer.tsx"));
const MonPage = lazyRouteComponent(() => import("./Mon.tsx"), "MonPage");
const Look      = lazyRouteComponent(() => import("./Look.tsx"), "Look");
const Grown     = lazyRouteComponent(() => import("./Grown.tsx"), "Grown");
const Settings  = lazyRouteComponent(() => import("./Settings.tsx"), "Settings");
const SubmonPage  = lazyRouteComponent(() => import("./Submon.tsx"), "SubmonPage");

const NOTE = 6000;
const HINT_DELAY = 500;
// the face over a chat, in px: .isl's height
const FACE = 76;
// the intro's two scenes, then its fade
const INTRO = 3050;
const FADE = 600;

function SignIn(): ReactNode {
  return (
    <form className="m-auto flex w-full max-w-sm flex-col items-start gap-3 p-6" method="post" action="/auth">
      <div className="-ml-2.75"><Face picture="logo" id="" size={104} /></div>
      <h1 className="text-4xl font-extrabold tracking-tight">Sign in</h1>
      <p className="text-mid text-pretty">This Monland server is private. Run{"\u00a0"}<code className="font-mono text-[0.84em] whitespace-nowrap">monland serve login</code> on the computer it runs on, and type the code it prints here.</p>
      <input type="hidden" name="to" value={location.pathname} />
      <Input className="h-12 rounded-4xl px-4 font-mono text-xl tracking-[0.3em] placeholder:font-sans placeholder:text-base placeholder:tracking-normal" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus aria-label="Sign-in code" placeholder="6-digit code" />
      <Button type="submit" size="lg" className="h-12 w-full">Sign in</Button>
    </form>
  );
}

function Wait(): ReactNode {
  return <div className="relative flex-1"><Spinner className="absolute inset-x-0 top-[calc(var(--head-top)+6.75rem)] mx-auto text-muted-foreground" /></div>;
}

function Note(): ReactNode {
  const banner = useMonland((s) => s.banner);
  const [low, setLow] = useState(false);
  if (banner !== null && banner.low !== low) {
    setLow(banner.low);
  }
  useEffect(() => {
    if (banner === null) {
      toast.close("note");
      return;
    }
    const stale = banner.$ === "stale";
    toast.add({ id: "note", title: <span className="font-sans wrap-anywhere">{banner.text}</span>, timeout: stale ? 0 : NOTE, actionProps: stale ? { children: "Reload", onClick: () => location.reload() } : undefined, onClose: noted, onRemove: faded });
  }, [banner]);
  return <Toaster className={cn("inset-x-5.5 max-w-(--line) *:data-[slot=toast]:inset-x-0 *:data-[slot=toast]:mx-auto *:data-[slot=toast]:w-fit *:data-[slot=toast]:max-w-full **:data-[slot=toast-content]:py-2 **:data-[slot=toast-content]:pe-2 md:inset-x-8 md:in-[:has(.split:not(.tucked))]:left-[calc(var(--list)+2rem)] md:in-[:has(.paned)]:right-96", low ? "top-auto bottom-6 *:data-[slot=toast]:top-auto *:data-[slot=toast]:bottom-0" : "top-[calc(var(--head-top)+5.625rem)]")} />;
}

// the first open of this browser: what Monland is, in two scenes, gone at a tap
function Intro(): ReactNode {
  const on = useMonland((s) => s.intro);
  const [out, setOut] = useState(false);
  useEffect(() => {
    if (!on) {
      return undefined;
    }
    const end = () => {
      setOut(true);
      setTimeout(intro_end, FADE);
    };
    const timer = setTimeout(end, INTRO);
    window.addEventListener("keydown", end);
    window.addEventListener("pointerdown", end);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", end);
      window.removeEventListener("pointerdown", end);
    };
  }, [on]);
  if (!on) {
    return null;
  }
  return (
    <div className={"intro" + (out ? " out" : "")}>
      <div><p>Your entire life.</p><p>One single chat.</p></div>
      <div><Avatar look={APP_LOOK} mood="idle" size={88} lit /><h1>Monland</h1></div>
    </div>
  );
}

// a screen wide enough for the list beside the open chat, and one wider
// still for the mon's own column beside that
const WIDE = matchMedia("(min-width: 64rem)");
const WIDER = matchMedia("(min-width: 80rem)");

// where the ground's lamps sit for each screen
function lamps(path: string): string {
  const own = /^\/m\/[^/]+\/(running|todo|memory|tree|s)\b/.exec(path)?.[1] ?? (path.startsWith("/pc") ? "running" : undefined);
  return own === "tree" ? "memory" : own === "s" || own === "todo" ? "running" : own ?? (/^\/m\/[^/]+$/.test(path) ? "chat" : "team");
}

// the view transition's own animations, once they have started: a phone
// can hold them a while after the transition is ready
function turned(): Promise<unknown> {
  return Promise.all(document.getAnimations().filter((a) => a.effect instanceof KeyframeEffect && a.effect.pseudoElement?.startsWith("::view-transition") === true).map((a) => a.ready));
}

// the lamps set off with the page's move: the router shows the next place
// before it has the page, and takes the page in inside its view transition,
// which holds the screen meanwhile; lamps set off before its animations
// start would show far along their way, or at its end, at its first frame
function useLamps(el: HTMLElement | null): void {
  const router = useRouter();
  useLayoutEffect(() => el?.setAttribute("data-at", lamps(router.state.location.pathname)), [el, router]);
  useEffect(() => {
    if (el === null) {
      return undefined;
    }
    let last = 0;
    return router.subscribe("onLoad", ({ toLocation }) => {
      const now = ++last;
      const move = () => {
        if (now === last) {
          el.setAttribute("data-at", lamps(toLocation.pathname));
        }
      };
      const turning = document.activeViewTransition as ViewTransition | null | undefined;
      if (turning === null || turning === undefined) {
        move();
      } else {
        turning.ready.then(turned).then(move, move);
      }
    });
  }, [el, router]);
}

const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);

// hides the mons' column and brings it back; a focus in the column as it
// goes stays on the button
function Tuck({ shown }: { shown: boolean }): ReactNode {
  const button = useRef<HTMLButtonElement>(null);
  const flip = useCallback(() => {
    const on = !usePrefs.getState().list;
    if (!on && document.getElementById("mons")?.contains(document.activeElement) === true) {
      button.current?.focus({ preventScroll: true });
    }
    list_set(on);
  }, []);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key.toLowerCase() === "b" && (MAC ? ev.metaKey : ev.ctrlKey) && !ev.altKey && !ev.shiftKey) {
        ev.preventDefault();
        ev.repeat || flip();
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [flip]);
  return (
    <Hint text={(shown ? "Hide" : "Show") + " your mons (" + (MAC ? "⌘B" : "Ctrl+B") + ")"}>
      <Button ref={button} variant="outline" size="icon-lg" className="fixed top-[calc(var(--head-top)+0.375rem)] left-5.5 z-3 text-muted-foreground duration-240 ease-out aria-expanded:bg-background dark:aria-expanded:bg-input/30 in-[.tucked]:text-foreground in-[.headed]:left-[max(2rem,(100vw-var(--line))/2)] in-[.headed:has(.paned)]:left-[max(2rem,(100vw-var(--line)-22rem)/2)]" aria-label="Mons" aria-controls="mons" aria-expanded={shown} aria-keyshortcuts={MAC ? "Meta+B" : "Control+B"} onClick={flip}><SidebarSimpleIcon className="size-5" /></Button>
    </Hint>
  );
}

// no bar of places: the list is home, and all about one mon opens from
// its chat
function Shell(): ReactNode {
  const signed = useMonland((s) => s.signed);
  const offline = useMonland((s) => s.offline);
  const path = useLocation().pathname;
  const at = useMatches({ select: (all) => all.at(-1)?.routeId });
  const wide = useMedia(WIDE);
  const listed = usePrefs((s) => s.list);
  const split = wide && (path === "/" || path.startsWith("/m/") || path === "/new" || path === "/waiting" || path.startsWith("/settings") || path === "/pc" || path.startsWith("/pc/"));
  // with the column away the button takes the top left corner: a chat's floating
  // head has it level with its own buttons, and a page with a back button of
  // its own moves over for it
  const tucked = !split || listed ? "" : " tucked" + (at === chat.id ? " headed" : "") + (at === home.id || at === chat.id || at === waiting.id || at === settings.id ? "" : " backed");
  const [aurora, setAurora] = useState<HTMLElement | null>(null);
  useLamps(aurora);
  if (signed === "unknown") {
    return null;
  }
  // clipped: a page moved past the edge would make the screen scrollable, and
  // a phone then shows its scrollbars
  return (
    <TooltipProvider delay={HINT_DELAY}>
      <div className={"relative isolate h-full overflow-clip" + (split ? " split" : "") + tucked + (offline ? " offline" : "")}>
        <div ref={setAurora} className="aurora"><i /><i /><i /></div>
        {signed === "in" ? <>{split ? <aside id="mons" className={cn("fixed inset-y-0 left-0 z-2 w-(--list) border-r border-border transition-[translate,visibility] duration-240 ease-out", !listed && "invisible -translate-x-full")} inert={!listed}><Mons side /></aside> : null}<Outlet />{split ? <Tuck shown={listed} /> : null}</> : <div className="flex h-full"><SignIn /></div>}
        <Viewer />
        <Intro />
      </div>
      <Note />
    </TooltipProvider>
  );
}

function Home(): ReactNode {
  const wide = useMedia(WIDE);
  const any = useMonland((s) => s.team.some((m) => m.archived === 0));
  const listed = usePrefs((s) => s.list);
  if (!wide) {
    return <Mons />;
  }
  if (any) {
    return <Waiting />;
  }
  return (
    <section className="page">
      <Empty>
        <EmptyMedia><Avatar look={APP_LOOK} mood="idle" size={88} lit /></EmptyMedia>
        <EmptyDescription>{!listed ? "Show your mons to open a chat." : "Make your first mon with the + button."}</EmptyDescription>
      </Empty>
    </section>
  );
}

function Tree({ mon }: { mon: string }): ReactNode {
  return <Grown mon={mon} view={useLocation().hash === "view"} />;
}

// the name on a glass pill over the face's chin, and after it what the face
// can't show: Monland offline, or the mon archived (calm: not a fault).
// The pill's width follows its words; a note gone stays in it, fading, as it
// narrows back to the name, which gives way first when both don't fit
function Tag({ name, note, calm }: { name: string; note: string; calm: boolean }): ReactNode {
  const pill = useRef<HTMLSpanElement>(null);
  const named = useRef<HTMLElement>(null);
  const told = useRef<HTMLElement>(null);
  const [said, setSaid] = useState(note);
  if (note !== "" && note !== said) {
    setSaid(note);
  }
  useLayoutEffect(() => {
    const [el, b, i] = [pill.current, named.current, told.current];
    if (el === null || b === null || i === null) {
      return undefined;
    }
    // the words' own widths, rounded down, so each gets a pixel more
    const fit = () => {
      const style = getComputedStyle(el);
      const full = Math.ceil(parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth) + b.scrollWidth + 1 + (note === "" ? 0 : i.scrollWidth + 1));
      const most = parseFloat(style.maxWidth);
      el.style.width = Math.min(full, most) + "px";
      el.toggleAttribute("data-long", note !== "" && full > most);
    };
    fit();
    let on = true;
    void document.fonts.ready.then(() => on && fit());
    addEventListener("resize", fit);
    return () => {
      on = false;
      removeEventListener("resize", fit);
    };
  }, [name, note, said]);
  return (
    <Badge ref={pill} variant="outline" className="group/tag absolute top-[calc(100%-0.875rem)] left-1/2 h-8 max-w-[min(16rem,100vw-9.25rem)] -translate-x-1/2 justify-start gap-0 bg-popover px-3.5 text-sm/none shadow-sm transition-[width] duration-280 ease-out">
      <b ref={named} className="max-w-full shrink-0 truncate font-semibold group-data-long/tag:min-w-0 group-data-long/tag:shrink">{name}</b>
      <i ref={told} className={cn("min-w-0 truncate ps-1.75 not-italic transition-opacity duration-140 ease-out before:me-1.75 before:mb-0.5 before:inline-block before:size-1.25 before:rounded-full before:bg-current before:align-middle group-data-long/tag:shrink-0", note === "" ? "opacity-0" : "delay-60 duration-220", calm ? "text-muted-foreground" : "text-destructive")}>{said}</i>
    </Badge>
  );
}

const COUNT_CHIP = cn(buttonVariants({ variant: "outline", size: "sm" }), "col-start-2 row-start-1 min-w-11 bg-popover tabular-nums shadow-sm dark:bg-popover");

// a mon's chat
function Chat({ mon }: { mon: string }): ReactNode {
  const navigate = useNavigate();
  const mon_row = useMonland((s) => s.team.find((m) => m.id === mon));
  const loaded = useMonland((s) => s.loaded && s.mon === mon);
  const mood = useMonland((s) => (mon_row === undefined ? "idle" : mood_of(mon_row, s)));
  const offline = useMonland((s) => s.offline);
  const welcome = useMonland((s) => s.welcome);
  const [head, setHead] = useState<HTMLElement | null>(null);
  const [page, setPage] = useState<HTMLElement | null>(null);
  const back = useBack("/");
  const wider = useMedia(WIDER);
  // here before the menu opens
  usePieces("menu");
  const shown = usePrefs((s) => s.panel);
  const going = useGoing(mon);
  const waits = mon_row?.waiting.length ?? 0;
  const pop = usePop(going, mon);
  const popWaits = usePop(waits, mon);
  const [menu, openMenu, closeMenu] = useStep(mon, "about");
  const panel = wider && shown;
  useEdgeBack(page, back);
  useEffect(() => {
    show(mon);
    return () => show(null);
  }, [mon]);
  // the server shows another mon's chat when it has none of this one
  useEffect(() => useMonland.subscribe((s) => {
    if (s.loaded && s.mon !== mon) {
      void navigate({ to: "/m/$mon", params: { mon: s.mon }, replace: true });
    }
  }), [mon, navigate]);
  const archived = (mon_row?.archived ?? 0) !== 0;
  const doing = offline ? "Offline" : archived ? "Archived" : MOODS[mood];
  const note = offline || archived ? doing : "";
  const face: ComponentProps<typeof Button> = {
    variant: "link",
    className: "isl relative isolate col-start-2 row-start-1 grid h-19 justify-items-center rounded-2xl p-0 focus-visible:ring-inset active:scale-97",
    "aria-label": [mon_row?.name ?? "This mon", doing].filter((t) => t !== "").join(", "),
    children: (
      <>
        <span className={archived ? "grayscale-60" : undefined}><Face picture={mon_row?.picture ?? ""} id={mon} mood={mood} size={FACE} /></span>
        <Tag name={mon_row?.name ?? ""} note={note} calm={!offline} />
      </>
    ),
  };
  return (
    <section ref={setPage} className={"page swipe" + (panel ? " paned pr-88" : "")}>
      <div className="relative flex min-h-0 flex-1 flex-col md:[--side:2rem]">
        <header className="pointer-events-none absolute inset-x-[max(var(--side),(100%-var(--line))/2)] top-[calc(var(--head-top)-0.75rem)] z-3 grid grid-cols-[minmax(2.75rem,1fr)_minmax(0,auto)_minmax(2.75rem,1fr)] items-center gap-2 *:pointer-events-auto *:first:col-start-1 *:first:justify-self-start">
          <Back to="/" label="Back to your mons" />
          {going > 0 && !panel ? <Link to="/m/$mon/running" params={{ mon }} className={cn(COUNT_CHIP, "justify-self-start -translate-x-[calc(100%+0.5rem)]")} aria-label={going + " at work"}><PlayIcon /><b key={going} className={pop}>{going}</b></Link> : null}
          {wider ? <Button {...face} aria-expanded={panel} onClick={() => panel_set(!shown)} /> : (
            <DropdownMenu open={menu} onOpenChange={(on, { reason }) => (on ? openMenu() : reason !== "item-press" && closeMenu())}>
              <DropdownMenuTrigger render={<Button {...face} />} />
              <Menu mon={mon} />
            </DropdownMenu>
          )}
          {waits > 0 && !panel ? <Link to="/m/$mon/todo" params={{ mon }} search={{ needs: 1 }} className={cn(COUNT_CHIP, "justify-self-end translate-x-[calc(100%+0.5rem)] text-act-ink")} aria-label={waits + " waiting on you"}><HandPalmIcon /><b key={waits} className={popWaits}>{waits}</b></Link> : null}
          <span ref={setHead} className="col-start-3 flex items-center justify-self-end" />
        </header>
        <Fragment key={mon}>
          {loaded ? <Timeline head={head} /> : <Wait />}
          <Composer mon={mon} name={mon_row?.name ?? ""} />
        </Fragment>
        {welcome ? <Suspense><Importer mon={mon} shut={welcomed} /></Suspense> : null}
      </div>
      {panel ? <Panel mon={mon} /> : null}
    </section>
  );
}

function Lost(): ReactNode {
  return (
    <section className="page">
      <header className="head"><Back to="/" label="Back to your mons" /><h1>Not found</h1></header>
      <Blank>There is no such page here.</Blank>
    </section>
  );
}

const root     = createRootRoute({ component: Shell, notFoundComponent: Lost });
const home     = createRoute({ getParentRoute: () => root, path: "/", component: Home });
const chat     = createRoute({ getParentRoute: () => root, path: "/m/$mon", validateSearch: steps_of, component: () => <Chat mon={chat.useParams().mon} /> });
const fresh    = createRoute({ getParentRoute: () => root, path: "/new", component: () => <MonPage mon={null} /> });
const edit     = createRoute({ getParentRoute: () => root, path: "/m/$mon/edit", component: () => <MonPage mon={edit.useParams().mon} /> });
const look     = createRoute({ getParentRoute: () => root, path: "/m/$mon/look", component: () => <Look mon={look.useParams().mon} /> });
const running  = createRoute({ getParentRoute: () => root, path: "/m/$mon/running", component: () => <Running mon={running.useParams().mon} /> });
const of_mon   = createRoute({ getParentRoute: () => running, path: "$command" });
const pc       = createRoute({ getParentRoute: () => root, path: "/pc", component: ThisPc });
const of_team  = createRoute({ getParentRoute: () => pc, path: "$command" });
const todo     = createRoute({ getParentRoute: () => root, path: "/m/$mon/todo", validateSearch: needs_of, component: () => <Todo mon={todo.useParams().mon} /> });
const item     = createRoute({ getParentRoute: () => root, path: "/m/$mon/todo/$item", component: () => <TodoPage key={item.useParams().item} mon={item.useParams().mon} id={Number(item.useParams().item)} /> });
const submon   = createRoute({ getParentRoute: () => root, path: "/m/$mon/s/$submon", component: () => <SubmonPage key={submon.useParams().submon} mon={submon.useParams().mon} id={submon.useParams().submon} /> });
const memory   = createRoute({ getParentRoute: () => root, path: "/m/$mon/memory", component: () => <Memory mon={memory.useParams().mon} /> });
const tree     = createRoute({ getParentRoute: () => root, path: "/m/$mon/tree", component: () => <Tree mon={tree.useParams().mon} /> });
const claimed  = createRoute({ getParentRoute: () => root, path: "/m/$mon/$place/$", component: () => <AddonPage mon={claimed.useParams().mon} /> });
const settings = createRoute({ getParentRoute: () => root, path: "/settings", component: Settings });
const its      = createRoute({ getParentRoute: () => root, path: "/settings/addon/$addon/$", component: () => <AddonSettings addon={its.useParams().addon} /> });
const waiting  = createRoute({ getParentRoute: () => root, path: "/waiting", component: Waiting });

// what reads as another text once parsed stays as it is, such as 12e45 in an addon's link
function same(text: string): unknown {
  const value: unknown = JSON.parse(text);
  if (JSON.stringify(value) !== text) {
    throw new Error("not the same");
  }
  return value;
}

const search_read = parseSearchWith(same);
const search_text = stringifySearchWith(JSON.stringify, same);
const WRITTEN = new Map<string, string>();

// an addon is given what follows the ? as its link has it, such as ?all or
// ?at=/3, which the router would write anew as ?all= and ?at=%2F3
function parseSearch(written: string): Record<string, unknown> {
  const search = search_read(written);
  const text = search_text(search);
  text !== "" && WRITTEN.set(text, written);
  return search;
}

function stringifySearch(search: Record<string, unknown>): string {
  const text = search_text(search);
  return WRITTEN.get(text) ?? text;
}

export const router = createRouter({ parseSearch, stringifySearch, routeTree: root.addChildren([home, chat, fresh, edit, look, running.addChildren([of_mon]), pc.addChildren([of_team]), todo, item, submon, memory, tree, claimed, settings, its, waiting]), defaultViewTransition: TURNS && { types: turn } });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
