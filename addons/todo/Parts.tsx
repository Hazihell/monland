import { cn } from "cn";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Icon, ICONS } from "./icons.tsx";
import type { Drafted } from "./setup.ts";

const EDGE = 72;
const FASTEST = 14;
// how far a finger goes before it is more than a press
const MEANT = 8;

type Spot = { top: number; tall: number };

// from: the one held; to: the place it would take now; dy: how far it is from
// its own, the page's scrolling meanwhile included
type Held = { from: number; to: number; dy: number; spots: Spot[] };

type Finger = { y: number; first: number; start: number; frame: number; on: { from: number; spots: Spot[]; box: Element | null } | null };

function moved<T>(all: T[], from: number, to: number): T[] {
  const rest = all.filter((_, k) => k !== from);
  return [...rest.slice(0, to), all[from], ...rest.slice(to)];
}

// an edge of the one held past the middle of another takes its place
function drop_place(spots: Spot[], from: number, dy: number): number {
  const { top, tall } = spots[from];
  const middle = (k: number) => spots[k].top + spots[k].tall / 2;
  return spots.filter((_, k) => k !== from && (k < from ? middle(k) <= top + dy : middle(k) < top + dy + tall)).length;
}

function scroller(el: Element | null): Element | null {
  for (let up = el; up !== null; up = up.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) {
      return up;
    }
  }
  return null;
}

export function Needs({ picture }: { picture: boolean }): ReactNode {
  return <span className={cn("mt-2 flex items-center gap-1.5 text-sm", picture ? "font-medium text-act-ink" : "text-muted-foreground")}><Icon d={picture ? ICONS.PICTURED : ICONS.PICTURE} className="size-4.25" />{picture ? "Needs a picture" : "Pictures if they help"}</span>;
}

export function Parts({ parts, busy, set, open }: { parts: Drafted[]; busy: boolean; set: (parts: Drafted[]) => void; open: (part: Drafted) => void }): ReactNode {
  const list = useRef<HTMLOListElement>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const finger = useRef<Finger>({ y: 0, first: 0, start: 0, frame: 0, on: null });
  useEffect(() => () => cancelAnimationFrame(finger.current.frame), []);

  const now_held = (): Held | null => {
    const { y, start, on } = finger.current;
    const dy = y + (on?.box?.scrollTop ?? 0) - start;
    return on === null ? null : { from: on.from, spots: on.spots, dy, to: drop_place(on.spots, on.from, dy) };
  };
  const follow = () => {
    const at = finger.current;
    const box = at.on?.box;
    const { top, bottom } = box?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
    const went = at.y - at.first;
    const into = went < -MEANT && at.y < top + EDGE ? at.y - top - EDGE : went > MEANT && at.y > bottom - EDGE ? at.y - bottom + EDGE : 0;
    box?.scrollBy(0, Math.max(-1, Math.min(1, into / EDGE)) * FASTEST);
    setHeld(now_held());
    at.frame = requestAnimationFrame(follow);
  };
  const take = (ev: PointerEvent<HTMLButtonElement>, from: number) => {
    if (ev.button !== 0 || finger.current.on !== null) {
      return;
    }
    ev.currentTarget.setPointerCapture(ev.pointerId);
    const box = scroller(list.current);
    const spots = [...list.current?.children ?? []].map((el) => ({ top: (el as HTMLElement).offsetTop, tall: (el as HTMLElement).offsetHeight }));
    finger.current = { y: ev.clientY, first: ev.clientY, start: ev.clientY + (box?.scrollTop ?? 0), frame: 0, on: { from, spots, box } };
    follow();
  };
  // a quick finger is up before a frame drew where it went
  const leave = (up: PointerEvent | null) => {
    cancelAnimationFrame(finger.current.frame);
    finger.current.y = up?.clientY ?? finger.current.y;
    const last = now_held();
    finger.current.on = null;
    if (up !== null && last !== null && last.to !== last.from && last.spots.length === parts.length) {
      set(moved(parts, last.from, last.to));
    }
    setHeld(null);
  };
  const step = (ev: KeyboardEvent, from: number) => {
    const to = from + ({ ArrowUp: -1, ArrowDown: 1 }[ev.key] ?? 0);
    if (to !== from && held === null) {
      ev.preventDefault();
      to >= 0 && to < parts.length && set(moved(parts, from, to));
    }
  };
  const shift = (k: number): number => {
    if (held === null || k === held.from) {
      return held?.dy ?? 0;
    }
    const { from, to, spots } = held;
    const room = spots[from].tall + (spots.length < 2 ? 0 : spots[1].top - spots[0].top - spots[0].tall);
    return k > from && k <= to ? -room : k < from && k >= to ? room : 0;
  };
  return (
    <ol ref={list} className="relative flex flex-col gap-2.5 pt-1">
      {parts.map((part, k) => (
        <li key={part.key} style={held === null ? undefined : { transform: "translateY(" + shift(k) + "px)" }} className={cn("relative flex rounded-2xl border border-border bg-popover", held !== null && (k === held.from ? "z-10 shadow-xl ring-1 ring-ring/40" : "transition-transform duration-150"))}>
          <button type="button" className="flex w-9 shrink-0 cursor-grab touch-none justify-center rounded-2xl pt-4 text-muted-foreground outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/30 active:cursor-grabbing" aria-label={"Move " + part.name + ", " + (k + 1) + " of " + parts.length} onPointerDown={(ev) => take(ev, k)} onPointerMove={(ev) => { finger.current.y = ev.clientY; }} onPointerUp={leave} onPointerCancel={() => leave(null)} onKeyDown={(ev) => step(ev, k)}>
            <Icon d={ICONS.DOTS} className="size-5" />
          </button>
          <button type="button" className="flex min-w-0 flex-1 gap-2.5 rounded-2xl py-3.5 pe-3.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30" disabled={busy} onClick={() => open(part)}>
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="block font-semibold">{part.name}</span>
              <span className="block text-sm/5 text-muted-foreground">{part.says}</span>
              <Needs picture={part.picture} />
            </span>
            <Icon d={ICONS.CARET_BOLD} className="mt-1 size-3.5 text-muted-foreground" />
          </button>
        </li>
      ))}
    </ol>
  );
}
