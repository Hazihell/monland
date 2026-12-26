import { Downloads } from "./files.ts";
import { masked } from "./secrets.ts";
import { asks_of, CAPTCHA, evaluated, frames_of, look, secrets_in, top_of, waited_for, type Ask, type Frame, type Look, type Owner } from "./tabs.ts";
import { WORLD, type World } from "./world.ts";

type Part = { url: string; text: string; over: string; main: string; side: string; drawn: boolean };
export type Shown = Record<"text" | "over" | "main" | "side", string> & { at: number; seen: Look; top: Frame | undefined; blank: boolean; asking: string[] };

const MOVES_MS = 1500;
const ANSWERS_MS = 6000;
const COMES_MS = 15e3;
const STANDS_MS = 2000;
const CALM_MS = 60;
const LOOKS_MS = 25;
const MOST = 600;
const CLOCK = /\b\d{1,2}(:\d{2}){1,2}\b/g;

function said(world: World): Part {
  const LEAST = 20;
  const roots_in = (root: ParentNode): ParentNode[] => [...root.querySelectorAll("*")].flatMap((el) => (el.shadowRoot === null ? [] : [el.shadowRoot, ...roots_in(el.shadowRoot)]));
  const shadows = roots_in(document);
  const all = (css: string): Element[] => [document, ...shadows].flatMap((root) => [...root.querySelectorAll(css)]);
  // the innerText of what isn't drawn is its source, scripts and all
  const inside_users = (at: Element | null): boolean => at !== null && (world.is_users(at) || inside_users(at.parentElement));
  const block_of = (at: Element | null): Element | null => (at === null || getComputedStyle(at).display !== "inline" ? at : block_of(at.parentElement));
  const without_users = (el: Element): string => {
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let [text, block]: [string, Element | null] = ["", null];
    while (texts.nextNode() !== null) {
      const around = texts.currentNode.parentElement;
      if (around?.checkVisibility() === true && !inside_users(around)) {
        text += (block_of(around) === block ? "" : "\n") + (texts.currentNode as Text).data.replace(/\s+/g, " ");
        block = block_of(around);
      }
    }
    return text;
  };
  const rich = all("[contenteditable]").filter((el) => world.is_users(el));
  const text_of = (el: Element): string => (!(el instanceof HTMLElement) || !el.checkVisibility() ? "" : rich.some((x) => el.contains(x) || x.contains(el)) ? without_users(el) : el.innerText);
  const text = (css: string): string => all(css).map(text_of).join("\n");
  const small = window !== top && (innerWidth < LEAST || innerHeight < LEAST);
  return {
    url: location.href,
    text: small ? "" : [document.body ?? document.documentElement, ...shadows.flatMap((root) => [...root.children])].map(text_of).join("\n"),
    over: text("dialog,[role=dialog],[role=alertdialog],[role=alert],[role=status]"),
    main: text("main,[role=main]"),
    side: text("nav,aside,[role=navigation],[role=complementary],[role=search],:is(header,footer):not(:is(main,article,section) *)"),
    drawn: !small && (!(document.documentElement instanceof HTMLElement) || all("img,canvas,video,svg,embed,object,input,button,select,textarea").some((el) => el.checkVisibility())),
  };
}

export async function shown({ tab }: Owner): Promise<Shown | null> {
  const at = Date.now();
  const asking = tab === null ? [] : asks_of(tab).map((ask) => ask.to);
  const seen = tab === null ? null : await look(tab);
  if (tab === null || seen === null) {
    return null;
  }
  const all = await Promise.all(frames_of(tab).map(async (frame) => {
    const part = await evaluated(frame, "(" + said.toString() + ")(" + WORLD + ")").then((x) => x as Part, () => null);
    return part === null || (frame !== top_of(tab) && CAPTCHA.test(part.url)) ? [] : [part];
  }));
  const parts = all.flat();
  const of = (key: "text" | "over" | "main" | "side") => parts.map((part) => part[key]).join("\n");
  return { at, seen, asking, top: top_of(tab), text: of("text"), over: of("over"), main: of("main"), side: of("side"), blank: /^https?:/.test(seen.url) && parts.every((part) => !part.drawn && part.text.trim() === "") };
}

function still(shown: Shown | null): string | undefined {
  return shown?.text.replace(CLOCK, "");
}

