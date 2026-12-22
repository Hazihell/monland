import { HandPalmIcon, PlayIcon, SidebarSimpleIcon, XIcon } from "@phosphor-icons/react";
import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Link, Outlet, useLocation, useMatches, useNavigate, useRouter } from "@tanstack/react-router";
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Avatar, Face, look_of } from "./Avatar.tsx";
import { Composer } from "./Composer.tsx";
import { Toaster, TooltipProvider } from "./kit/kit.ts";
import { intro_end, MOODS, mood_of, noted, show, useMonhive, welcomed } from "./monhive.ts";
import { Back, steps_of, turn, TURNS, useBack, useEdgeBack, useStep } from "./Back.tsx";
import { useLeaving } from "./leaving.ts";
import { Mons, Memory, Running, Todo, usePop } from "./Pages.tsx";
import { Menu, Panel, useGoing } from "./Panel.tsx";
import { list_set, panel_set, usePrefs } from "./prefs.ts";
import { Timeline } from "./Timeline.tsx";
import { Viewer } from "./Viewer.tsx";
import { Waiting } from "./Waiting.tsx";

// the pages few visits open come when first opened
const Importer  = lazy(() => import("./Importer.tsx"));
const MonPage = lazyRouteComponent(() => import("./Mon.tsx"), "MonPage");
const Look      = lazyRouteComponent(() => import("./Look.tsx"), "Look");
const Grown     = lazyRouteComponent(() => import("./Grown.tsx"), "Grown");
const Settings  = lazyRouteComponent(() => import("./Settings.tsx"), "Settings");
const SubmonPage  = lazyRouteComponent(() => import("./Submon.tsx"), "SubmonPage");

const NOTE = 6000;
// how long the mouse rests on a button before it says what it is
const HINT = 500;
// the face over a chat, in px: .isl's height
const FACE = 76;
// the intro's two scenes, then its fade
const INTRO = 3050;
const FADE = 600;

function SignIn(): ReactNode {
  return (
    <form className="m-auto flex w-full max-w-sm flex-col items-start gap-3 p-6" method="post" action="/auth">
      <div className="-ml-[11.375px]"><Face picture="logo" id="" size={104} /></div>
      <h1 className="text-4xl font-extrabold tracking-tight">Sign in</h1>
      <p className="text-mid text-pretty">This Monhive server is private. Run{"\u00a0"}<code className="font-mono text-[0.84em] whitespace-nowrap">monhive serve login</code> on the computer it runs on, and type the code it prints here.</p>
      <input type="hidden" name="to" value={location.pathname} />
      <input className="field font-mono text-xl tracking-[0.3em] placeholder:font-sans placeholder:text-[1rem] placeholder:tracking-normal" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus aria-label="Sign-in code" placeholder="6-digit code" />
      <button type="submit" className="pillbtn go w-full">Sign in</button>
    </form>
  );
}

function Wait(): ReactNode {
  return <div className="relative flex-1"><p className="wait below" role="status" aria-label="Loading"><i /><i /><i /></p></div>;
}

function Note(): ReactNode {
  const banner = useMonhive((s) => s.banner);
  useEffect(() => {
    const timer = banner?.$ === "note" ? setTimeout(noted, NOTE) : undefined;
    return () => clearTimeout(timer);
  }, [banner]);
  if (banner === null) {
    return null;
  }
  return (
    <p role="status" className="toast">
      <span className="min-w-0 flex-1">{banner.text}</span>
      {banner.$ === "stale" ? <button type="button" className="pillbtn go min-h-9 px-4 text-[0.875rem]" onClick={() => location.reload()}>Reload</button> : null}
      <button type="button" className="round" aria-label="Dismiss" onClick={noted}><XIcon size={16} weight="bold" /></button>
    </p>
  );
}

// the first open of this browser: what Monhive is, in two scenes, gone at a tap
function Intro(): ReactNode {
  const on = useMonhive((s) => s.intro);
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
      <div><Avatar look={look_of("", "monhive")} mood="idle" size={88} lit /><h1>Monhive</h1></div>
    </div>
  );
}

// a screen wide enough for the list beside the open chat, and one wider
// still for the mon's own column beside that
const WIDE = matchMedia("(min-width: 64rem)");
const WIDER = matchMedia("(min-width: 80rem)");

