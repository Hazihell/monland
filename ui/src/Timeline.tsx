import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { ArrowDownIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent, type WheelEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { CameWhileHeld, LinksHeld, useNamed } from "./AddonLink.tsx";
import { useCardStep } from "./Back.tsx";
import { Cards } from "./Cards.tsx";
import { Hint } from "./Hint.tsx";
import { Button, Empty, EmptyDescription, MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerProvider, MessageScrollerViewport } from "./kit/kit.ts";
import { asked, holds, useMonland } from "./monland.ts";
import { items_live, items_of, type Item } from "./items.ts";
import { rose_keep, Row, useWork } from "./Rows.tsx";

// more items than this coming at once stay still
const FEW = 3;
const NEAR = 48;
// this part of a screen up from the end, the owner's own message still shows
const CLOSE = 0.1;
// px a tap may roll
const SLOP = 10;
const REST_MS = 250;

const NONE: ReadonlySet<number | null> = new Set();

const said = (item: Item): boolean => item.row.$ === "Msg" && item.row.kind === "user";

// where the user's messages are among items, the first at from
function said_at(items: Item[], from: number): number[] {
  return items.flatMap((item, at) => (said(item) ? [from + at] : []));
}

type End = { end: number; line: string; line_at: number };

function after(items: Item[], key: string | undefined): Item[] {
  const at = items.findLastIndex((item) => item.key === key);
  return at < 0 ? [] : items.slice(at + 1);
}

function end_of(el: Element): number {
  return el.scrollHeight - el.clientHeight;
}

// what a pull up at el scrolls
function scrolls_up(el: Element | null): Element | null {
  return el === null || el.scrollTop > 0 ? el : scrolls_up(el.parentElement);
}

// the way up to the owner's message: a bubble tailed on the right, as theirs
// are, with an arrow up in it, so it reads as neither send nor the top
function MineIcon(): ReactNode {
  return (
    <svg className="size-5" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="22" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M72 40H184A32 32 0 0 1 216 72V216L180 184H72A32 32 0 0 1 40 152V72A32 32 0 0 1 72 40Z" />
      <path d="M128 150V78M96 110L128 78L160 110" />
    </svg>
  );
}

function Foot(): ReactNode {
  return <Cards step={useCardStep(useMonland((s) => s.mon))} />;
}

// head: the header's end, where the way up shows, out of the last row's way.
// Each tap goes one of the user's messages further up, and the way shows as
// long as one of them is above the face's room.
export function Timeline({ head }: { head: HTMLElement | null }): ReactNode {
  const rows = useMonland((s) => s.rows);
  const tail = useMonland((s) => s.tail);
  const greeted = useMonland((s) => s.greeted);
  const bare = useMonland((s) => s.cards.length === 0 && !s.team.some((m) => m.id === s.mon && asked(m)));
  const about = useMonland((s) => s.team.find((m) => m.id === s.mon)?.about ?? "");
  const mon = useMonland((s) => s.mon);
  const open = useWork((s) => s[mon]) ?? NONE;
  const list = useRef<LegendListRef>(null);
  const [away, setAway] = useState(false);
  // the end is off for a moment as a new row is measured: no way down to it is
  // shown then, which would lie over the card that stands there
  const [follows, setFollows] = useState(false);
  const [above, setAbove] = useState(false);
  const [view, setView] = useState<HTMLDivElement | null>(null);
  // the first rows start under the face and its name, the room they take
  const top = useRef<HTMLDivElement>(null);
  // the reader scrolled up from the end. The list alone follows its end again
  // once a scroll stops near it
  const [left, setLeft] = useState(false);
  // where the end was as they last scrolled, and which way they went
  const aim = useRef<End & { up: boolean }>({ end: 0, line: "", line_at: 0, up: false });
  const wheel_down = useRef<{ from: number; by: number; stops: End[] }>(undefined);
  // the ends the browser may still stop a scroll at: it scrolls what it last
  // drew, up to two frames behind the page
  const drawn = useRef<End[]>([]);
  const stood = useRef(0);
  // where the end last came to them
  const met = useRef<number>(undefined);
  const bottom = useRef<HTMLDivElement>(null);
  const foot = useMemo(() => <div ref={bottom}><Foot /><div className="h-2" /></div>, []);
  const slide = useRef<Promise<void>>(undefined);
  // the list scrolls to its end, then resizes through its style: what stands
  // under its rows is off its place for a frame
  useEffect(() => {
    if (view === null || left) {
      return undefined;
    }
    const follow = new MutationObserver(() => {
      if (bottom.current !== null && slide.current === undefined && list.current?.getState().isFollowingEnd === true) {
        view.scrollTop += bottom.current.getBoundingClientRect().bottom - view.getBoundingClientRect().bottom;
      }
    });
    follow.observe(view, { subtree: true, attributeFilter: ["style"] });
    return () => follow.disconnect();
  }, [view, left]);
  useEffect(() => {
    holds("place", away);
    return () => holds("place", false);
  }, [away]);
  // the React Compiler leaves this component as written: the chat's items
  // are made again only when its rows change, not at each piece of a reply
  const chat = useMemo(() => {
    const made = items_of(rows, open);
    return { ...made, mine: said_at(made.items, 0) };
  }, [rows, open]);
  useNamed(useMemo(() => rows.flatMap((row) => (row.$ === "Msg" ? [row.text] : [])), [rows]));
  const live = items_live(tail, open, chat);
  const items = [...chat.items, ...live];
  const mine = [...chat.mine, ...said_at(live, chat.items.length)];
  // the items that may rise in: what streams in and waits at the end, and
  // the owner's own message as it lands, unless it waited there already.
  // Those that came since the last of them changed rise; the chat's first
  // rows, what the link brings over this browser's copy as the chat opens
  // or comes back, or many coming at once, stay still
  const end = chat.run.length === 0 ? chat.items.at(-1) : undefined;
  const streams = live.filter((item) => tail.some((row) => row === item.row));
  const may = end !== undefined && said(end) ? [end, ...streams] : streams;
  const keys = may.map((item) => item.key).join("\n");
  const last = chat.items.at(-1)?.key;
  const [came, setCame] = useState({ keys, last, greeted, fresh: new Set<string>(), waited: live.some(said), back: false });
  if (came.keys !== keys || came.last !== last || came.greeted !== greeted) {
    const was = new Set(came.keys.split("\n"));
    const fresh = came.greeted && greeted ? may.filter((item) => !was.has(item.key) && !(item === end && came.waited)) : [];
    const theirs = fresh.some(said) || (came.greeted && greeted && !came.waited && after(chat.items, came.last).some(said));
    const back = left && theirs && view !== null && end_of(view) - view.scrollTop <= CLOSE * view.clientHeight;
    back && setLeft(false);
    setCame({ keys, last, greeted, fresh: new Set(fresh.length > FEW ? [] : fresh.map((item) => item.key)), waited: live.some(said), back });
  }
  const reads_up = left || away;
  const [last_met, setLastMet] = useState(last);
  if (!reads_up && last_met !== last) {
    setLastMet(last);
  }
  const since = new Set(reads_up ? after(chat.items, last_met).map((item) => item.key) : []);
  useLayoutEffect(() => {
    came.back && void list.current?.scrollToEnd({ animated: false });
  }, [came]);
  useEffect(() => rose_keep(new Set(keys.split("\n"))), [keys]);
  const room = () => top.current?.offsetHeight ?? 0;
  // the last of the user's messages that starts above the face's room: a
  // drawn row says where it is, one not drawn is above when before the drawn
  const higher = (): number => {
    const state = list.current?.getState();
    const box = view?.getBoundingClientRect();
    if (state === undefined || box === undefined) {
      return -1;
    }
    const line = box.top + room() - 2;
    return mine.findLast((at) => {
      const el = state.elementAtIndex(at) as HTMLElement | undefined | null;
      return el === undefined || el === null ? at < state.start : el.getBoundingClientRect().top < line;
    }) ?? -1;
  };
  const finger = useRef({ x: 0, from: 0, y: 0 });
  const start = (line: string): number | undefined => list.current?.getState().positionByKey(line);
  const ends = (): End => {
    const line = chat.items.at(-1)?.key ?? "";
    return { end: view === null ? 0 : end_of(view), line, line_at: start(line) ?? 0 };
  };
  const aims = () => {
    aim.current = { ...ends(), up: false };
  };
  // where that end is now: a line above that turns out taller moves it down
  const aimed = ({ end, line, line_at }: End = aim.current): number => end + (start(line) ?? line_at) - line_at;
  const draws = useEffectEvent(() => {
    drawn.current.push(ends());
    drawn.current.length > 1 && requestAnimationFrame(() => requestAnimationFrame(() => drawn.current.shift()));
  });
  const pulled = (at: EventTarget) => {
    left || aims();
    aim.current.up = true;
    if (!left && view !== null && scrolls_up(at as Element) === view) {
      flushSync(() => setLeft(true));
    }
  };
  const shrunk = useEffectEvent(() => {
    const field = document.activeElement;
    if (view !== null && field?.matches("input, textarea") === true && bottom.current?.contains(field) === true) {
      left || aims();
      flushSync(() => setLeft(true));
      // told to the list, which may be on its way to the end and would go on there
      const [at, room] = [field.getBoundingClientRect(), view.getBoundingClientRect()];
      void list.current?.scrollToOffset({ offset: view.scrollTop + at.top + at.height / 2 - room.top - room.height / 2, animated: false });
    }
  });
  useEffect(() => {
    if (view === null) {
      return undefined;
    }
    let tall = view.clientHeight;
    const watch = new ResizeObserver(() => {
      draws();
      view.clientHeight < tall && shrunk();
      tall = view.clientHeight;
    });
    [view, ...view.children].forEach((el) => watch.observe(el));
    return () => watch.disconnect();
  }, [view]);
  const rejoins = () => {
    flushSync(() => setLeft(false));
    void list.current?.scrollToEnd({ animated: false });
  };
  const goes_on = (el: HTMLElement) => {
    // the end came up to them, as when a phone's keyboard closes. It does for
    // a moment too as the list settles, but the chat gets no shorter by that
    if (el.scrollTop > end_of(el) - 1) {
      met.current === undefined && setTimeout(() => {
        const stays = el.scrollTop >= (met.current ?? Infinity) - 1;
        met.current = undefined;
        stays && end_of(el) < aimed() - 1 && rejoins();
      }, REST_MS);
      met.current = el.scrollTop;
    }
    // the list keeps in place the first line all in view: a message that waits
    // under a reply, which moves down as it grows
    const first = live.some(said) ? list.current?.anchorVisibleContent({ hold: false })?.key : undefined;
    streams.some((item) => item.key === first) && list.current?.anchorVisibleContent({ key: chat.items.at(-1)?.key });
  };
  const cut_short = (at: number): boolean => {
    const { from, by, stops } = wheel_down.current ?? { from: 0, by: 0, stops: [] };
    return at - from < by - 1 && stops.some((end) => Math.abs(at - aimed(end)) <= 1);
  };
  const scrolled = () => {
    const state = list.current?.getState();
    if (left && view !== null) {
      // back where the end was as they began to scroll down, as a reply can
      // grow faster than they scroll
      const back = !aim.current.up && (view.scrollTop >= aimed() - 1 || cut_short(view.scrollTop));
      back ? rejoins() : goes_on(view);
    }
    stood.current = view?.scrollTop ?? 0;
    setAway(state?.isAtEnd === false);
    setFollows(state?.isFollowingEnd === true);
    setAbove(higher() >= 0);
  };
  // a row far away is measured only as it comes, and each measure moves a
  // smooth scroll's target, which a phone then drops midway: only a drawn row
  // is slid to
  const up = () => {
    touched();
    const state = list.current?.getState();
    const at = higher();
    if (state !== undefined && at >= 0) {
      void list.current?.scrollToIndex({ index: at, animated: at >= state.startBuffered, viewOffset: room() });
    }
  };
  // the same on the way down: slid when the end is near, else jumped to
  const down = () => {
    flushSync(() => setLeft(false));
    const state = list.current?.getState();
    const animated = state !== undefined && state.distanceFromEnd < 2 * state.scrollLength;
    const now = list.current?.scrollToEnd({ animated });
    slide.current = animated ? now : undefined;
    void now?.then(() => {
      if (slide.current === now) {
        slide.current = undefined;
      }
    });
  };
  const count = items.length;
  // until the owner touches the chat it holds its end: the rows drawn from
  // this browser's copy, which can be old, give way to the server's, and
  // keeping the rows on screen in place would leave the chat far from its end
  const [held, setHeld] = useState(true);
  const touched = () => {
    setHeld(false);
    aims();
    wheel_down.current = undefined;
  };
  const wheels = (ev: WheelEvent) => {
    touched();
    if (ev.deltaY > 0) {
      wheel_down.current = { from: stood.current, by: ev.deltaY, stops: drawn.current.filter((end) => aimed(end) > stood.current) };
    }
    -ev.deltaY > Math.abs(ev.deltaX) && !ev.ctrlKey && pulled(ev.target);
  };
  const lands = (ev: TouchEvent) => {
    const at = ev.touches[0];
    touched();
    finger.current = { x: at.clientX, from: at.clientY, y: at.clientY };
  };
  const drags = (ev: TouchEvent) => {
    const at = ev.touches[0];
    const { x, from, y } = finger.current;
    // a pull is measured from the highest the finger got
    finger.current = at.clientY < from ? { x: at.clientX, from: at.clientY, y: at.clientY } : { x, from, y: at.clientY };
    if (at.clientY < y) {
      aim.current.up = false;
    } else if (at.clientY > y && at.clientY - from > Math.max(SLOP, Math.abs(at.clientX - x))) {
      pulled(ev.target);
    }
  };
  useEffect(() => {
    if (!held) {
      return undefined;
    }
    const end = () => void list.current?.scrollToEnd({ animated: false });
    end();
    const id = setTimeout(end, 150);
    return () => clearTimeout(id);
  }, [rows, held]);
  useEffect(() => {
    const id = setTimeout(() => setAbove(higher() >= 0), 400);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per row count, and once the list has its box: higher reads the list as it is then
  }, [count, view]);
  return (
    <LinksHeld value={reads_up}>
      <MessageScrollerProvider defaultScrollPosition="end" scrollEdgeThreshold={NEAR}>
        <MessageScroller className="talk [--clear:calc(var(--head-top)+5.625rem)] in-[:has([data-slot=toast])]:[--clear:calc(var(--head-top)+10rem)] mask-[linear-gradient(transparent_var(--clear),color-mix(in_srgb,black_12%,transparent)_calc(var(--clear)+1rem),color-mix(in_srgb,black_50%,transparent)_calc(var(--clear)+2rem),black_calc(var(--clear)+3rem))]" onTouchStart={lands} onTouchMove={drags} onWheel={wheels} onPointerDown={touched} onKeyDown={touched}>
          {/* a phone shows its scrollbar at each jump of a chat that holds its end on its own */}
          <MessageScrollerViewport ref={setView} preserveScrollOnPrepend={false} className={cn("scroll-fade-none scrollbar-auto scrollbar-gutter-auto", held && "pointer-coarse:scrollbar-none")}>
            <MessageScrollerContent className="gap-0">
              {view === null ? null : (
                <LegendList
                  ref={list}
                  scrollElement={view}
                  data={items}
                  keyExtractor={(item) => item.key}
                  renderItem={({ item }) => <CameWhileHeld value={since.has(item.key)}><Row item={item} rise={came.fresh.has(item.key)} /></CameWhileHeld>}
                  ListHeaderComponent={<div ref={top} className="h-[calc(var(--head-top)+8.625rem)]" />}
                  ListFooterComponent={foot}
                  estimatedItemSize={72}
                  recycleItems={false}
                  alignItemsAtEnd
                  initialScrollAtEnd
                  maintainScrollAtEnd={!left}
                  maintainVisibleContentPosition
                  onScroll={scrolled}
                />
              )}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          {head === null ? null : createPortal(
            <Hint text="Up to your message">
              <Button variant="outline" size="icon-lg" className={cn("transition-[translate,scale,opacity,visibility]", !above && "invisible scale-85 opacity-0")} aria-label="Up to your message" inert={!above} onClick={up}>
                <MineIcon />
              </Button>
            </Hint>,
            head,
          )}
          <MessageScrollerButton size="icon-lg" aria-label="Latest messages" {...(follows && !left && { inert: true, "data-active": "false" })} onClick={(ev) => { ev.preventDefault(); down(); }}><ArrowDownIcon /></MessageScrollerButton>
        </MessageScroller>
      </MessageScrollerProvider>
      {count === 0 && bare && about !== "" ? <Empty data-about className="pointer-events-none absolute inset-x-0 top-[calc(var(--head-top)+6.75rem)] px-(--side) py-0"><EmptyDescription className="max-w-[36ch] wrap-anywhere">{about}</EmptyDescription></Empty> : null}
    </LinksHeld>
  );
}
