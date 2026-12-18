import { HandPalmIcon, PlayIcon, SidebarSimpleIcon, XIcon } from "@phosphor-icons/react";
import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Link, Outlet, useLocation, useMatches, useNavigate, useRouter } from "@tanstack/react-router";
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Avatar, Face, look_of } from "./Avatar.tsx";
import { Composer } from "./Composer.tsx";
import { intro_end, MOODS, mood_of, noted, show, useMontroop, welcomed } from "./Montroop.ts";
import { Back, steps_of, turn, TURNS, useBack, useEdgeBack, useStep } from "./Back.tsx";
import { Agents, Memory, Running, Todo, useLeaving, usePop } from "./Pages.tsx";
import { Menu, Panel, useGoing } from "./Panel.tsx";
import { list_set, panel_set, usePrefs } from "./Prefs.ts";
import { Timeline } from "./Timeline.tsx";
import { Viewer } from "./Viewer.tsx";
import { Waiting } from "./Waiting.tsx";

// the pages few visits open come when first opened
const Importer  = lazy(() => import("./Importer.tsx"));
const AgentPage = lazyRouteComponent(() => import("./Agent.tsx"), "AgentPage");
const Look      = lazyRouteComponent(() => import("./Look.tsx"), "Look");
const Grown     = lazyRouteComponent(() => import("./Grown.tsx"), "Grown");
const Settings  = lazyRouteComponent(() => import("./Settings.tsx"), "Settings");
const WorkPage  = lazyRouteComponent(() => import("./Work.tsx"), "WorkPage");

const NOTE = 6000;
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
      <p className="text-mid text-pretty">This Montroop server is private. Run{"\u00a0"}<code className="font-mono text-[0.84em] whitespace-nowrap">troop serve login</code> on the computer it runs on, and type the code it prints here.</p>
      <input type="hidden" name="to" value={location.pathname} />
      <input className="field font-mono text-xl tracking-[0.3em] placeholder:font-sans placeholder:text-base placeholder:tracking-normal" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus aria-label="Sign-in code" placeholder="6-digit code" />
      <button type="submit" className="pillbtn go w-full">Sign in</button>
    </form>
  );
}

function Wait(): ReactNode {
  return <div className="relative flex-1"><p className="wait below" role="status" aria-label="Loading"><i /><i /><i /></p></div>;
}

function Note(): ReactNode {
  const note = useMontroop((s) => s.note);
  const stale = useMontroop((s) => s.stale);
  useEffect(() => {
    const timer = note === "" || stale ? undefined : setTimeout(noted, NOTE);
    return () => clearTimeout(timer);
  }, [note, stale]);
  if (note === "") {
    return null;
  }
  return (
    <p role="status" className="toast">
      <span className="min-w-0 flex-1">{note}</span>
      {stale ? <button type="button" className="pillbtn go min-h-9 px-4 text-[0.875rem]" onClick={() => location.reload()}>Reload</button> : null}
      <button type="button" className="round" aria-label="Dismiss" onClick={noted}><XIcon size={16} weight="bold" /></button>
    </p>
  );
}

// the first open of this browser: what Montroop is, in two scenes, gone at a tap
function Intro(): ReactNode {
  const on = useMontroop((s) => s.intro);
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
      <div><Avatar look={look_of("", "montroop")} mood="idle" size={88} lit /><h1>Montroop</h1></div>
    </div>
  );
}

// a screen wide enough for the list beside the open chat, and one wider
// still for the agent's own column beside that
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
  const own = /^\/a\/[^/]+\/(running|todo|memory|tree|w)\b/.exec(path)?.[1];
  return own === "tree" ? "memory" : own === "w" || own === "todo" ? "running" : own ?? (/^\/a\/[^/]+$/.test(path) ? "chat" : "team");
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

