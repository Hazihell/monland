import { CaretLeftIcon } from "@phosphor-icons/react";
import { useCanGoBack, useNavigate, useRouter, useSearch, type HistoryState } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { Button } from "./kit/kit.ts";
import { BESIDE } from "./media.ts";

// an iPhone's home-screen app has no back gesture of its own: a swipe from
// the left edge stands in for it
const IOS_APP = (navigator as Navigator & { standalone?: boolean }).standalone === true;
const EDGE = 28;
const SLOP = 10;
const FAR = 0.35;
const FLING = 0.6;
const OUT = 200;

// the phone's own back gesture, or the edge swipe, moved the page already
let moved = false;
window.addEventListener("popstate", (ev) => {
  moved ||= ev.hasUAVisualTransition;
});

const STILL = matchMedia("(prefers-reduced-motion: reduce)");

// a browser that can't type a view transition gets none: it would run one
// at every load, the first paint and a gesture's own among them
export const TURNS = CSS.supports("selector(:active-view-transition-type(a))");

// the view transition from one page to the next, typed by where the next
// page lies for app.css
export function turn({ fromLocation, toLocation, pathChanged }: { fromLocation?: { pathname: string }; toLocation: { pathname: string }; pathChanged: boolean }): string[] | false {
  const gesture = moved;
  moved = false;
  const list = (path: string) => /^(?:\/pc|\/m\/[^/]+\/running)(?=\/|$)/.exec(path)?.[0];
  const beside = fromLocation !== undefined && BESIDE.matches && list(fromLocation.pathname) !== undefined && list(fromLocation.pathname) === list(toLocation.pathname);
  const two = document.querySelector<HTMLElement>("[data-two]")?.dataset.two;
  const in_two = two !== undefined && (toLocation.pathname + "/").startsWith(two + "/");
  if (fromLocation === undefined || !pathChanged || gesture || beside || in_two) {
    return false;
  }
  const depth = (path: string) => path.split("/").filter((part) => part !== "").length;
  const x = Math.sign(depth(toLocation.pathname) - depth(fromLocation.pathname));
  return [x === 0 || STILL.matches ? "fade" : x > 0 ? "deeper" : "higher"];
}

// back where the owner came from, else to a fallback, without growing the
// history: the phone's own back then leaves the same way
export function useBack(to: string): () => void {
  const router = useRouter();
  const can = useCanGoBack();
  const navigate = useNavigate();
  return useCallback(() => (can ? router.history.back() : void navigate({ to, replace: true })), [can, router, navigate, to]);
}

export type Needs = { needs?: 1 };

const on = (s: Record<string, unknown>, step: string) => s[step] === 1 || s[step] === "1";

export function needs_of(s: Record<string, unknown>): Needs {
  return on(s, "needs") ? { needs: 1 } : {};
}

// what opens over a chat as a step in its history, so the phone's back
// closes it
type Steps = { about?: 1; knobs?: 1; card?: string; full?: 1 };

const CARD = /^[a-z][a-z0-9-]*\/[\w-]+$/;

export function steps_of(s: Record<string, unknown>): Needs & Steps {
  return { ...needs_of(s), ...(on(s, "about") ? { about: 1 } : {}), ...(on(s, "knobs") ? { knobs: 1 } : {}), ...(typeof s.card === "string" && CARD.test(s.card) ? { card: s.card, ...(on(s, "full") ? { full: 1 } : {}) } : {}) };
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    over?: true;
  }
}

export function is_over(location?: { state: HistoryState }): boolean {
  return location?.state.over === true;
}

export function useOverStep(open: boolean, shut: () => void): void {
  const { history } = useRouter();
  useEffect(() => {
    if (open) {
      history.push(history.location.href, { over: true });
      return history.subscribe(() => is_over(history.location) || shut());
    }
    // its step is left as it closes, and when forward or a reload comes to it
    const leave = () => is_over(history.location) && history.back();
    leave();
    return history.subscribe(leave);
  }, [history, open, shut]);
}

function useHide(mon: string): () => void {
  const navigate = useNavigate();
  const router = useRouter();
  return useCallback(() => {
    if ((router.history.location.state as { __TSR_index?: number }).__TSR_index !== 0) {
      router.history.go(is_over(router.history.location) ? -2 : -1);
    } else {
      void navigate({ to: "/m/$mon", params: { mon }, search: needs_of, replace: true });
    }
  }, [router, navigate, mon]);
}

