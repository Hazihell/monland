import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, type SetStateAction } from "react";
import { cn } from "cn";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import { until } from "../../lib/wait.ts";
import { TEXT_MOST, type Card, type Input as Did, type Size } from "../../protocol/addon.ts";
import { from_edge } from "./Back.tsx";
import { Input, Spinner } from "./kit/kit.ts";
import { note, useMonland, wake } from "./monland.ts";
import { shift_for } from "./room.ts";
import { counts, useSettled } from "./settled.ts";
import { uuid } from "./view.ts";

type Block = Extract<Card["blocks"][number], { $: "live" }>;
type Spot = Block["spots"][number];
type Frame = { n: string; url: string; shape: number };
type Finger = { x: number; y: number; on: string; at: { x: number; y: number }; does: "tap" | "drag" | "scroll" | "none"; last: number; up: number; was: Moved["by"] | undefined };
type Moved = { up: number; by: "finger" | "tap" | "drag" | "swipe" };
type Part = NonNullable<NonNullable<Block["screen"]>["part"]>;

const SLOP = 8;
const WHEEL_LINE = 16;
const TALL = 0.6;
const NOTE_ROOM = 64;
const MOST = 500;
const AGAIN_MS = 1000;
// a little over what the server holds a request for
const PICTURE_MS = 15e3;
const DOWN_MS = 30e3;
const UNASKED_MS = 200;
const ANSWER_MS = 5000;
const RETRY_MS = 300;
const GIVE_UP_MS = 30e3;
const LATE_MS = 2000;
const PAUSE_MS = 1000;
const STALL_MS = 200;
const PICTURES = 5;
const FLYING = 6;
const ON_FEW_CONNECTIONS = 2;
const PACE_MS = 50;
const SIZED_MS = 300;
const CLOSED_MS = 1000;
const FITS_MS = 2000;

const WHOLE = { x: 0, y: 0, w: 1, h: 1 };

