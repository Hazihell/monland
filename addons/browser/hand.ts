import type { Card, Input, Size } from "../../protocol/addon.ts";
import { aimed, drags_at, mouse, passed_field, pressed_on, ready_for, type Aim, type Gesture } from "./aim.ts";
import { known, press } from "./keys.ts";
import { Passwords } from "./passwords.ts";
import { brief, hide, hide_code, keep_typed, masked, URL_MOST } from "./secrets.ts";
import { bring, cast, fit, frames_of, has, inside, keep_signed_in, key_in, look, mon_types, placed, remember, send, top_of, unbind, type Frame, type Look, type Owner, type Placed, type Tab } from "./tabs.ts";
import { Watch } from "./watch.ts";
import { log, request, send as say } from "./wire.ts";
import type { Focus, Kind, Point, Rect, Tapped } from "./world.ts";

export type Until = "need" | "marked" | "page" | "control";

type Secret = "password" | "code" | null;

type Draft = { value: string; secret: Secret; editing: boolean };

type Run = { id: string | undefined; lost: boolean };

type Focused = Focus & { frame: Frame };

type Cut = { part: Rect | null; sure: number; missed: boolean };

type Picture = { session: string; region: Rect; sure: boolean; scroll: Point; at: number };

type Drawn = { picture: Picture; data: string; ack: () => void };

type Part = Rect & { n: number };

type Steady = { rect: Rect; of: string; at: number };

type Drag = Extract<Input, { $: "drag" }>;

type Step = { input: Input; last: Input; goes_on: boolean; began: boolean; if_grabbed: Array<{ n: number; input: Drag }> };

const LOOK_MS = 100;
const UNSEEN_MS = 1000;
const WATCHED_MS = 30e3;
const SETTLED_MS = 2000;
const LONGEST_MS = 12 * 3600e3;
const LEFT_MS = 10 * 60e3;
const PUT_MS = 250;
const CROP_MS = 300;
const TELL_AGAIN_MS = 60e3;
const FRAMES_KEPT = 1000;
const ANSWERS_MS = 1000;
const DID_KEPT = 500;
const MOVE_MS = 200;
const REST_MS = 100;
const LATE_MS = 50;
const CUTS_KEPT = 20;
const SAME_PLACE = 0.02;
const SCROLL_MS = 300;

const CODE = /^([a-z]{1,3}[- ]?)?\d([- ]?\d){4,9}$/i;

const PAD = 20;
const STIRS = PAD / 2;
const SMALLER_MS = 3000;
const LEAST = { w: 280, h: 120 };
const PHONE_VIEW = { w: 480, h: 640 };
const SCREEN_LEAST = { w: 240, h: 200 };

const PLACE_MOST = 200;

const AGAIN = "The page was opened again, so what was typed before is gone.";

const TITLES: Record<Kind, string> = { "sign-in": "Sign in to ", code: "Enter the code for ", captcha: "Prove you're a person to ", approval: "Approve the sign-in to " };

type Site = Pick<Focused, "frame" | "origin">;

// two sandboxed frames both say "null", and the page itself may go on to another site, as a sign-in does
function other_site(from: Site, to: Site): boolean {
  return to.frame.id === from.frame.id ? to.frame.parent !== null && to.origin !== from.origin : to.origin !== from.origin || to.origin === "null";
}

async function strays(from: Frame, to: Site): Promise<boolean> {
  return other_site({ frame: from, origin: await inside(from, "origin").catch(() => "") }, to);
}

function secret_of(f: Placed): Secret {
  return !f.secret ? null : f.fill === "one-time-code" ? "code" : "password";
}

// a site may ask for its code by any name
function hide_typed(value: string, secret: Secret): void {
  if (secret === "password") {
    hide(value, true);
  } else if (secret === "code" || CODE.test(value)) {
    hide_code(value);
  }
}

function area(r: Rect): number {
  return r.w * r.h;
}

function region_for({ x, y, w, h }: Rect, view: { w: number; h: number }): Rect {
  const [wide, tall] = [Math.min(view.w, Math.max(LEAST.w, w + 2 * PAD)), Math.min(view.h, Math.max(LEAST.h, h + 2 * PAD))];
  const inside_of = (at: number, size: number, most: number) => Math.round(Math.max(0, Math.min(at, most - size)));
  return { x: inside_of(x + w / 2 - wide / 2, wide, view.w), y: inside_of(h > view.h ? y : y + h / 2 - tall / 2, tall, view.h), w: Math.round(wide), h: Math.round(tall) };
}

function moved(r: Rect, by: Point): Rect {
  return { ...r, x: r.x + by.x, y: r.y + by.y };
}

// a line that comes and goes, or an icon that turns, must not move the sheet each time
function steadied(was: Steady | null, now: Steady): Steady {
  if (was === null || was.of !== now.of) {
    return now;
  }
  const [r, to] = [now.rect, was.rect];
  const less = [r.x - to.x, r.y - to.y, to.x + to.w - r.x - r.w, to.y + to.h - r.y - r.h];
  if (less.some((by) => by < -STIRS) || (less.some((by) => by > STIRS) && now.at - was.at > SMALLER_MS)) {
    return now;
  }
  return less.some((by) => by > STIRS) ? was : { ...was, at: now.at };
}

function share(at: number, size: number): number {
  return Math.round(Math.min(1, Math.max(0, at / size)) * 1000) / 1000;
}

function near(a: Point, b: Point): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < SAME_PLACE;
}

function same_swipe(last: Input, input: Input): boolean {
  return last.$ === "scroll" && input.$ === "scroll" && (near(last, input) || near(last, { x: input.x + input.dx, y: input.y + input.dy }));
}

function joined(step: Step, input: Input): boolean {
  const { input: was, last } = step;
  if (step.began || was.$ !== "scroll" || input.$ !== "scroll") {
    return false;
  }
  const turns_back = was.dx * input.dx + was.dy * input.dy < 0;
  if (!same_swipe(last, input) || turns_back) {
    return false;
  }
  [step.input, step.last] = [{ ...was, dx: was.dx + input.dx, dy: was.dy + input.dy }, input];
  return true;
}