export function useStep(mon: string, step: "about" | "knobs"): [boolean, () => void, () => void] {
  const open = useSearch({ strict: false, select: (s: Steps) => s[step] === 1 });
  const navigate = useNavigate();
  const show_it = useCallback(() => void navigate({ to: "/m/$mon", params: { mon }, search: (s) => ({ ...needs_of(s), ...(step === "about" ? { about: 1 } : { knobs: 1 }) }) }), [navigate, mon, step]);
  return [open, show_it, useHide(mon)];
}

export type CardStep = { open: string | undefined; full: boolean; show: (card: string) => void; fill: (card: string, full: boolean) => void; hide: (card: string) => void };

export function useCardStep(mon: string): CardStep {
  const open = useSearch({ strict: false, select: (s: Steps) => s.card });
  const full = useSearch({ strict: false, select: (s: Steps) => s.full === 1 });
  const navigate = useNavigate();
  const hide = useHide(mon);
  // a card on its way out takes a moment, and so does going back after it: twice
  // would leave the chat, and a card opened meanwhile opens once back
  const to_leave = useRef(open);
  const leaving = useRef(false);
  const next = useRef<string>(undefined);
  // in the place of one still open, so back leads to the chat
  const go = useCallback((card: string) => void navigate({ to: "/m/$mon", params: { mon }, search: (s) => ({ ...needs_of(s), card }), replace: open !== undefined }), [navigate, mon, open]);
  useEffect(() => {
    to_leave.current = open;
    leaving.current = false;
    if (next.current !== undefined) {
      go(next.current);
      next.current = undefined;
    }
  }, [open, go]);
  return {
    open,
    full,
    show: useCallback((card) => {
      if (leaving.current || to_leave.current === card) {
        next.current = card;
      } else {
        next.current = undefined;
        go(card);
      }
    }, [go]),
    fill: useCallback((card, full) => void navigate({ to: "/m/$mon", params: { mon }, search: (s) => ({ ...needs_of(s), card, ...(full ? { full: 1 } : {}) }), replace: true }), [navigate, mon]),
    hide: useCallback((card) => {
      if (to_leave.current === card) {
        to_leave.current = undefined;
        leaving.current = true;
        hide();
      }
    }, [hide]),
  };
}

export function Back({ to, label }: { to: string; label: string }): ReactNode {
  const back = useBack(to);
  return <Button variant="outline" size="icon-lg" className={to === "/" ? "back in-[.split]:hidden" : undefined} aria-label={label} onClick={back}><CaretLeftIcon weight="bold" className="size-5" /></Button>;
}

export function from_edge(x: number): boolean {
  return IOS_APP && x <= EDGE;
}

// the page follows a finger dragged from the left edge, and leaves past a
// third of the width or at a fling
export function useEdgeBack(el: HTMLElement | null, back: () => void): void {
  useEffect(() => {
    if (!IOS_APP || el === null) {
      return undefined;
    }
    const at = { x: -1, y: 0, t: 0, dx: 0, on: false };
    const start = (ev: TouchEvent) => {
      const t = ev.touches[0];
      at.x = ev.touches.length === 1 && t !== undefined && t.clientX <= EDGE ? t.clientX : -1;
      at.y = t?.clientY ?? 0;
      at.t = ev.timeStamp;
      at.dx = 0;
      at.on = false;
    };
    const move = (ev: TouchEvent) => {
      const t = ev.touches[0];
      if (at.x < 0 || t === undefined) {
        return;
      }
      at.dx = t.clientX - at.x;
      const dy = t.clientY - at.y;
      if (!at.on && Math.abs(dy) > SLOP && Math.abs(dy) > Math.abs(at.dx)) {
        at.x = -1;
        return;
      }
      if (!at.on && at.dx > SLOP) {
        at.on = true;
        el.classList.add("dragged");
      }
      if (at.on) {
        ev.preventDefault();
        el.style.transform = "translateX(" + Math.max(0, at.dx) + "px)";
      }
    };
    const end = (ev: TouchEvent) => {
      if (!at.on) {
        at.x = -1;
        return;
      }
      const away = at.dx > el.clientWidth * FAR || at.dx / Math.max(1, ev.timeStamp - at.t) > FLING;
      el.classList.remove("dragged");
      el.style.transform = away ? "translateX(100%)" : "";
      if (away) {
        moved = true;
        setTimeout(back, OUT);
      }
      at.x = -1;
      at.on = false;
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [el, back]);
}