function only_lost(before: Shown | null, now: Shown | null): boolean {
  const [had, has] = [before, now].map((shown) => lines_of(still(shown) ?? ""));
  return has.length < had.length && not_in(had, has).length === 0;
}

export function state(shown: Shown): string[] {
  return shown.blank ? ["The page shows nothing yet."] : [];
}

export async function after(owner: Owner, before: Shown | null, wait: number, in_frame = false): Promise<Shown | null> {
  const began = Date.now();
  const asks = () => (owner.tab === null ? [] : asks_of(owner.tab)).filter((ask) => ask.at >= (before?.at ?? began) && (in_frame || ask.session === owner.tab?.session));
  const polled_since = new Map((before?.asking ?? []).map((to) => [to, 0]));
  const awaits = (ask: Ask) => {
    const by_the_mon = before !== null && ask.at < began + MOVES_MS && ask.at < (polled_since.get(ask.to) ?? Infinity);
    const streams = Date.now() > ask.answered_at + MOVES_MS;
    return by_the_mon && !streams && Date.now() < began + ANSWERS_MS;
  };
  let [now, since, asked, awaited, open]: [Shown | null, number, number, number, Ask[]] = [null, began, 0, began, []];
  for (;;) {
    const asking = asks().length > 0;
    const next = await shown(owner);
    const open_now = asks();
    asked = asking || open_now.length > 0 ? Date.now() : asked;
    open.filter((ask) => !open_now.includes(ask) && !polled_since.has(ask.to)).forEach((ask) => polled_since.set(ask.to, Date.now()));
    open = open_now;
    awaited = open.some(awaits) ? Date.now() : awaited;
    since = still(next) === still(now) && next?.top === now?.top ? since : Date.now();
    now = next;
    const took = Date.now() - began;
    const blank_for = before === null && now !== null ? Date.now() - now.seen.came_at : took;
    const [left, moved] = [now?.top !== before?.top, still(now) !== still(before) && !only_lost(before, now)];
    const drawn = now !== null && !now.blank && (waited_for(now.seen, began) || Date.now() - since > STANDS_MS);
    const there = blank_for > (now !== null && now.seen.status >= 400 ? STANDS_MS : COMES_MS) || drawn;
    const calm_since_answer = now !== null && now.at - asked >= CALM_MS;
    if (owner.tab === null || (there && (left || took > ANSWERS_MS || Date.now() - awaited > MOVES_MS || (Date.now() - since >= CALM_MS && calm_since_answer && (moved || took >= wait || Downloads.began(owner, before?.at ?? began)))))) {
      return now;
    }
    await Bun.sleep(LOOKS_MS);
  }
}

function lines_of(text: string): string[] {
  return text.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => line !== "");
}

function not_in(had: string[], lines: string[]): string[] {
  const left = new Map<string, number>();
  had.forEach((line) => left.set(line, (left.get(line) ?? 0) + 1));
  return lines.filter((line) => {
    const n = left.get(line) ?? 0;
    left.set(line, n - 1);
    return n <= 0;
  });
}

function in_order(lines: string[], groups: string[][]): string[] {
  let left = lines;
  const first = groups.flatMap((group) => {
    const here = not_in(not_in(group, left), left);
    left = not_in(here, left);
    return here;
  });
  return [...first, ...left];
}

export function news(before: Shown | null, now: Shown): { came: string; went: number; turned: boolean } {
  const secrets = [before, now].flatMap((x) => (x === null ? [] : secrets_in(x.seen)));
  const [had, has] = [before?.text ?? "", now.text].map((text) => lines_of(masked(text, secrets)));
  const [over, main, side] = [now.over, now.main, now.side].map(lines_of);
  const clocks = new Set<string>();
  const came = in_order(not_in(had, has), [...(before?.top === now.top ? [over] : []), not_in(side, main), not_in(side, has)])
    .filter((line) => line.search(CLOCK) === -1 || (!clocks.has(line) && clocks.add(line))).join("\n");
  const [then, since] = [had, has].map((lines) => lines.filter((line) => line.search(CLOCK) === -1));
  const same_lines = not_in(then, since).length + not_in(since, then).length === 0;
  return { came: came.length > MOST ? came.slice(0, MOST) + "… (" + (came.length - MOST) + " more characters)" : came, went: not_in(has, had).length, turned: same_lines && then.join("\n") !== since.join("\n") };
}