// hides the agents' column and brings it back; a focus in the column as it
// goes stays on the button
function Tuck({ shown }: { shown: boolean }): ReactNode {
  const button = useRef<HTMLButtonElement>(null);
  const flip = useCallback(() => {
    const on = !usePrefs.getState().list;
    if (!on && document.getElementById("agents")?.contains(document.activeElement) === true) {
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
    <button ref={button} type="button" className="tuck round gl" aria-label="Mons" aria-controls="agents" aria-expanded={shown} aria-keyshortcuts={MAC ? "Meta+B" : "Control+B"} title={(shown ? "Hide" : "Show") + " your mons (" + (MAC ? "⌘B" : "Ctrl+B") + ")"} onClick={flip}>
      <SidebarSimpleIcon size={22} />
    </button>
  );
}

// no bar of places: the list is home, and all about one agent opens from
// its chat
function Shell(): ReactNode {
  const signed = useMontroop((s) => s.signed);
  const offline = useMontroop((s) => s.offline);
  const path = useLocation().pathname;
  const at = useMatches({ select: (all) => all.at(-1)?.routeId });
  const wide = useMedia(WIDE);
  const listed = usePrefs((s) => s.list);
  const split = wide && (path === "/" || path.startsWith("/a/") || path === "/new" || path === "/waiting" || path === "/settings");
  // with the column away the button takes the top left corner: a chat's floating
  // head has it level with its own buttons, and a page with a back button of
  // its own moves over for it
  const tucked = !split || listed ? "" : " tucked" + (at === chat.id ? " headed" : "") + (at === home.id || at === chat.id || at === waiting.id || at === settings.id ? "" : " backed");
  const [aurora, setAurora] = useState<HTMLElement | null>(null);
  useLamps(aurora);
  if (signed === null) {
    return null;
  }
  return (
    <div className={"shell" + (split ? " split" : "") + tucked + (offline ? " offline" : "")}>
      <div ref={setAurora} className="aurora"><i /><i /><i /></div>
      {signed ? <>{split ? <aside id="agents" className="side" inert={!listed}><Agents side /></aside> : null}<Outlet />{split ? <Tuck shown={listed} /> : null}</> : <div className="flex h-full"><SignIn /></div>}
      <Note />
      <Viewer />
      <Intro />
    </div>
  );
}

function Home(): ReactNode {
  const wide = useMedia(WIDE);
  const any = useMontroop((s) => s.team.some((m) => m.archived === 0));
  const listed = usePrefs((s) => s.list);
  if (!wide) {
    return <Agents />;
  }
  if (any) {
    return <Waiting />;
  }
  return (
    <section className="page">
      <div className="m-auto grid max-w-xs justify-items-center gap-3 p-6 text-center">
        <Avatar look={look_of("", "montroop")} mood="idle" size={88} lit />
        <p className="text-mid">{!listed ? "Show your mons to open a chat." : "Mons are your agents. Make your first one with the + button."}</p>
      </div>
    </section>
  );
}

function Tree({ agent }: { agent: string }): ReactNode {
  return <Grown agent={agent} view={useLocation().hash === "view"} />;
}

// the name on a glass pill over the face's chin, and after it what the face
// can't show: Montroop offline, or the agent archived (calm: not a fault).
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

// an agent's chat
function Chat({ agent }: { agent: string }): ReactNode {
  const navigate = useNavigate();
  const mate = useMontroop((s) => s.team.find((m) => m.id === agent));
  const loaded = useMontroop((s) => s.loaded && s.agent === agent);
  const mood = useMontroop((s) => (mate === undefined ? "idle" : mood_of(mate, s)));
  const offline = useMontroop((s) => s.offline);
  const welcome = useMontroop((s) => s.welcome);
  const [head, setHead] = useState<HTMLElement | null>(null);
  const [page, setPage] = useState<HTMLElement | null>(null);
  const back = useBack("/");
  const wider = useMedia(WIDER);
  const shown = usePrefs((s) => s.panel);
  const going = useGoing(agent);
  const waits = mate?.waits.length ?? 0;
  const pop = usePop(going, agent);
  const popWaits = usePop(waits, agent);
  const [menu, openMenu, closeMenu] = useStep(agent, "about");
  const [drawn, gone] = useLeaving(menu && !wider);
  const [face, setFace] = useState<HTMLButtonElement | null>(null);
  const panel = wider && shown;
  useEdgeBack(page, back);
  useEffect(() => {
    show(agent);
    return () => show(null);
  }, [agent]);
  // the server shows another agent's chat when it has none of this one
  useEffect(() => useMontroop.subscribe((s) => {
    if (s.loaded && s.agent !== agent) {
      void navigate({ to: "/a/$agent", params: { agent: s.agent }, replace: true });
    }
  }), [agent, navigate]);
  const archived = (mate?.archived ?? 0) !== 0;
  const doing = offline ? "Offline" : archived ? "Archived" : MOODS[mood];
  const note = offline || archived ? doing : "";
  return (
    <section ref={setPage} className={"page swipe" + (panel ? " paned" : "")}>
      <div className="chat relative flex min-h-0 flex-1 flex-col">
        <header className="top">
          <Back to="/" label="Back to your mons" />
          {going > 0 && !panel ? <Link to="/a/$agent/running" params={{ agent }} className="runs-n" aria-label={going + " at work"}><PlayIcon size={16} /><b key={going} className={pop}>{going}</b></Link> : null}
          <button ref={setFace} type="button" className="isl" aria-haspopup={wider ? undefined : "menu"} aria-expanded={wider ? panel : menu} aria-label={[mate?.name ?? "This mon", doing].filter((t) => t !== "").join(", ")} onClick={() => (wider ? panel_set(!shown) : openMenu())}>
            <span className={archived ? "grayscale-60" : undefined}>
              <Face picture={mate?.picture ?? ""} id={agent} mood={mood} size={FACE} />
            </span>
            <Tag name={mate?.name ?? ""} note={note} calm={!offline} />
          </button>
          {waits > 0 && !panel ? <Link to="/a/$agent/todo" params={{ agent }} className="waits-n" aria-label={waits + " waiting on you"}><HandPalmIcon size={16} /><b key={waits} className={popWaits}>{waits}</b></Link> : null}
          <span ref={setHead} className="top-end" />
          {drawn === false ? null : <Menu agent={agent} face={face} close={closeMenu} leaving={drawn === "leaving"} gone={gone} />}
        </header>
        <Fragment key={agent}>
          {loaded ? <Timeline head={head} /> : <Wait />}
          <Composer agent={agent} name={mate?.name ?? ""} />
        </Fragment>
        {welcome ? <Suspense><Importer agent={agent} shut={welcomed} /></Suspense> : null}
      </div>
      {panel ? <Panel agent={agent} /> : null}
    </section>
  );
}

const root     = createRootRoute({ component: Shell });
const home     = createRoute({ getParentRoute: () => root, path: "/", component: Home });
const chat     = createRoute({ getParentRoute: () => root, path: "/a/$agent", validateSearch: steps_of, component: () => <Chat agent={chat.useParams().agent} /> });
const fresh    = createRoute({ getParentRoute: () => root, path: "/new", component: () => <AgentPage agent={null} /> });
const edit     = createRoute({ getParentRoute: () => root, path: "/a/$agent/edit", component: () => <AgentPage agent={edit.useParams().agent} /> });
const look     = createRoute({ getParentRoute: () => root, path: "/a/$agent/look", component: () => <Look agent={look.useParams().agent} /> });
const running  = createRoute({ getParentRoute: () => root, path: "/a/$agent/running", component: () => <Running agent={running.useParams().agent} /> });
const todo     = createRoute({ getParentRoute: () => root, path: "/a/$agent/todo", component: () => <Todo agent={todo.useParams().agent} /> });
const work     = createRoute({ getParentRoute: () => root, path: "/a/$agent/w/$id", component: () => <WorkPage key={work.useParams().id} agent={work.useParams().agent} id={work.useParams().id} /> });
const memory   = createRoute({ getParentRoute: () => root, path: "/a/$agent/memory", component: () => <Memory agent={memory.useParams().agent} /> });
const tree     = createRoute({ getParentRoute: () => root, path: "/a/$agent/tree", component: () => <Tree agent={tree.useParams().agent} /> });
const settings = createRoute({ getParentRoute: () => root, path: "/settings", validateSearch: (s: Record<string, unknown>): { signin?: string } => (typeof s.signin === "string" ? { signin: s.signin } : {}), component: Settings });
const waiting  = createRoute({ getParentRoute: () => root, path: "/waiting", component: Waiting });

export const router = createRouter({ routeTree: root.addChildren([home, chat, fresh, edit, look, running, todo, work, memory, tree, settings, waiting]), defaultViewTransition: TURNS && { types: turn } });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