// a page may write where the user moved it to behind the #, and some keep their steps there
const place_of = (url: string): string => url.replace(/#(?![/!]).*$/, "");

export class Hand {
  private readonly since = Date.now();
  private over = false;
  private finishing = false;
  shows_dialogs = false;
  refused: boolean;
  private told_again = false;
  private wake: () => void = () => {};

  private seen: Look | null = null;
  private calm = Date.now();
  private url = "";
  private opens = true;
  private user_moves = false;
  private panned_at = 0;
  private at_field = false;

  private session = "";
  private region: Rect | null = null;
  private scroll: Point = { x: 0, y: 0 };
  private moved_at = 0;
  private scrolls = false;
  private cuts: Cut[] = [];
  private drawn_at = 0;
  private natural: Look["view"] | null = null;
  private view: Look["view"] = PHONE_VIEW;
  private laid_out: Look["view"] | null = null;
  private screen: Look["view"] | null = null;
  private wide = false;
  private cropped = 0;
  private steps = 0;
  private kind: Kind | undefined;
  private part: Part | undefined;
  private steady: Steady | null = null;
  private put = { card: "", at: 0 };
  private question: { no: number; message: string; alert: boolean; answer: (yes: boolean) => void } | null = null;
  private questions = 0;

  private n = 0;
  private readonly shown = new Map<number, Picture>();
  private held: Drawn | null = null;
  private wanted = false;
  private watched = 0;

  private inputs: Promise<unknown> = Promise.resolve();
  private step: Step | null = null;
  private just_scrolled = false;
  private grabbed = false;
  private drag: { aim: Aim; by: Point; from: string | undefined } | null = null;
  private finger: Point | null = null;
  private scroll_in: Aim | null = null;
  private scroll_ends: Timer | undefined;
  private frames_back: (() => Promise<void>) | null = null;
  private run: Run = { id: undefined, lost: false };
  private missed = false;
  private user_at: Focused | null = null;
  private keys_to: { into: Focused; run: string | undefined } | null = null;
  // a page may move the focus on before anyone can ask where the press put it
  private pressed: { frame: Frame; kind: Promise<Tapped> } | null = null;
  private known_run: string | null | undefined;
  private known_at = 0;
  private readonly field_by_run = new Map<string, string>();
  private run_seen: string | undefined;
  private not_here = new Map<string, number>();
  private looked = 0;
  private readonly secrets = new Set<string>();
  private in_secret = 0;
  private just_did: number[] = [];
  private pressing = false;
  private presses = 0;

  // a page may send a secret with its last letter, before a look sees it whole
  private readonly drafts = new Map<string, Draft>();
  private code_typed = "";
  private typed_nowhere = "";
  private user = "";
  private password: { origin: string; value: string } | null = null;

  constructor(private readonly owner: Owner, readonly why: string, readonly until: Until, private readonly scale: () => number, public full: boolean, public save: boolean, private again = false, private readonly by_press?: string, readonly key = "page-" + crypto.randomUUID()) {
    this.refused = again;
  }

  async open(): Promise<string | null> {
    unbind(this.owner);
    this.owner.watch?.end();
    this.owner.tab !== null && void mon_types(this.owner.tab);
    const no = await this.look().catch(String);
    if (no !== null) {
      await this.end();
      return no;
    }
    this.shows_dialogs = true;
    void (async () => {
      while (!this.over) {
        const { promise, resolve } = Promise.withResolvers<undefined>();
        this.wake = () => resolve(undefined);
        const timer = setTimeout(this.wake, Date.now() - this.watched < WATCHED_MS ? LOOK_MS : UNSEEN_MS);
        await promise;
        clearTimeout(timer);
        await this.look().catch((err: unknown) => this.over || log("a look at the page failed: " + String(err)));
      }
    })();
    return null;
  }

  // a page answers nothing while a dialog of its own is open
  private asked(): boolean {
    this.calm = this.question === null ? this.calm : Date.now();
    return this.question !== null && this.owner.tab?.session === this.session;
  }

  private async look(): Promise<string | null> {
    const { tab } = this.owner;
    const { presses } = this;
    const run_seen = this.run.lost ? undefined : this.run.id;
    const began = Date.now();
    const seen = tab === null || this.over || this.asked() ? null : await look(tab);
    if (this.seen !== null && this.asked()) {
      return await this.show(this.seen);
    }
    if (tab?.loads === true) {
      this.calm = Date.now();
    }
    if (tab === null || seen === null || this.over) {
      if (Date.now() - this.calm > SETTLED_MS) {
        await this.finish("The page was closed.", true, "The page was closed.");
      }
      return "the page isn't there";
    }
    if (tab.session !== this.session) {
      await this.leave();
      [this.session, this.region, this.natural, this.laid_out, this.wide, this.cropped, this.drag, this.opens, this.user_moves] = [tab.session, null, null, null, false, 0, null, true, false];
    }
    this.learns(seen, began);
    this.saw_all_typed(presses) && this.notice(seen);
    frames_of(tab).forEach((frame) => void inside(frame, "watch", 2 * UNSEEN_MS).catch(() => {}));
    const left = { need: seen.need !== null, marked: seen.marked !== null, page: true, control: true }[this.until];
    if (left || !seen.ready || this.url !== seen.url) {
      this.calm = Date.now();
    }
    const [ask] = this.screen === null ? [] : this.asked_anew(seen);
    // an approval's words may go for a moment, as while a page says it is checking
    const kind = seen.need?.kind ?? (this.until === "need" && this.kind === "approval" && !this.elsewhere(seen) ? "approval" : undefined);
    this.steps += ask !== undefined || this.elsewhere(seen) || this.kind !== kind ? 1 : 0;
    this.kind = kind;
    if (ask !== undefined) {
      [this.url, this.seen, this.run_seen] = [seen.url, seen, run_seen];
      await this.center(tab, seen, ask);
      return await this.look();
    }
    if (this.screen === null && (this.url !== seen.url || (left && this.seen?.need?.kind !== seen.need?.kind))) {
      [this.url, this.seen, this.run_seen] = [seen.url, seen, run_seen];
      for (const frame of frames_of(tab)) {
        await inside(frame, "show").catch(() => {});
      }
      return await this.look();
    }
    [this.url, this.seen, this.run_seen] = [seen.url, seen, run_seen];
    if (Date.now() - this.calm > SETTLED_MS) {
      await this.finish("What needed the user is gone from the page.", true, "What needed you is gone from the page.");
      return null;
    }
    if (Date.now() - this.since > LONGEST_MS) {
      await this.finish("The user didn't do it in " + LONGEST_MS / 3600e3 + " hours.", false, "It waited " + LONGEST_MS / 3600e3 + " hours, so your mon has the page back.");
      return null;
    }
    if (this.until === "control" && Date.now() - Math.max(this.since, this.watched) > LEFT_MS) {
      await this.finish("The user left the page.", false, "You were away, so your mon has the page back.");
      return null;
    }
    const { laid_out, opens } = this;
    this.opens = false;
    await this.crop(tab, seen, opens && this.screen !== null && !this.user_moves);
    if (this.laid_out !== laid_out) {
      return await this.look();
    }
    return this.over ? null : await this.show(seen);
  }

  private async center(tab: Tab, { captcha_frames }: Look, ask: string): Promise<void> {
    this.at_field = true;
    const captcha = captcha_frames.find((x) => x.ask === ask);
    if (captcha !== undefined) {
      await bring(captcha.frame).catch(() => {});
      return;
    }
    for (const frame of frames_of(tab)) {
      await inside(frame, "center", ask).catch(() => {});
    }
  }

  private elsewhere({ url }: Look): boolean {
    return place_of(url) !== place_of(this.url) && Date.now() - this.panned_at > ANSWERS_MS;
  }

  private asked_anew(seen: Look): string[] {
    const { came_at, reloaded, asks } = seen;
    const other_page = !reloaded && came_at !== this.seen?.came_at;
    if (this.url === "" || other_page || this.elsewhere(seen)) {
      return asks;
    }
    const [old, anew] = [asks.filter((ask) => this.seen?.asks.includes(ask) === true), asks.filter((ask) => this.seen?.asks.includes(ask) !== true)];
    return this.at_field && old.some((ask) => !ask.startsWith("captcha")) ? [] : anew;
  }

  private saw_all_typed(presses: number): boolean {
    return !this.pressing && presses === this.presses;
  }

  private notice({ fields }: Look): void {
    for (const [key, draft] of this.drafts) {
      const field = fields.find((f) => f.key === key);
      if (field === undefined) {
        hide_typed(draft.value, draft.secret);
        this.drafts.delete(key);
      } else if (field.value !== "" && field.value !== draft.value) {
        // what a page puts there itself, such as a hash as it sends the form, isn't the user's
        draft.editing ? this.typed(field, field.value) : draft.secret !== null && hide(field.value);
      }
    }
    const boxes = fields.filter((f) => f.secret && f.one_letter).map((f) => f.value).join("");
    if (boxes === "") {
      hide_code(this.code_typed);
    }
    this.code_typed = boxes;
    this.user = fields.find((f) => f.fill === "username" && f.value !== "")?.value ?? this.user;
  }

  private typed(field: Placed, value: string): void {
    this.drafts.set(field.key, { value, secret: secret_of(field), editing: true });
    this.password = field.kind === "password" ? { origin: field.origin, value } : this.password;
  }

  private async typing_ends(): Promise<void> {
    const { tab } = this.owner;
    if (tab !== null && [...this.drafts.values()].some((draft) => draft.editing)) {
      const seen = await look(tab);
      seen !== null && this.notice(seen);
      this.drafts.forEach((draft) => (draft.editing = false));
    }
    hide(this.typed_nowhere);
    this.typed_nowhere = "";
  }

  private settle(): void {
    this.drafts.forEach(({ value, secret }) => hide_typed(value, secret));
    hide_code(this.code_typed);
    hide(this.typed_nowhere);
    this.drafts.clear();
    this.code_typed = "";
    this.typed_nowhere = "";
  }

  private async leave(): Promise<void> {
    const { session } = this;
    if (session !== "") {
      cast(session, null);
      this.held = null;
      await send(session, "Page.stopScreencast").catch(() => {});
      const tab = this.owner.tabs.find((t) => t.session === session);
      tab === undefined || await fit(tab).catch(() => {});
    }
  }

  private async crop(tab: Tab, seen: Look, centers: boolean): Promise<void> {
    const { session } = tab;
    this.natural ??= seen.view;
    const rect = (this.until === "marked" ? seen.marked : seen.need?.rect) ?? null;
    this.wide ||= this.laid_out === null && rect !== null && rect.w + 2 * PAD > PHONE_VIEW.w;
    const whole = this.full || this.screen !== null;
    const laid_out = this.screen ?? (this.full || this.wide ? PHONE_VIEW : null);
    const view = laid_out ?? this.natural;
    const as_before = Bun.deepEquals(laid_out, this.laid_out);
    const now = this.region;
    const next = whole || !as_before || (rect === null && now === null) ? { x: 0, y: 0, ...view } : rect === null ? now : region_for(rect, view);
    if (next === null) {
      return;
    }
    const outside = now === null || next.x + PAD < now.x || next.y + PAD < now.y || next.x + next.w - PAD > now.x + now.w || next.y + next.h - PAD > now.y + now.h;
    const fits = now !== null && (Bun.deepEquals(next, now) || (as_before && !whole && !outside && area(now) <= 1.5 * area(next)));
    if (now !== null && (fits || Date.now() - this.cropped < CROP_MS)) {
      await this.catch_up(session, now, seen);
      return;
    }
    this.cropped = Date.now();
    await send(session, "Page.stopScreencast");
    cast(session, null);
    [this.region, this.view, this.laid_out, this.held] = [next, view, laid_out, null];
    [this.scroll, this.cuts] = [seen.scroll, []];
    await this.draw(session, moved(next, seen.scroll));
    const [ask] = seen.asks;
    if (centers && !as_before && ask !== undefined) {
      await this.center(tab, seen, ask);
      this.scroll = (await look(tab))?.scroll ?? seen.scroll;
      await this.draw(session, moved(next, this.scroll));
    }
    await Bun.sleep(LATE_MS);
    await this.record(session, next);
  }

  private async record(session: string, region: Rect): Promise<void> {
    if (this.over) {
      return;
    }
    this.drawn_at = Date.now();
    cast(session, ({ data, sessionId, metadata }) => {
      const scroll = { x: Math.round(metadata.scrollOffsetX), y: Math.round(metadata.scrollOffsetY) };
      if (!Bun.deepEquals(scroll, this.scroll)) {
        this.follow(session, region, scroll).catch(() => {});
      }
      const at = (metadata.timestamp ?? Date.now() / 1000) * 1000;
      // a page that stands still brings no other picture after one too early to be sure of, so that one doesn't count, once a cut
      // where the recording began before the cut was sure, catch_up starts another anyway
      const cut = this.cut();
      const misses = !cut.missed && this.drawn_at >= cut.sure && at < cut.sure;
      cut.missed ||= misses;
      this.drawn_at = misses ? at : Math.max(this.drawn_at, at);
      const ack = () => void send(session, "Page.screencastFrameAck", { sessionId }).catch(() => {});
      // Chrome's first pictures of a cut may show another place
      if (this.sees_all(region) && cut.part !== null && at < cut.sure) {
        ack();
        return;
      }
      this.held?.ack();
      this.held = { picture: { session, region, sure: this.shows(moved(region, scroll), at), scroll, at }, data, ack };
      this.wanted && this.give();
    });
    await send(session, "Page.startScreencast", { format: "jpeg", quality: 80 });
  }

  private sees_all(region: Rect): boolean {
    return region.w === this.view.w && region.h === this.view.h;
  }

  private cut(): Cut {
    return this.cuts[this.cuts.length - 1];
  }

  // Chrome draws a new cut some time between being asked for it and a little after it says so
  private shows(part: Rect, at: number): boolean {
    const last_sure = this.cuts.findLastIndex((cut) => cut.sure <= at);
    const [first, ...others] = this.cuts.slice(last_sure);
    return last_sure >= 0 && (first.part === null || Bun.deepEquals(first.part, part)) && others.every((cut) => Bun.deepEquals(cut.part, first.part));
  }

  private async follow(session: string, region: Rect, scroll: Point): Promise<void> {
    [this.scroll, this.moved_at] = [scroll, Date.now()];
    await (this.sees_all(region) ? this.uncut(session) : this.draw(session, moved(region, scroll)));
  }

  private async uncut(session: string): Promise<void> {
    this.moved_at = Date.now();
    this.cut().part !== null && await this.draw(session, null);
  }

  private async page_draws(): Promise<void> {
    const { tab } = this.owner;
    const top = tab === null ? undefined : top_of(tab);
    for (let k = 0; k < 2 && top !== undefined; k++) {
      await inside(top, "draws").catch(() => {});
    }
  }

  // Chrome takes the part to draw from the page's top, not from what is in view, and only a part is drawn sharp
  private async draw(session: string, part: Rect | null): Promise<void> {
    if (this.over) {
      return;
    }
    const cut: Cut = { part, sure: Infinity, missed: false };
    this.cuts = [...this.cuts, cut].slice(-CUTS_KEPT);
    await send(session, "Emulation.setDeviceMetricsOverride", { width: this.view.w, height: this.view.h, deviceScaleFactor: 0, mobile: false, ...(part === null ? {} : { viewport: { x: part.x, y: part.y, width: part.w, height: part.h, scale: this.scale() } }) });
    await this.page_draws();
    cut.sure = Date.now() + LATE_MS;
    setTimeout(() => this.cut() === cut && this.wake(), LATE_MS);
  }

  // Chrome sends no picture by itself where it sees nothing new to draw
  private async catch_up(session: string, region: Rect, { scroll, moved_at }: Look): Promise<void> {
    const goes_on = this.scrolls || Date.now() - this.moved_at < REST_MS;
    const still_since = moved_at + LATE_MS;
    const stands = still_since <= Date.now();
    if (goes_on && !stands) {
      return;
    }
    const { part: drawn, sure } = this.cut();
    const part = goes_on ? drawn : moved(region, scroll);
    if (!Bun.deepEquals(part, drawn)) {
      this.scroll = scroll;
      await this.draw(session, part);
    } else if (sure <= Date.now() && this.drawn_at < (goes_on || !stands ? sure : Math.max(sure, still_since))) {
      await send(session, "Page.stopScreencast");
      await this.record(session, region);
    }
  }

  next(): void {
    const unseen = Date.now() - this.watched > WATCHED_MS;
    this.watched = Date.now();
    unseen && this.wake();
    this.wanted = true;
    this.give();
  }

  private give(): void {
    if (this.held === null) {
      return;
    }
    const { picture, data, ack } = this.held;
    this.shown.set(++this.n, picture);
    this.shown.delete(this.n - FRAMES_KEPT);
    say({ $: "frame", card: this.key, n: this.n, type: "image/jpeg", data });
    [this.held, this.wanted] = [null, false];
    ack();
  }

  private part_of(region: Rect, seen: Look): Part | undefined {
    if (this.until === "control" || !this.sees_all(region)) {
      return undefined;
    }
    const rect = this.until === "marked" ? seen.marked : seen.all_needed;
    if (rect === null) {
      return seen.ready && (seen.need !== null || this.kind === undefined) ? undefined : this.part;
    }
    this.steady = steadied(this.steady, { rect: moved(rect, seen.scroll), of: [this.steps, this.view.w, this.view.h].join(), at: Date.now() });
    const { x, y, w, h } = region_for(moved(this.steady.rect, { x: -seen.scroll.x, y: -seen.scroll.y }), this.view);
    return { n: this.steps, x: share(x, region.w), y: share(y, region.h), w: share(w, region.w), h: share(h, region.h) };
  }

  private async show(seen: Look): Promise<string | null> {
    const region = this.region;
    if (region === null) {
      return null;
    }
    this.part = this.part_of(region, seen);
    const kind = this.until === "need" ? seen.need?.kind : undefined;
    const site = URL.parse(seen.url)?.host ?? "";
    const place = masked(site) || "a page with no address";
    const spots = seen.fields.filter(({ rect: r }) => has(region, { x: r.x + r.w / 2, y: r.y + r.h / 2 })).slice(0, 50).map((f) => {
      const [x, y] = [share(f.rect.x - region.x, region.w), share(f.rect.y - region.y, region.h)];
      return { key: f.key, kind: f.kind, label: f.label, x, y, w: share(f.rect.w, region.w), h: share(f.rect.h, region.h), focused: f.focused, ...(f.fill === null ? {} : { fill: f.fill }) };
    });
    const takes_text = kind !== "captcha" || spots.length > 0 || this.full;
    const can_save = seen.fields.some((f) => f.kind === "password" && Passwords.safe(f.origin));
    const notes = [
      // a phone's whole screen has none of the card's text
      ...(this.again && !this.told_again && this.screen !== null ? [AGAIN] : []),
      ...(this.run.lost && takes_text ? ["What you type now goes nowhere. Choose a field to go on."] : []),
    ];
    const card: Card = {
      key: this.key, title: masked((this.until === "control" ? "You have " : kind === undefined ? "Needs you on " : TITLES[kind]) + site).slice(0, 200), waits: this.until !== "control", folded: false,
      blocks: [
        { $: "text", text: masked(this.why) + (this.again ? "\n\n" + AGAIN : "") },
        ...(this.question === null ? [] : [
          { $: "text" as const, text: "The page " + (this.question.alert ? "says: " : "asks: ") + this.question.message },
          { $: "buttons" as const, buttons: this.question.alert ? [{ action: "yes-" + this.question.no, label: "OK", look: "plain" as const }] : [{ action: "yes-" + this.question.no, label: "Yes", look: "plain" as const }, { action: "no-" + this.question.no, label: "No", look: "plain" as const }] },
        ]),
        { $: "live", width: region.w, height: region.h, takes: ["tap", "drag", "scroll", ...(takes_text ? ["text" as const, "key" as const] : [])], spots, ...(this.run_seen === undefined ? {} : { run: this.run_seen }), ...(notes.length === 0 ? {} : { note: notes.join(" ") }), screen: { place: place.length > PLACE_MOST ? "…" + place.slice(1 - PLACE_MOST) : place, done: "back", ...(this.by_press === undefined ? {} : { press: this.by_press }), ...(this.part === undefined ? {} : { part: this.part }) } },
        { $: "buttons", buttons: [
          ...(can_save || (this.save && this.screen === null) ? [{ action: "save", label: this.save ? "Password will be saved" : "Save password", look: "plain" as const }] : []),
          ...(this.whole() || this.screen !== null ? [] : [{ action: "full", label: this.full ? "Show only this part" : "Open full page", look: "plain" as const }]),
          { action: "back", label: "Hand back", look: "plain" },
        ] },
      ],
    };
    const text = JSON.stringify(card);
    if (text === this.put.card || Date.now() - this.put.at < PUT_MS) {
      return null;
    }
    this.put = { card: text, at: Date.now() };
    const { ok, why } = await request({ $: "card", mon: this.owner.mon, card });
    return ok ? null : why ?? "";
  }

  starts_over(): void {
    this.settle();
    this.told_again = false;
    this.field_by_run.clear();
    [this.run, this.user_at, this.run_seen, this.again, this.session, this.held, this.put.at] = [{ ...this.run, lost: true }, null, undefined, true, "", null, 0];
    this.seen === null || void this.show(this.seen);
  }

  is(card: string): boolean {
    return this.key === card;
  }

  ask(message: string, alert: boolean, answer: (yes: boolean) => void): void {
    this.question = { no: ++this.questions, message: message.slice(0, 500), alert, answer };
    this.put.at = 0;
    this.seen === null || void this.show(this.seen);
  }

  async act(action: string): Promise<void> {
    this.shows_dialogs &&= action !== "back";
    // a yes to the question before must not answer this one
    if (this.question !== null && ["yes-" + this.question.no, "no-" + this.question.no, "back"].includes(action)) {
      this.question.answer(action.startsWith("yes"));
      this.question = null;
    }
    await this.inputs;
    switch (action) {
      case "save":
        this.save = !this.save;
        break;
      case "full":
        this.full = !this.full;
        this.cropped = 0;
        this.url = "";
        break;
      case "back":
        await this.finish("The user handed the page back.", false);
        return;
    }
    this.put.at = 0;
    remember();
    this.wake();
  }

  async fills(size: Size): Promise<void> {
    await this.inputs;
    const turned = this.screen !== null && size !== null;
    this.screen = size === null ? null : { w: Math.max(SCREEN_LEAST.w, size.width), h: Math.max(SCREEN_LEAST.h, size.height) };
    this.cropped = 0;
    [this.url, this.opens, this.user_moves] = turned ? [this.url, true, this.user_moves] : ["", true, false];
    this.wake();
  }

  input(n: number, inputs: Input[]): void {
    [this.watched, this.user_moves] = [Date.now(), true];
    for (const given of inputs) {
      const input = this.as_scroll(given);
      this.at_field = input.$ === "tap" ? input.spot !== undefined : input.$ === "text" || (input.$ === "key" ? input.key !== "Enter" : this.at_field);
      const if_grabbed = given.$ === "drag" && input !== given ? [{ n, input: given }] : [];
      if (this.step !== null && joined(this.step, input)) {
        this.step.if_grabbed.push(...if_grabbed);
        continue;
      }
      const step: Step = { input, last: input, goes_on: this.step !== null && same_swipe(this.step.last, input), began: false, if_grabbed };
      this.step = step;
      this.inputs = this.inputs.then(async () => {
        step.began = true;
        await this.did(n, step);
        this.step === step && this.wake();
        input.$ === "scroll" && setTimeout(() => this.step === step && this.wake(), REST_MS + LATE_MS);
      }).catch((err: unknown) => {
        this.reached_nothing(step.input);
        this.over || log("an input failed: " + String(err));
      });
    }
  }

  private as_scroll(input: Input): Input {
    if (input.$ !== "drag") {
      return input;
    }
    const { finger: from } = this;
    const { at, x, y } = input;
    this.finger = at === "up" || (at === "down" ? input.touch !== true : from === null) ? null : { x, y };
    return at === "move" && from !== null ? { $: "scroll", x, y, dx: from.x - x, dy: from.y - y } : input;
  }

  private async press_missed(input: Input): Promise<boolean> {
    const { tab } = this.owner;
    const all = await Promise.all((tab === null ? [] : frames_of(tab)).map((frame) => inside(frame, "press_missed").catch(() => false)));
    this.missed = all.includes(true);
    this.missed && this.reached_nothing(input);
    return this.missed;
  }

  // the focus stays where it was, which is not where the user went
  private reached_nothing(input: Input): void {
    if (input.$ === "tap" || input.$ === "drag") {
      this.leave_run();
      this.run = { id: input.$ === "tap" ? input.run : this.run.id, lost: true };
      this.missed = true;
    }
  }

  private does(): void {
    this.just_did = [...this.just_did, Date.now()].slice(-DID_KEPT);
    this.told_again = true;
    this.panned_at = 0;
  }

  private async did(n: number, { input, goes_on, if_grabbed }: Step): Promise<void> {
    const { tab } = this.owner;
    if (tab === null || this.over) {
      return;
    }
    if (input.$ === "text" || input.$ === "key") {
      await this.type(tab.session, n, input);
      return;
    }
    if (this.grabbed && if_grabbed.length > 0) {
      for (const drag of if_grabbed) {
        await this.did(drag.n, { input: drag.input, last: drag.input, goes_on, began: true, if_grabbed: [] });
      }
      return;
    }
    const drawn = this.picture(n);
    if (input.$ === "drag" && input.at !== "down") {
      if (this.drag !== null && drawn !== undefined) {
        const at = { x: drawn.region.x + input.x * drawn.region.w + this.drag.by.x, y: drawn.region.y + input.y * drawn.region.h + this.drag.by.y };
        this.does();
        await mouse(this.drag.aim, input.at === "move" ? "mouseMoved" : "mouseReleased", at, { buttons: 1 });
        if (input.at === "up") {
          const { from } = this.drag;
          this.drag = null;
          await this.lets_go();
          !(await this.press_missed(input)) && from !== undefined && await this.field_in_focus() === null && await this.put_in(from, this.run.id);
        }
      }
      return;
    }
    if (input.$ === "scroll") {
      const { x, y, w, h } = this.region ?? { x: 0, y: 0, ...this.view };
      this.region !== null && this.sees_all(this.region) && void this.uncut(tab.session).catch(() => {});
      this.scrolls = true;
      clearTimeout(this.scroll_ends);
      try {
        const at = { x: x + input.x * w, y: y + input.y * h };
        goes_on || await this.lets_go();
        const aim = this.scroll_in ??= await this.aims(tab, at, "scroll");
        aim !== null && await mouse(aim, "mouseWheel", at, { button: "none", deltaX: input.dx * w, deltaY: input.dy * h });
      } finally {
        [this.scrolls, this.moved_at] = [false, Date.now()];
        this.scroll_ends = setTimeout(() => void this.lets_go(), SCROLL_MS);
      }
      [this.just_scrolled, this.panned_at] = [true, Date.now()];
      return;
    }
    const to = drawn === undefined ? null : { x: drawn.region.x + input.x * drawn.region.w, y: drawn.region.y + input.y * drawn.region.h };
    if (input.$ === "drag" && input.touch === true) {
      this.grabbed = to !== null && await this.grabs(tab, to, drawn);
      if (!this.grabbed) {
        this.drag = null;
        return;
      }
    }
    this.does();
    const aim = to === null ? null : await this.aims(tab, to, input.$, drawn);
    if (aim === null || drawn === undefined) {
      this.reached_nothing(input);
      return;
    }
    const { at } = aim;
    await this.typing_ends();
    this.leave_run();
    const from = (await this.field_in_focus())?.key;
    await this.pressed?.kind;
    const since = Date.now();
    void mouse(aim, "mouseMoved", at, { button: "none" }).catch(() => {});
    const down = mouse(aim, "mousePressed", at, { buttons: 1 });
    if (input.$ === "drag") {
      this.drag = { aim, by: { x: at.x - drawn.region.x - input.x * drawn.region.w, y: at.y - drawn.region.y - input.y * drawn.region.h }, from };
      if (!(await down)) {
        this.drag = null;
        await this.lets_go();
        this.reached_nothing(input);
      }
    } else {
      const pressed = down.catch(() => false);
      await mouse(aim, "mouseReleased", at);
      await this.lets_go();
      if (await this.press_missed(input)) {
        return;
      }
      const into = await this.focus();
      if (!(await pressed) && (into === null || into.since < since)) {
        this.reached_nothing(input);
        return;
      }
      if (input.spot === undefined && await this.taken_on(into)) {
        this.reached_nothing(input);
        return;
      }
      const named = into?.key === input.spot ? undefined : (await look(tab))?.fields.find((f) => f.key === input.spot && has(f.rect, at));
      const landed = into !== null && (into.key === input.spot || ((input.spot === undefined || (named !== undefined && !(await strays(named.frame, into)))) && into.since >= since) || (input.spot === undefined && has(into.rect, at)));
      // nobody types on in a button, which may give the focus to any frame
      landed && this.user_is_at(into, into.inert && await this.pressed?.kind !== "field" ? null : input.run);
      const reached = landed || (named !== undefined && await this.put_in(named.key, input.run));
      this.run = { id: input.run, lost: reached ? !this.asked_so(drawn) : input.spot !== undefined };
    }
  }

  private async grabs(tab: Tab, at: Point, drawn: Picture | undefined): Promise<boolean> {
    const aim = await this.finds(tab, at, "drag", drawn) ?? await this.finds(tab, at, "drag");
    return aim !== null && await drags_at(aim, this.seen?.captchas.some((r) => has(r, aim.at)) === true).catch(() => false);
  }

  private async aims(tab: Tab, at: Point, to: Gesture, seen?: Picture): Promise<Aim | null> {
    const aim = await this.finds(tab, at, to, seen);
    if (aim !== null) {
      if (to !== "scroll") {
        this.pressed = { frame: aim.frame, kind: pressed_on(aim).catch(() => "field") };
      }
      this.frames_back = await ready_for(tab, aim, to);
    }
    return aim;
  }

  private async finds(tab: Tab, at: Point, to: Gesture, seen?: Picture): Promise<Aim | null> {
    await this.lets_go();
    if (seen?.sure === false) {
      return null;
    }
    const top = top_of(tab);
    const moving = new Set(seen !== undefined && this.just_scrolled ? frames_of(tab) : []);
    this.just_scrolled &&= seen === undefined;
    return await aimed(tab, at, to, async (frame, p) => {
      if (seen === undefined) {
        return { ...p, frame: false };
      }
      moving.delete(frame) && await inside(frame, "scrolled");
      return await inside(frame, "where_now", seen.at, p.x, p.y, frame === top ? seen.scroll : null);
    });
  }

  private async lets_go(): Promise<void> {
    clearTimeout(this.scroll_ends);
    const { frames_back } = this;
    [this.frames_back, this.scroll_in] = [null, null];
    await frames_back?.();
  }

  private picture(n: number): Picture | undefined {
    const drawn = this.shown.get(n);
    return drawn?.session === this.owner.tab?.session ? drawn : undefined;
  }

  private async focus(): Promise<Focused | null> {
    const { tab } = this.owner;
    const all = await Promise.all((tab === null ? [] : frames_of(tab)).map(async (frame) => {
      const into = await inside(frame, "typed_in", "user", true).catch(() => null);
      return into === null ? null : { ...into, key: key_in(frame, into.key), frame };
    }));
    if (tab === null) {
      return null;
    }
    const last_at = frames_of(tab).find((f) => f === (this.pressed ?? this.user_at)?.frame) ?? top_of(tab);
    const el = all.findLast((x) => x?.bare === false) ?? null;
    // a closed component keeps from its page that a frame in it has the focus
    const page = el?.field === true ? null : all.findLast((x) => x?.bare === true) ?? null;
    const into = page !== null && last_at !== undefined && page.frame !== last_at && await strays(last_at, page) ? page : el;
    if (into === null || into.frame === top_of(tab)) {
      return into;
    }
    const { x, y } = await placed(into.frame) ?? { x: -Infinity, y: -Infinity };
    return { ...into, rect: { ...into.rect, x: into.rect.x + x, y: into.rect.y + y } };
  }

  private async taken_on(into: Focused | null): Promise<boolean> {
    const { pressed } = this;
    const kind = await pressed?.kind;
    if (pressed === null || kind === "button" || into === null || into.frame === pressed.frame || !(await strays(pressed.frame, into))) {
      return false;
    }
    const { tab } = this.owner;
    return kind === "field" || await passed_field(pressed.frame).catch(() => tab !== null && frames_of(tab).includes(pressed.frame));
  }

  private user_is_at(into: Focused | null, run: string | null | undefined): void {
    if (into !== null) {
      [this.user_at, this.known_at, this.known_run, this.keys_to] = [into, Date.now(), run, null];
    }
  }

  private async field_in_focus(): Promise<Focused | null> {
    const into = await this.focus();
    return into?.field === true ? into : null;
  }

  private async put_in(spot: string, run: string | undefined): Promise<boolean> {
    const { tab } = this.owner;
    const frame = tab === null ? undefined : frames_of(tab).find((f) => spot.startsWith(key_in(f, "")));
    if (frame === undefined || !(await inside(frame, "aim", spot.slice(key_in(frame, "").length)).catch(() => false))) {
      return false;
    }
    const into = await this.focus();
    if (into !== null && await strays(frame, into)) {
      return false;
    }
    this.pressed = into === null ? this.pressed : null;
    this.user_is_at(into, run);
    return true;
  }

  private asked_so(drawn: Picture | undefined): boolean {
    const { user_at } = this;
    return user_at === null || user_at.asks_since <= (drawn?.at ?? 0) || this.answers(user_at.asks_since);
  }

  private answers(moved: number): boolean {
    return this.just_did.some((at) => moved >= at && moved <= at + ANSWERS_MS);
  }

  private leave_run(): void {
    const { run: { id, lost }, user_at, keys_to } = this;
    if (id !== undefined && !lost && keys_to === null && user_at?.field === true) {
      this.field_by_run.set(id, user_at.key);
    }
  }

  private async in_run(id: string | undefined, spot: string | undefined, n: number): Promise<boolean> {
    if (id === undefined || id !== this.run.id) {
      this.leave_run();
      const left_in = id === undefined ? undefined : this.field_by_run.get(id);
      const to = left_in ?? spot;
      this.run = { id, lost: to === undefined ? this.missed && await this.focus() !== null : ((left_in === undefined && this.came_after(to, n)) || !(await this.put_in(to, id)) || !this.asked_so(this.picture(n))) };
      this.missed &&= to === undefined || this.run.lost;
    }
    return !this.run.lost;
  }

  private async typed_field(into: Focused | null): Promise<Placed | undefined> {
    const { tab } = this.owner;
    const known = this.seen?.fields.find((f) => f.key === into?.key);
    if (known !== undefined || tab === null || into?.field !== true) {
      return known;
    }
    const began = Date.now();
    const seen = await look(tab);
    if (seen !== null) {
      this.learns(seen, began);
      this.notice(seen);
    }
    return seen?.fields.find((f) => f.key === into.key);
  }

  private learns({ fields }: Look, began: number): void {
    this.not_here = new Map(fields.map(({ key }) => [key, this.not_here.get(key) ?? this.looked]));
    this.looked = began;
    fields.forEach((f) => f.secret && this.secrets.add(f.key));
    this.in_secret = fields.some((f) => f.secret && f.focused) ? Date.now() : this.in_secret;
  }

  private came_after(spot: string, n: number): boolean {
    const drawn = this.picture(n);
    return drawn === undefined || (this.not_here.get(spot) ?? Infinity) > drawn.at;
  }

  private user_knows(into: Focused, to_secret: boolean, n: number, input: Extract<Input, { $: "text" | "key" }>): boolean {
    const { user_at, keys_to } = this;
    // whoever goes on typing may not see that another site's frame took the focus
    if (user_at !== null && other_site(user_at, into) && input.run === this.known_run) {
      return false;
    }
    // the page around a frame may take the focus back from it
    if (keys_to !== null && into.frame.parent !== null && other_site(keys_to.into, into) && input.run === keys_to.run) {
      return false;
    }
    if (into.bare) {
      return true;
    }
    const drawn = this.picture(n);
    if (drawn === undefined) {
      return false;
    }
    const leaves_secret = !to_secret && (this.in_secret > this.known_at || (user_at !== null && this.secrets.has(user_at.key)));
    if (into.asks_since > Math.max(drawn.at, this.known_at) && (leaves_secret || !this.answers(into.asks_since))) {
      return false;
    }
    if (into.key === user_at?.key && into.since === user_at.since) {
      return true;
    }
    if (!leaves_secret && (into.key === input.spot || this.answers(into.since))) {
      return true;
    }
    if (into.since > drawn.at) {
      return false;
    }
    if (into.inert && input.$ === "key" && input.key.endsWith("Tab")) {
      return true;
    }
    const { x, y, w, h } = into.rect;
    return has(drawn.region, { x: x + w / 2, y: y + h / 2 });
  }

  private async type(session: string, n: number, input: Extract<Input, { $: "text" | "key" }>): Promise<void> {
    if (!(await this.in_run(input.run, input.spot, n))) {
      return;
    }
    const into = await this.focus();
    const field = await this.typed_field(into);
    const to_secret = field?.secret === true && (field.kind !== "password" || !field.readable);
    if (into !== null && (await this.taken_on(into) || !this.user_knows(into, to_secret, n, input))) {
      this.run.lost = true;
      return;
    }
    const { tab } = this.owner;
    const hears = into !== null ? [into.frame] : tab !== null && await this.pressed?.kind === "field" ? frames_of(tab) : [];
    this.pressed = into === null ? this.pressed : null;
    // a form that is sent may give the focus to any frame, as a button may
    if (into?.bare === true) {
      this.keys_to = { into, run: input.run };
    } else {
      this.user_is_at(into, into?.sends === true && input.$ === "key" && input.key === "Enter" ? null : input.run);
    }
    const letters = input.$ === "text" ? Array.from(input.text) : [];
    if (letters.length > 1 && field?.may_move_on === true) {
      for (const text of letters) {
        await this.type(session, n, { $: "text", text, run: input.run, spot: input.run === undefined ? undefined : input.spot });
      }
      return;
    }
    this.pressing = true;
    this.does();
    this.draft(field, input);
    let reached = true;
    try {
      reached = await this.press(into, session, input, hears);
    } finally {
      this.pressing = false;
      this.presses++;
    }
    if (!reached) {
      this.run.lost = true;
      return;
    }
    const fills = field?.may_move_on === true || (into !== null && into.room > 0 && letters.length >= into.room);
    const now = fills && letters.length > 0 ? await this.page_moves(field?.key) : input.$ === "key" && input.key.endsWith("Tab") ? await this.focus() : null;
    const handed_on = fills && into !== null && now !== null && other_site(into, now);
    this.user_is_at(handed_on ? null : now, input.run);
  }

  private async page_moves(from: string | undefined): Promise<Focused | null> {
    const till = Date.now() + MOVE_MS;
    let into = await this.focus();
    while (into?.key === from && Date.now() < till) {
      await Bun.sleep(5);
      into = await this.focus();
    }
    return into;
  }

  private async press(into: Focused | null, session: string, input: Extract<Input, { $: "text" | "key" }>, hears: Frame[]): Promise<boolean> {
    const to = into?.frame.session ?? session;
    if (input.$ === "key") {
      if (known(input.key)) {
        input.key === "Enter" && await this.typing_ends();
        await press(to, input.key);
      }
      return true;
    }
    const letters = Array.from(input.text);
    if (letters.length === 1 || into?.bare === true) {
      for (const letter of letters) {
        await press(to, letter);
      }
      return hears.length === 0 || (await Promise.all(hears.map(async (frame) => await inside(frame, "heard_key").catch(() => true)))).includes(true);
    }
    return into === null ? hears.length === 0 : await inside(into.frame, "type_in", into.key.slice(key_in(into.frame, "").length), input.text).catch(() => false);
  }

  private draft(field: Placed | undefined, input: Extract<Input, { $: "text" | "key" }>): void {
    const typed = (was: string) => (input.$ === "text" ? was + input.text : input.key === "Backspace" ? was.slice(0, -1) : was);
    if (field?.one_letter === true) {
      this.code_typed = typed(this.code_typed);
    } else if (field !== undefined) {
      const was = this.drafts.get(field.key)?.value ?? field.value;
      const now = typed(was);
      now !== was && keep_typed(field.page, field.label, now);
      this.typed(field, now);
    } else {
      this.typed_nowhere = typed(this.typed_nowhere);
    }
  }

  async finish(what: string, gone: boolean, says?: string): Promise<void> {
    const { owner, seen } = this;
    if (this.over || this.finishing) {
      return;
    }
    [this.finishing, this.shows_dialogs] = [true, false];
    const tab = owner.tab;
    if (!gone && tab !== null) {
      await look(tab).then((now) => now !== null && this.notice(now)).catch(() => {});
      frames_of(tab).forEach((frame) => void inside(frame, "wipe").catch(() => {}));
    }
    await this.end(says);
    const saved = gone || this.whole() ? await this.keep() : "";
    void keep_signed_in().catch(() => {});
    const now = owner.tab === null ? "" : " The page is now at " + brief(seen?.url ?? "", URL_MOST) + ".";
    if (this.until === "control" && !this.refused) {
      owner.said.push(masked("The user had the page for a while: it may be elsewhere now, and the old refs are gone." + saved));
    } else {
      void tell(owner, masked(what + saved + now + " Read it to see how it went, and go on."));
    }
  }

  async taken(): Promise<void> {
    await this.end("Your mon went on with the page.");
    this.seen?.need === null && await this.keep();
  }

  private whole(): boolean {
    return this.until === "page" || this.until === "control";
  }

  private async keep(): Promise<string> {
    const { password } = this;
    if (!this.save || password === null || !Passwords.safe(password.origin)) {
      return "";
    }
    const why = await Passwords.save(password.origin, this.user, password.value);
    return why === null ? " They saved the password for " + password.origin + ": sign_in fills it in from now on." : " The password couldn't be saved: " + why;
  }

  async end(why?: string): Promise<void> {
    if (this.over) {
      return;
    }
    this.over = true;
    this.wake();
    this.settle();
    this.question?.answer(false);
    this.owner.tab !== null && void mon_types(this.owner.tab);
    this.owner.hand = null;
    this.owner.at = Date.now();
    this.owner.where = "";
    remember();
    await this.lets_go();
    await this.leave();
    await request({ $: "uncard", card: this.key, why });
    Watch.show(this.owner);
  }
}

async function tell(owner: Owner, text: string): Promise<void> {
  for (;;) {
    const { ok, why } = await request({ $: "tell", mon: owner.mon, submon: owner.submon, text });
    if (ok || /no mon/.test(why ?? "")) {
      return;
    }
    await Bun.sleep(TELL_AGAIN_MS);
  }
}