const KEYS = new Set(["Enter", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

const MODES: Record<Spot["kind"], "text" | "email" | "tel" | "decimal"> = { text: "text", password: "text", email: "email", tel: "tel", number: "decimal" };

// a phone's keyboard says nothing of a backspace in an empty field, so there
// is always this to take away
const MARK = "\u200b";

function useSeen(el: HTMLElement | null): boolean {
  const [inside, setInside] = useState(false);
  const [awake, setAwake] = useState(document.visibilityState === "visible");
  useEffect(() => {
    const woke = () => setAwake(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", woke);
    return () => document.removeEventListener("visibilitychange", woke);
  }, []);
  useEffect(() => {
    if (el === null) {
      return undefined;
    }
    const watch = new IntersectionObserver((all) => setInside(all.at(-1)?.isIntersecting === true));
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return inside && awake;
}

// over HTTP/1 a browser has six connections to a server, for all its windows
function at_once(most: number): number {
  const many = performance.getEntriesByType("resource").some((x) => /^h[23]/.test((x as PerformanceResourceTiming).nextHopProtocol));
  return many ? most : ON_FEW_CONNECTIONS;
}

// there: from the request to the answer's first byte, without the time the server had no newer picture; down: from there to its last
type Got = { frame: Frame | null; there: number; down: number };

// spare: not the only one, so not held for long
async function frame_next(at: string, has: string, screen: string, spare: boolean, over: AbortSignal): Promise<Got | null> {
  const stuck = new AbortController();
  let timer = setTimeout(() => stuck.abort(), PICTURE_MS);
  try {
    const began = performance.now();
    const res = await fetch(at + "/picture?has=" + has + "&screen=" + screen + (spare ? "&spare" : ""), { signal: AbortSignal.any([over, stuck.signal]), cache: "no-store" });
    clearTimeout(timer);
    timer = setTimeout(() => stuck.abort(), DOWN_MS);
    const n = res.headers.get("x-frame");
    const answered = performance.now();
    const there = Math.max(1, answered - began - Number(res.headers.get("x-waited")));
    if (res.status === 204) {
      return { frame: null, there, down: 0 };
    }
    if (!res.ok || n === null) {
      return null;
    }
    const url = URL.createObjectURL(await res.blob());
    const down = performance.now() - answered;
    const img = new Image();
    img.src = url;
    // drawn only once it can be at once, else the picture flickers
    await img.decode().catch((err: unknown) => {
      URL.revokeObjectURL(url);
      throw err;
    });
    return { frame: { n, url, shape: img.naturalWidth / img.naturalHeight }, there, down };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function newer(n: string, than: string): boolean {
  const [[card, , k], [old_card, , old_k]] = [n, than].map((x) => x.split(".").map(Number));
  return than === "" || card > old_card || (card === old_card && k > old_k);
}

function opening_of({ n }: Frame): number {
  return Number(n.split(".")[0]);
}

function useFrame(at: string, opening: number, on: boolean): { frame: Frame | null; lost: boolean } {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [lost, setLost] = useState(false);
  const last = useRef<Frame | null>(null);
  useEffect(() => {
    if (!on) {
      return undefined;
    }
    const over = new AbortController();
    const show = (next: Frame) => {
      if (over.signal.aborted || !newer(next.n, last.current?.n ?? "")) {
        URL.revokeObjectURL(next.url);
        return;
      }
      const known = [opening, last.current === null ? opening : opening_of(last.current)];
      last.current !== null && URL.revokeObjectURL(last.current.url);
      last.current = next;
      setFrame(next);
      // only once: each wake begins anew a link that is slow to open
      known.includes(opening_of(next)) || wake();
    };
    const follow = async () => {
      const [round, screen, top] = [new AbortController(), uuid(), at_once(PICTURES)];
      const signal = AbortSignal.any([over.signal, round.signal]);
      const few = top === ON_FEW_CONNECTIONS;
      let [asking, most, least] = [0, 1, Infinity];
      const ask = async () => {
        const alone = asking++ === 0;
        const got = await frame_next(at, last.current?.n ?? "", screen, few && !alone, signal);
        asking--;
        if (got === null) {
          round.abort();
          return;
        }
        got.frame !== null && show(got.frame);
        signal.aborted || setLost(false);
        // rises again, as the link may have changed
        least = Math.min(least * 1.1, got.there);
        // as many as are on their way while one comes down: on a narrow link more would queue up, each later than the one before
        most = got.frame !== null ? Math.min(top, 1 + Math.round(least / got.down)) : few ? 1 : most;
        fill();
      };
      const fill = () => {
        while (!signal.aborted && asking < most) {
          void ask();
        }
      };
      fill();
      await new Promise((ok) => signal.addEventListener("abort", ok));
    };
    void (async () => {
      while (!over.signal.aborted) {
        await follow();
        if (!over.signal.aborted) {
          setLost(true);
          await new Promise((ok) => setTimeout(ok, AGAIN_MS));
        }
      }
    })();
    return () => over.abort();
  }, [at, opening, on]);
  useEffect(() => () => {
    last.current !== null && URL.revokeObjectURL(last.current.url);
  }, []);
  return { frame: frame !== null && opening_of(frame) === opening ? frame : null, lost };
}

type Waits = { frame: string; did: Did; on_lost: () => void };

function moves({ did }: Waits): boolean {
  return did.$ === "scroll" || (did.$ === "drag" && did.at === "move");
}

type Sender = { send: (frame: string, did: Did[], on_lost: () => void) => void; leave: () => void };

function sender(at: string, sent: RefObject<Promise<boolean>>, late: (is: boolean) => void): Sender {
  let waits: Waits[] = [];
  let over = new AbortController();
  let [no, went] = [0, 0];
  const flying = new Set<Waits[]>();
  const screen = uuid();
  let on = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let all_sent: (ok: boolean) => void = () => {};

  const stop = () => {
    over.abort();
    clearTimeout(timer);
    [over, waits] = [new AbortController(), []];
    flying.clear();
    all_sent(false);
    sent.current = Promise.resolve(true);
  };
  const leave = () => {
    const lost = [...flying, waits].flat().some((w) => !moves(w));
    stop();
    lost && note("The last of what you did may not have reached the page.");
  };
  const fly = async (now: Waits[]) => {
    const mine = over;
    const card = now[0].frame.split(".")[0];
    const after = flying.size > 0 && card === on ? { after: no } : {};
    on = card;
    const body = { frame: now[0].frame, inputs: now.map((w) => w.did), once: { screen, no: ++no, ...after } };
    flying.add(now);
    went = Date.now();
    const slow = setTimeout(() => late(true), LATE_MS);
    const out = await until(async () => {
      const got = await post(at + "/input", body, AbortSignal.any([mine.signal, AbortSignal.timeout(ANSWER_MS)]));
      return !mine.signal.aborted && unanswered(got) ? null : got;
    }, RETRY_MS, GIVE_UP_MS) ?? { error: "Can't reach the server." };
    clearTimeout(slow);
    if (mine !== over) {
      return;
    }
    flying.delete(now);
    late(false);
    if (out.error !== undefined) {
      // what was done after it must not arrive without it
      stop();
      note(text_of(out.error));
      now[0].on_lost();
      return;
    }
    flush();
  };
  const flush = () => {
    clearTimeout(timer);
    while (waits.length > 0 && flying.size < at_once(FLYING)) {
      const rest = went + PACE_MS - Date.now();
      if (flying.size > 0 && rest > 0 && waits.every(moves)) {
        timer = setTimeout(flush, rest);
        return;
      }
      const end = waits.findIndex((w) => w.frame !== waits[0].frame);
      void fly(waits.splice(0, Math.min(end < 0 ? waits.length : end, MOST)));
    }
    flying.size === 0 && all_sent(true);
  };
  const send: Sender["send"] = (frame, did, on_lost) => {
    if (flying.size === 0) {
      sent.current = new Promise((ok) => (all_sent = ok));
    }
    waits.push(...did.map((x) => ({ frame, did: x, on_lost })));
    flush();
  };
  return { send, leave };
}

// a phone's keyboard rewrites a word as it goes, so what was typed is read
// off the field: what it no longer starts with is taken back, the rest added
function typed(was: string, value: string): { text: string; back: number; more: string } {
  const text = value.replaceAll(MARK, "");
  const [old, now] = [Array.from(was), Array.from(text)];
  const at = old.findIndex((c, k) => c !== now[k]);
  const same = at < 0 ? old.length : at;
  return { text, back: was === "" && text === "" ? 1 : old.length - same, more: now.slice(same).join("") };
}

function parts(text: string): string[] {
  const chars = Array.from(text);
  const most = TEXT_MOST / 2;
  return Array.from({ length: Math.ceil(chars.length / most) }, (_, k) => chars.slice(k * most, (k + 1) * most).join(""));
}

type To = { spot?: string; run: string };

const to_no_field = (): To => ({ run: uuid(), spot: uuid() });

function Typing({ block, spot, did, to, unasked, className, ...rest }: { block: Block; spot?: Spot; did: (did: Did[]) => void; to: (el: Element) => To; unasked?: () => boolean } & Omit<React.ComponentProps<typeof Input>, "value" | "onChange">): ReactNode {
  const [text, setText] = useState("");
  const kind = spot?.kind ?? "text";
  const change = (el: HTMLInputElement) => {
    const got = typed(text, el.value);
    if (unasked?.() === true && (document.activeElement !== el || got.more.length > 1)) {
      return;
    }
    const back = block.takes.includes("key") ? Array.from({ length: got.back }, (): Did => ({ $: "key", key: "Backspace" })) : [];
    const all = [...back, ...parts(got.more).map((text): Did => ({ $: "text", text }))];
    const into = to(el);
    did(all.map((x) => ({ ...x, ...into })));
    setText(got.text);
  };
  const key = (ev: KeyboardEvent) => {
    ev.stopPropagation();
    if (KEYS.has(ev.key) && ev.key !== "Backspace" && !ev.nativeEvent.isComposing) {
      ev.preventDefault();
      block.takes.includes("key") && did([{ $: "key", key: ev.key, ...to(ev.currentTarget) }]);
      ev.key === "Enter" && setText("");
    }
  };
  return (
    <Input
      {...rest}
      type={kind === "password" ? "password" : "text"}
      inputMode={MODES[kind]}
      autoComplete={spot?.fill ?? "off"}
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="go"
      className={className}
      value={MARK + text}
      onChange={(ev) => change(ev.target)}
      onKeyDown={key}
      onBlur={() => setText("")}
      onPointerUp={() => setText("")}
    />
  );
}

function spot_of(el: Element | null): string | null {
  return el?.getAttribute("data-spot") ?? null;
}

const closing = new Map<string, ReturnType<typeof setTimeout>>();
const telling = new Map<string, Size>();

function unanswered({ status }: Record<string, unknown>): boolean {
  return status === 0 || Number(status) >= 502;
}

async function tell_newest(at: string, size: Size): Promise<void> {
  const busy = telling.has(at);
  telling.set(at, size);
  if (busy) {
    return;
  }
  await until(async () => {
    const now = telling.get(at) ?? null;
    const got = await post(at + "/size", { size: now }, AbortSignal.timeout(ANSWER_MS));
    return !unanswered(got) && telling.get(at) === now;
  }, RETRY_MS, GIVE_UP_MS);
  telling.delete(at);
}

function size_of(el: HTMLElement): NonNullable<Size> {
  return { width: el.clientWidth, height: el.clientHeight };
}

function useSize(el: HTMLElement | null): Size {
  const [size, setSize] = useState<Size>(null);
  useEffect(() => {
    if (el === null) {
      return undefined;
    }
    const watch = new ResizeObserver(() => setSize(size_of(el)));
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return size;
}

// shows: told what of the page the sheet shows, before it is on the screen
export type Fill = { whole: HTMLElement | null; keyboard: boolean; sheet: boolean; shows: (part: string) => void };

function useFill(at: string, fill: Fill | undefined): Size {
  const el = fill?.whole ?? null;
  const whole = useSize(el);
  const [asked, setAsked] = useState<Size>(null);
  const first = useRef(true);
  const offline = useMonland((s) => s.offline);
  const fills = fill !== undefined;
  useEffect(() => {
    if (fill?.keyboard !== false || el === null || whole === null || whole.width * whole.height === 0 || offline) {
      return undefined;
    }
    const timer = setTimeout(() => {
      first.current = false;
      // a slow phone's keyboard may be gone before whole knows
      const size = size_of(el);
      setAsked(size);
      void tell_newest(at, size);
    }, first.current ? 0 : SIZED_MS);
    return () => clearTimeout(timer);
  }, [at, el, whole, fill?.keyboard, offline]);
  useEffect(() => {
    if (!fills) {
      return undefined;
    }
    clearTimeout(closing.get(at));
    const leaves = () => navigator.sendBeacon(at + "/size", JSON.stringify({ size: null }));
    addEventListener("pagehide", leaves);
    return () => {
      removeEventListener("pagehide", leaves);
      closing.set(at, setTimeout(() => {
        closing.delete(at);
        void tell_newest(at, null);
      }, CLOSED_MS));
    };
  }, [at, fills]);
  return asked;
}

function useShownPart(now: Part | undefined, moved: Moved | null, let_go: () => void): Part | undefined {
  const [shown, setShown] = useState(now);
  const other = now?.n !== shown?.n;
  const resized = now?.w !== shown?.w || now?.h !== shown?.h;
  const goes = { finger: false, swipe: other, drag: other || resized, tap: other || resized || now?.x !== shown?.x || now?.y !== shown?.y };
  if (goes[moved?.by ?? "tap"]) {
    setShown(now);
    let_go();
  }
  return shown;
}

// null: no room for it over a picture this short, so it goes under it
function beside(spot: Spot | undefined, height: number, seen_from: number, seen_to: number): CSSProperties | null {
  const [top, bottom] = spot === undefined ? [seen_from, seen_from] : [spot.y * height, (spot.y + spot.h) * height];
  if (seen_to - Math.max(seen_from, bottom) >= NOTE_ROOM) {
    return { top: "calc(max(" + (bottom / height) * 100 + "%, " + seen_from + "px) + 0.5rem)" };
  }
  if (Math.min(seen_to, top) - seen_from >= NOTE_ROOM) {
    return { bottom: "calc(max(" + (1 - top / height) * 100 + "%, " + (height - seen_to) + "px) + 0.5rem)" };
  }
  return spot === undefined || Math.min(seen_to, bottom) - Math.max(seen_from, top) >= 3 * NOTE_ROOM ? { top: "calc(" + seen_from + "px + 0.5rem)" } : null;
}

// typed_in: the live picture the user is in; in_field: false once they tapped
// it before it had come. cut_off: it is gone, and they went nowhere since
export type TypedIn = {
  typed_in     : { opening: number; in_field: boolean } | null;
  cut_off      : boolean;
  set_typed_in : (to: SetStateAction<TypedIn["typed_in"]>) => void;
};

// made anew each time its card is opened again: what is typed then goes to no
// field until the user goes to one
export function Live({ at, opening, title, block, sent, pressing, fill, under, typed_in, cut_off, set_typed_in }: { at: string; opening: number; title: string; block: Block; sent: RefObject<Promise<boolean>>; pressing: RefObject<boolean>; fill?: Fill; under?: ReactNode } & TypedIn): ReactNode {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const { frame: newest, lost } = useFrame(at, opening, useSeen(box));
  const [late, setLate] = useState(false);
  const [{ send, leave }] = useState(() => sender(at, sent, setLate));
  const fills = fill !== undefined;
  useEffect(() => () => {
    // a button pressed before the screen closed still waits for what was typed before it
    fills && !pressing.current && leave();
  }, [fills, pressing, leave]);
  const [room, setRoom] = useState<HTMLDivElement | null>(null);
  const space = useSize(room);
  const asked = useFill(at, fill);
  const [safe_to_tap, setSafeToTap] = useState(!fills);
  if (!safe_to_tap && newest !== null && asked !== null && block.width === asked.width && block.height === asked.height && Math.abs(newest.shape - asked.width / asked.height) < 0.01) {
    setSafeToTap(true);
  }
  useEffect(() => {
    const timer = setTimeout(() => setSafeToTap(true), FITS_MS);
    return () => clearTimeout(timer);
  }, []);
  const frame = safe_to_tap ? newest : null;
  const settled = useSettled(frame !== null) || !fills;
  const [moved, setMoved] = useState<Moved | null>(null);
  const part = useShownPart(block.screen?.part, moved, () => setMoved(null));
  const [in_sheet, setInSheet] = useState(fill?.sheet);
  if (in_sheet !== fill?.sheet) {
    setInSheet(fill?.sheet);
    setMoved(null);
  }
  const still = useSettled(part) || fill?.sheet !== true;
  const shows = fill?.shows;
  const shown = fill?.sheet !== true || part === undefined ? "" : [part.n, part.w, part.h].join();
  useLayoutEffect(() => shows?.(shown), [shows, shown]);
  const [tall] = useState(() => innerHeight * TALL);
  const finger = useRef<Finger | null>(null);
  const refused = useRef(false);
  // a password manager may fill in the sign-in to Monland itself at this focus
  const first_focus = useRef(Infinity);
  const n = frame?.n;
  const takes = (what: Did["$"]) => block.takes.includes(what);
  const quiet_since = useRef(0);
  const tabs_in_a_row = useRef(0);
  const run = useRef<To | null>(null);
  const did = (all: Did[], on = n) => {
    finger.current === null && all.some((x) => x.$ === "text") && setMoved(null);
    quiet_since.current = Date.now();
    tabs_in_a_row.current = all.some((x) => x.$ === "key" && x.key.endsWith("Tab")) ? tabs_in_a_row.current + 1 : 0;
    on !== undefined && all.length > 0 && send(on, all, () => (run.current = to_no_field()));
  };
  const place = (ev: { clientX: number; clientY: number }) => {
    const { left, top, width, height } = box?.getBoundingClientRect() ?? { left: 0, top: 0, width: 1, height: 1 };
    const inside = (x: number) => Math.min(1, Math.max(0, x));
    return { x: inside((ev.clientX - left) / width), y: inside((ev.clientY - top) / height) };
  };

  const goes_to = (spot: string | null) => {
    run.current = { run: uuid(), ...(spot === null ? {} : { spot }) };
    setPageAt(spot);
  };
  const focused = block.spots.find((s) => s.focused)?.key ?? null;
  const [page_at, setPageAt] = useState(focused);
  // a phone loses the keys pressed while its keyboard goes from one input to another
  const [keyboard_at, setKeyboardAt] = useState<Spot | null>(null);
  const tapped = useRef<string | null>(null);
  const follows = useRef(false);
  useEffect(() => {
    block.run === run.current?.run && setPageAt(focused);
  }, [focused, block.run]);
  const spots = keyboard_at === null || block.spots.some((s) => s.key === keyboard_at.key) ? block.spots : [keyboard_at, ...block.spots];
  const next = block.spots.find((s) => s.key === page_at);
  const ringed = keyboard_at === null ? undefined : next;
  const [came_after] = useState(cut_off);
  const nowhere = takes("text") && (typed_in?.opening === opening ? !typed_in.in_field || frame === null : came_after && cut_off);
  const no_picture = lost ? "The picture doesn't come. Trying again…" : undefined;
  const says = (frame === null ? no_picture : undefined) ?? (nowhere ? "What you type now goes nowhere. Choose a field to go on." : late ? "Waiting… What you typed is kept." : no_picture ?? block.note);
  const { x: from_left, y: from_top, w: part_wide, h: part_high } = fill?.sheet === true && part !== undefined ? part : WHOLE;
  const wide = (space?.width ?? 0) / part_wide;
  const drawn = (wide * block.height) / block.width;
  const seen = space?.height ?? 0;
  const hidden = Math.max(0, drawn - seen);
  const must_show = ringed !== undefined ? { top: ringed.y * drawn - NOTE_ROOM, bottom: (ringed.y + ringed.h) * drawn + NOTE_ROOM }
    : part !== undefined && fill?.sheet !== true ? { top: part.y * drawn, bottom: (part.y + part.h) * drawn } : null;
  const up_by = fills ? Math.min(hidden, moved?.up ?? shift_for(must_show, drawn, seen, from_top * drawn)) : 0;
  const left_by = shift_for(ringed === undefined ? null : { top: ringed.x * wide, bottom: (ringed.x + ringed.w) * wide }, wide, space?.width ?? 0, from_left * wide);
  const height = fills ? drawn : box?.clientHeight ?? block.height;
  const place_of_note = beside(ringed, height, up_by, fills ? up_by + Math.min(seen, drawn) : height);
  const told = says === undefined ? null : <p role="status" className={cn("pointer-events-none mx-auto w-fit rounded-md bg-background/90 px-2 py-1 text-center text-sm shadow-sm", place_of_note !== null ? "absolute" : fills && "my-1 shrink-0")} style={place_of_note === null ? undefined : { ...place_of_note, left: "calc(" + left_by + "px + 0.5rem)", right: "calc(" + (fills ? wide - left_by - (space?.width ?? 0) : 0) + "px + 0.5rem)" }}>{says}</p>;

  const went = (ev: FocusEvent) => {
    first_focus.current = Math.min(first_focus.current, Date.now());
    const spot = spots.find((s) => s.key === spot_of(ev.target)) ?? null;
    // the window has the focus again, not the user another field
    if (spot !== null && spot.key === keyboard_at?.key) {
      return;
    }
    if (!follows.current && (spot === null || spot.key !== tapped.current)) {
      goes_to(spot?.key ?? null);
      spot !== null && finger.current === null && setMoved(null);
    }
    tapped.current = null;
    setKeyboardAt(spot);
  };
  const left = (ev: FocusEvent) => ev.target !== document.activeElement && setKeyboardAt(null);
  const to = (el: Element): To => {
    const spot = spot_of(el);
    if (el !== document.activeElement && spot !== null) {
      return { run: uuid(), spot };
    }
    return run.current ??= { run: uuid() };
  };
  const settle = () => {
    if (next === undefined || run.current === null || block.run !== run.current.run || box?.contains(document.activeElement) !== true) {
      return;
    }
    run.current = { ...run.current, spot: next.key };
    if (keyboard_at?.kind !== next.kind || keyboard_at.fill !== next.fill) {
      put_keyboard(next);
    }
  };
  const put_keyboard = ({ key }: Spot) => {
    follows.current = true;
    box?.querySelector<HTMLElement>("[data-spot='" + key + "']")?.focus({ preventScroll: true });
    follows.current = false;
  };
  const due = useRef(Infinity);
  useEffect(() => {
    if (next === undefined || next.key === run.current?.spot) {
      due.current = Infinity;
      return undefined;
    }
    const wait = () => {
      const now = Date.now();
      const keys_may_be_queued = now > due.current + STALL_MS;
      quiet_since.current = keys_may_be_queued ? now : quiet_since.current;
      const more = quiet_since.current + PAUSE_MS - now;
      due.current = more > 0 ? now + more : Infinity;
      more > 0 ? timer = setTimeout(wait, more) : settle();
    };
    let timer = setTimeout(wait);
    return () => clearTimeout(timer);
  });

  const down = (ev: PointerEvent) => {
    refused.current = !counts(ev);
    if (refused.current) {
      box?.contains(document.activeElement) === true && (document.activeElement as HTMLElement).blur();
      takes("text") && set_typed_in({ opening, in_field: false });
      return;
    }
    if (n !== undefined && ev.isPrimary && ev.button === 0) {
      finger.current = { x: ev.clientX, y: ev.clientY, on: n, at: place(ev), does: "tap", last: ev.clientY, up: up_by, was: moved?.by };
      // a tap's focus comes last, and goes to what is under the finger then
      setMoved({ up: up_by, by: "finger" });
    }
  };
  const move = (ev: PointerEvent) => {
    const f = finger.current;
    if (f === null || !ev.isPrimary) {
      return;
    }
    const [dx, dy] = [ev.clientX - f.x, ev.clientY - f.y];
    if (f.does === "tap" && Math.hypot(dx, dy) > SLOP) {
      const touch = ev.pointerType === "touch";
      const goes_back = fills && from_edge(f.x);
      const by_text = touch && spot_of(ev.target as Element) !== null;
      const scrolls = touch && takes("scroll") && (Math.abs(dy) > Math.abs(dx) || !takes("drag") || (by_text && !goes_back));
      f.does = scrolls ? "scroll" : takes("drag") && !by_text && !goes_back ? "drag" : "none";
      f.does !== "none" && box?.setPointerCapture(ev.pointerId);
      f.does === "drag" && did([{ $: "drag", at: "down", ...f.at, ...(touch && takes("scroll") ? { touch } : {}) }], f.on);
    }
    const now = place(ev);
    if (f.does === "drag") {
      did([{ $: "drag", at: "move", ...now }]);
    } else if (f.does === "scroll") {
      const by = f.last - ev.clientY;
      const to = Math.min(hidden, Math.max(0, f.up + by));
      const rest = { dx: f.at.x - now.x, dy: (by - to + f.up) / (box?.clientHeight ?? 1) };
      to !== f.up && setMoved({ up: to, by: "finger" });
      f.up = to;
      (rest.dx !== 0 || rest.dy !== 0) && did([{ $: "scroll", ...now, ...rest }]);
    }
    if (f.does !== "tap") {
      f.at = now;
      f.last = ev.clientY;
    }
  };
  const up = (ev: PointerEvent) => {
    const f = finger.current;
    if (f === null || !ev.isPrimary) {
      return;
    }
    finger.current = null;
    setMoved({ up: f.up, by: f.does === "scroll" ? "swipe" : f.does === "drag" && f.was !== "swipe" ? "drag" : f.was ?? "tap" });
    if (f.does === "drag") {
      did([{ $: "drag", at: "up", ...f.at }]);
    } else if (f.does === "tap" && ev.type === "pointerup" && takes("tap")) {
      const spot = spot_of(ev.target as Element);
      goes_to(spot);
      did([{ $: "tap", ...f.at, ...run.current }], f.on);
      // a finger's tap comes before the focus it gives
      tapped.current = ev.target === document.activeElement ? null : spot;
    }
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) {
      return;
    }
    const got: Did | null = ev.key.length === 1 && takes("text") ? { $: "text", text: ev.key } : KEYS.has(ev.key) && takes("key") ? { $: "key", key: ev.key } : null;
    if (got !== null) {
      ev.preventDefault();
      fills && ev.stopPropagation();
      did([{ ...got, ...to(ev.currentTarget) }]);
    }
  };
  const tab = (ev: KeyboardEvent) => {
    const end = block.spots.at(ev.shiftKey ? 0 : -1);
    if (keyboard_at === null || end === undefined || !takes("key")) {
      return;
    }
    const page_may_trap_tab = tabs_in_a_row.current >= block.spots.length;
    if (page_may_trap_tab) {
      tabs_in_a_row.current = 0;
      put_keyboard(end);
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    did([{ $: "key", key: ev.shiftKey ? "Shift+Tab" : "Tab", ...to(ev.target as Element) }]);
  };
  const keeps = (ev: Event) => ev.stopPropagation();
  const wheel = (ev: WheelEvent) => {
    if (!counts(ev)) {
      return;
    }
    ev.preventDefault();
    keeps(ev);
    const by = ev.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE : 1;
    did([{ $: "scroll", ...place(ev), dx: (ev.deltaX * by) / (box?.clientWidth ?? 1), dy: (ev.deltaY * by) / (box?.clientHeight ?? 1) }]);
  };
  // React's own handlers can't keep them from the chat
  useEffect(() => {
    if (box === null || !takes("scroll")) {
      return undefined;
    }
    box.addEventListener("wheel", wheel, { passive: false });
    fills || box.addEventListener("touchmove", keeps, { passive: true });
    return () => {
      box.removeEventListener("wheel", wheel);
      box.removeEventListener("touchmove", keeps);
    };
  });

  const picture = (
    <div
      ref={setBox}
      role="group"
      aria-label={title + ", live"}
      aria-busy={frame === null}
      data-press={"picture " + opening}
      tabIndex={frame !== null && (takes("text") || takes("key")) ? 0 : undefined}
      className={cn("relative overflow-hidden bg-muted outline-none select-none", !settled && "pointer-events-none", fills ? "my-auto shrink-0" : "mx-auto w-full rounded-xl ring-1 ring-border focus-visible:ring-3 focus-visible:ring-ring/30", takes("scroll") ? "touch-none" : takes("drag") ? "touch-pan-y" : "touch-manipulation")}
      style={{ aspectRatio: block.width + " / " + block.height, ...(fills ? { width: 100 / part_wide + "%", translate: -left_by + "px " + -up_by + "px" } : { maxWidth: Math.min(block.width, (tall * block.width) / block.height) }) }}
      onPointerDown={down}
      onMouseDown={(ev) => refused.current && ev.preventDefault()}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
      onFocus={went}
      onBlur={left}
      onKeyDownCapture={(ev) => ev.key === "Tab" && tab(ev)}
    >
      {frame === null ? <Spinner className="absolute inset-0 m-auto text-muted-foreground" /> : <img src={frame.url} alt="" draggable={false} className="size-full" />}
      {frame === null || !takes("text") ? null : spots.map((s) => (
        <Typing
          key={s.key}
          block={block}
          spot={s}
          did={did}
          to={to}
          unasked={() => Date.now() < first_focus.current + UNASKED_MS}
          onClick={() => setMoved(null)}
          data-spot={s.key}
          aria-label={s.label}
          className={cn("absolute h-auto min-w-0 rounded-md border-0 bg-transparent p-0 text-transparent caret-transparent shadow-none selection:bg-transparent selection:text-transparent focus-visible:ring-0 dark:bg-transparent", s === ringed && ["ring-2 focus-visible:ring-2", block.note === undefined ? "ring-act focus-visible:ring-act" : "ring-destructive focus-visible:ring-destructive"], !block.spots.includes(s) && "pointer-events-none")}
          style={{ left: s.x * 100 + "%", top: s.y * 100 + "%", width: s.w * 100 + "%", height: s.h * 100 + "%" }}
        />
      ))}
      {place_of_note === null ? null : told}
    </div>
  );
  const typing = !takes("text") || block.spots.length > 0 ? null : (
    <label className={cn("grid gap-1.5 text-sm text-muted-foreground", fills && "shrink-0 px-4 py-2")}>
      Type into the picture
      <Typing block={block} did={did} to={to} disabled={frame === null} onFocus={() => goes_to(null)} aria-label={"Type into " + title} className="pointer-coarse:h-11" />
    </label>
  );
  const typed = (
    <div
      className={fills ? "contents" : "grid gap-3"}
      onPointerDown={() => frame === null && takes("text") && set_typed_in({ opening, in_field: false })}
      onFocus={() => set_typed_in({ opening, in_field: true })}
      onBlur={(ev) => frame !== null && ev.target !== document.activeElement && set_typed_in((was) => (was?.opening === opening ? null : was))}
    >
      {fills ? <div ref={setRoom} className={cn("flex min-h-0 flex-col overflow-clip", fill.sheet ? "mx-3 rounded-xl ring-1 ring-border" : "flex-1", !still && "pointer-events-none")} style={fill.sheet ? { height: part_high * drawn } : undefined}>{picture}</div> : picture}
      {place_of_note === null ? told : null}
      {typing}
    </div>
  );
  return <>{typed}{fills && frame !== null ? <div className={settled ? "contents" : "pointer-events-none contents"}>{under}</div> : null}</>;
}