function useMedia(query: MediaQueryList): boolean {
  const on = useCallback((then: () => void) => {
    query.addEventListener("change", then);
    return () => query.removeEventListener("change", then);
  }, [query]);
  return useSyncExternalStore(on, () => query.matches);
}

// where the ground's lamps sit for each screen
function lamps(path: string): string {
  const own = /^\/m\/[^/]+\/(running|todo|memory|tree|s)\b/.exec(path)?.[1];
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
    <button ref={button} type="button" className="tuck round gl" aria-label="Mons" aria-controls="mons" aria-expanded={shown} aria-keyshortcuts={MAC ? "Meta+B" : "Control+B"} title={(shown ? "Hide" : "Show") + " your mons (" + (MAC ? "⌘B" : "Ctrl+B") + ")"} onClick={flip}>
      <SidebarSimpleIcon size={22} />
    </button>
  );
}

// no bar of places: the list is home, and all about one mon opens from
// its chat
function Shell(): ReactNode {
  const signed = useMonhive((s) => s.signed);
  const offline = useMonhive((s) => s.offline);
  const path = useLocation().pathname;
  const at = useMatches({ select: (all) => all.at(-1)?.routeId });
  const wide = useMedia(WIDE);
  const listed = usePrefs((s) => s.list);
  const split = wide && (path === "/" || path.startsWith("/m/") || path === "/new" || path === "/waiting" || path === "/settings");
  // with the column away the button takes the top left corner: a chat's floating
  // head has it level with its own buttons, and a page with a back button of
  // its own moves over for it
  const tucked = !split || listed ? "" : " tucked" + (at === chat.id ? " headed" : "") + (at === home.id || at === chat.id || at === waiting.id || at === settings.id ? "" : " backed");
  const [aurora, setAurora] = useState<HTMLElement | null>(null);
  useLamps(aurora);
  if (signed === "unknown") {
    return null;
  }
  return (
    <TooltipProvider delay={HINT}>
      <div className={"shell" + (split ? " split" : "") + tucked + (offline ? " offline" : "")}>
        <div ref={setAurora} className="aurora"><i /><i /><i /></div>
        {signed === "in" ? <>{split ? <aside id="mons" className="side" inert={!listed}><Mons side /></aside> : null}<Outlet />{split ? <Tuck shown={listed} /> : null}</> : <div className="flex h-full"><SignIn /></div>}
        <Note />
        <Viewer />
        <Intro />
      </div>
      <Toaster />
    </TooltipProvider>
  );
}

function Home(): ReactNode {
  const wide = useMedia(WIDE);
  const any = useMonhive((s) => s.team.some((m) => m.archived === 0));
  const listed = usePrefs((s) => s.list);
  if (!wide) {
    return <Mons />;
  }
  if (any) {
    return <Waiting />;
  }
  return (
    <section className="page">
      <div className="m-auto grid max-w-xs justify-items-center gap-3 p-6 text-center">
        <Avatar look={look_of("", "monhive")} mood="idle" size={88} lit />
        <p className="text-mid">{!listed ? "Show your mons to open a chat." : "Make your first mon with the + button."}</p>
      </div>
    </section>
  );
}

function Tree({ mon }: { mon: string }): ReactNode {
  return <Grown mon={mon} view={useLocation().hash === "view"} />;
}

// the name on a glass pill over the face's chin, and after it what the face
// can't show: Monhive offline, or the mon archived (calm: not a fault).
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
      el.classList.toggle("long", note !== "" && full > most);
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
    <span ref={pill} className="tag">
      <b ref={named}>{name}</b>
      <i ref={told} className={(note === "" ? "" : "on") + (calm ? " calm" : "")}>{said}</i>
    </span>
  );
}

// a mon's chat
function Chat({ mon }: { mon: string }): ReactNode {
  const navigate = useNavigate();
  const mon_row = useMonhive((s) => s.team.find((m) => m.id === mon));
  const loaded = useMonhive((s) => s.loaded && s.mon === mon);
  const mood = useMonhive((s) => (mon_row === undefined ? "idle" : mood_of(mon_row, s)));
  const offline = useMonhive((s) => s.offline);
  const welcome = useMonhive((s) => s.welcome);
  const [head, setHead] = useState<HTMLElement | null>(null);
  const [page, setPage] = useState<HTMLElement | null>(null);
  const back = useBack("/");
  const wider = useMedia(WIDER);
  const shown = usePrefs((s) => s.panel);
  const going = useGoing(mon);
  const waits = mon_row?.waiting.length ?? 0;
  const pop = usePop(going, mon);
  const popWaits = usePop(waits, mon);
  const [menu, openMenu, closeMenu] = useStep(mon, "about");
  const [drawn, gone] = useLeaving(menu && !wider);
  const [face, setFace] = useState<HTMLButtonElement | null>(null);
  const panel = wider && shown;
  useEdgeBack(page, back);
  useEffect(() => {
    show(mon);
    return () => show(null);
  }, [mon]);
  // the server shows another mon's chat when it has none of this one
  useEffect(() => useMonhive.subscribe((s) => {
    if (s.loaded && s.mon !== mon) {
      void navigate({ to: "/m/$mon", params: { mon: s.mon }, replace: true });
    }
  }), [mon, navigate]);
  const archived = (mon_row?.archived ?? 0) !== 0;
  const doing = offline ? "Offline" : archived ? "Archived" : MOODS[mood];
  const note = offline || archived ? doing : "";
  return (
    <section ref={setPage} className={"page swipe" + (panel ? " paned" : "")}>
      <div className="chat relative flex min-h-0 flex-1 flex-col">
        <header className="top">
          <Back to="/" label="Back to your mons" />
          {going > 0 && !panel ? <Link to="/m/$mon/running" params={{ mon }} className="runs-n" aria-label={going + " at work"}><PlayIcon size={16} /><b key={going} className={pop}>{going}</b></Link> : null}
          <button ref={setFace} type="button" className="isl" aria-haspopup={wider ? undefined : "menu"} aria-expanded={wider ? panel : menu} aria-label={[mon_row?.name ?? "This mon", doing].filter((t) => t !== "").join(", ")} onClick={() => (wider ? panel_set(!shown) : openMenu())}>
            <span className={archived ? "grayscale-60" : undefined}>
              <Face picture={mon_row?.picture ?? ""} id={mon} mood={mood} size={FACE} />
            </span>
            <Tag name={mon_row?.name ?? ""} note={note} calm={!offline} />
          </button>
          {waits > 0 && !panel ? <Link to="/m/$mon/todo" params={{ mon }} className="waits-n" aria-label={waits + " waiting on you"}><HandPalmIcon size={16} /><b key={waits} className={popWaits}>{waits}</b></Link> : null}
          <span ref={setHead} className="top-end" />
          {drawn === false ? null : <Menu mon={mon} face={face} close={closeMenu} leaving={drawn === "leaving"} gone={gone} />}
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

const root     = createRootRoute({ component: Shell });
const home     = createRoute({ getParentRoute: () => root, path: "/", component: Home });
const chat     = createRoute({ getParentRoute: () => root, path: "/m/$mon", validateSearch: steps_of, component: () => <Chat mon={chat.useParams().mon} /> });
const fresh    = createRoute({ getParentRoute: () => root, path: "/new", component: () => <MonPage mon={null} /> });
const edit     = createRoute({ getParentRoute: () => root, path: "/m/$mon/edit", component: () => <MonPage mon={edit.useParams().mon} /> });
const look     = createRoute({ getParentRoute: () => root, path: "/m/$mon/look", component: () => <Look mon={look.useParams().mon} /> });
const running  = createRoute({ getParentRoute: () => root, path: "/m/$mon/running", component: () => <Running mon={running.useParams().mon} /> });
const todo     = createRoute({ getParentRoute: () => root, path: "/m/$mon/todo", component: () => <Todo mon={todo.useParams().mon} /> });
const submon   = createRoute({ getParentRoute: () => root, path: "/m/$mon/s/$submon", component: () => <SubmonPage key={submon.useParams().submon} mon={submon.useParams().mon} id={submon.useParams().submon} /> });
const memory   = createRoute({ getParentRoute: () => root, path: "/m/$mon/memory", component: () => <Memory mon={memory.useParams().mon} /> });
const tree     = createRoute({ getParentRoute: () => root, path: "/m/$mon/tree", component: () => <Tree mon={tree.useParams().mon} /> });
const settings = createRoute({ getParentRoute: () => root, path: "/settings", component: Settings });
const waiting  = createRoute({ getParentRoute: () => root, path: "/waiting", component: Waiting });

export const router = createRouter({ routeTree: root.addChildren([home, chat, fresh, edit, look, running, todo, submon, memory, tree, settings, waiting]), defaultViewTransition: TURNS && { types: turn } });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
