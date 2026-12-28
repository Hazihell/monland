export type Rect = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

export type Field = {
  key: string; kind: "text" | "password" | "email" | "tel" | "number"; label: string; rect: Rect; focused: boolean;
  fill: "username" | "current-password" | "new-password" | "one-time-code" | null; secret: boolean; one_letter: boolean; may_move_on: boolean; readable: boolean; value: string;
  by: Who | null;
};

type Who = "user" | "mon";

export type Typed = { label: string; value: string; rect: Rect; readable: boolean; pieces: string[] };

export type Kind = "sign-in" | "code" | "captcha" | "approval";

type Scan = {
  url: string; origin: string; title: string; status: number; loaded: boolean; busy: boolean; view: { w: number; h: number }; scroll: Point; fields: Field[]; typed: Typed[];
  // all: with words that stand in no element made for them
  needs: Array<{ kind: Kind; rect: Rect; all: Rect }>;
  form: Rect | null;
  captcha_solved: boolean; hints: boolean;
  marked: Rect | null; moved_at: number; asks: string[]; reloaded: boolean;
};

export type Focus = { key: string; origin: string; since: number; asks_since: number; rect: Rect; room: number; field: boolean; inert: boolean; bare: boolean; sends: boolean };

export type Tapped = "field" | "button" | "other";

type Cover = { el: Element; whole: boolean };

type Moment = { at: number; before: number; scroll: Point; width: number; goes_on: boolean };

type Place = { at: number; not_at: number; r: DOMRect | null; by: Cover[]; under: DOMRect[] };

export type World = {
  scan: () => Scan;
  where_now: (seen_at: number, x: number, y: number, scroll: Point | null) => (Point & { frame: boolean; on_page: Point; tapped: Tapped | undefined }) | null;
  keeps_out: (ms: number) => void;
  lets_by: (el: Element, on: boolean) => void;
  press_missed: () => boolean;
  heard_key: () => boolean;
  draws: () => Promise<void>;
  scrolled: () => Promise<void>;
  take_hover: () => boolean;
  watch: (ms: number) => void;
  mark: (x: number, y: number) => boolean;
  show: () => void;
  center: (ask: string) => void;
  grip: (node: Node, in_captcha: boolean) => { drags: boolean; ground: number };
  tapped_on: (node: Node) => Tapped;
  passed_field: () => boolean;
  passed: (k: number) => Element | undefined;
  holds_field: (root: ShadowRoot) => boolean;
  aim: (key: string) => boolean;
  origin: () => string;
  typed_in: (by: Who, only: boolean) => Focus | null;
  type_in: (key: string, text: string) => boolean;
  will_fill: (text: string) => void;
  filled: () => { key: string; emptied: boolean } | null;
  field_of: (key: string) => Element | undefined;
  mark_users: (keys: string[]) => void;
  fill: (key: string, origin: string, value: string, user: string) => boolean;
  wipe: () => void;
  secret: (el: Element) => boolean;
  is_users: (el: Element) => boolean;
};

export const WORLD = "monland_browser";

export function source(): string {
  return "globalThis." + WORLD + " ??= (" + injected.toString() + ")(" + put.toString() + ");";
}

type EditContext = EventTarget & { text: string; selectionStart: number; selectionEnd: number; updateText: (from: number, to: number, text: string) => void; updateSelection: (from: number, to: number) => void };
declare const TextUpdateEvent: new (kind: "textupdate", init: { text: string; updateRangeStart: number; updateRangeEnd: number; selectionStart: number; selectionEnd: number }) => Event;

// text sent to Chrome goes to whatever has the focus by then, another site's frame too:
// this names the field, and nothing can come between the look at the focus and the text
export function put(named: HTMLElement, text: string, instead: boolean): "typed" | "unsure" | "lost" {
  const root = named.getRootNode() as Document;
  let moved = !instead;
  const moves = () => (moved = true);
  named.addEventListener("focus", moves, true);
  instead && named.focus();
  named.removeEventListener("focus", moves, true);
  // a box may give the focus to the field in it, or hold the one that had it before
  if (!moved && root.activeElement !== named) {
    return "lost";
  }
  const el = named.contains(root.activeElement) ? root.activeElement as HTMLElement : named;
  const focused = () => root.activeElement === el;
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- nothing newer edits a field as typing does
  const edits = (command: string, given?: string) => document.execCommand(command, false, given);
  const plain = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
  if (!focused()) {
    return "lost";
  }
  // no command edits an editor that draws its text itself, such as Monaco, and Chrome
  // sends it this event alone
  const { editContext: drawn } = el as { editContext?: EditContext | null };
  if (drawn) {
    const writes = (from: number, to: number) => {
      const end = from + text.length;
      drawn.updateText(from, to, text);
      drawn.updateSelection(end, end);
      drawn.dispatchEvent(new TextUpdateEvent("textupdate", { text, updateRangeStart: from, updateRangeEnd: to, selectionStart: end, selectionEnd: end }));
    };
    const [from, to] = [drawn.selectionStart, drawn.selectionEnd].toSorted((a, b) => a - b);
    // Monaco takes no text for more than what is selected in it
    (!instead || from !== to) && writes(from, to);
    instead && writes(0, drawn.text.length);
    return "typed";
  }
  const editable = plain || el.isContentEditable;
  instead && plain && el.select();
  // a command edits where the caret is, which stays in the field before when a box that
  // takes no text gets the focus; an input's and a component's is at its place
  const caret = root.getSelection();
  if (!(editable && el.contains(caret?.anchorNode ?? null)) && caret?.anchorNode?.childNodes[caret.anchorOffset] !== el) {
    return "lost";
  }
  if (instead && !plain && (!editable || el.textContent !== "")) {
    edits("selectAll");
  }
  const before = new InputEvent("beforeinput", { inputType: "insertText", data: text, bubbles: true, cancelable: true, composed: true });
  // React hears of typed text by this one, and Draft.js breaks where text comes without it
  /* eslint-disable @typescript-eslint/no-deprecated -- Chrome still sends it */
  const as_text = document.createEvent("TextEvent");
  as_text.initTextEvent("textInput", true, true, window, text);
  /* eslint-enable @typescript-eslint/no-deprecated */
  if (text !== "" && [before, as_text].some((event) => !el.dispatchEvent(event))) {
    return "typed";
  }
  if (!focused()) {
    return "lost";
  }
  // Trix writes what it heard of by itself, and the command then says that it did nothing
  return edits("insertText", text) ? "typed" : el.isContentEditable ? "unsure" : "lost";
}

function injected(put_in: typeof put): World {
  const TEXTS = ["text", "password", "email", "tel", "number", "search", "url", ""];
  const FIELD = "input,textarea,select,[contenteditable=''],[contenteditable=true],[contenteditable=plaintext-only]";
  const PRESS = "button,input[type=submit],input[type=button],input[type=image],[role=button]";
  const DRAWN = FIELD + "," + PRESS + ",label,h1,h2,h3,p,a,img,canvas,iframe";
  const TOUCH = FIELD + "," + PRESS + ",a,label,summary,iframe,canvas,[role=checkbox],[role=link],[role=slider],[role=radio],[onclick],[tabindex],[draggable=true]";
  const BY_PLACE = "canvas,iframe,img,svg,input,textarea,[role=slider]";
  const DRAGS = "canvas,input[type=range],[role=slider],[draggable=true]";
  const GRIP = /(grab|grabbing|move|all-scroll|-resize)$/;
  const PANS = /auto|manipulation|pan-(x|left|right)/;
  const KNOB = 100;
  const SIGN_IN = /\b(sign|log)[-_ ]?(in|on)\b|\bentrar\b|iniciar sesi|anmelden|connexion|se connecter/i;
  const CODE = /one[- ]?time|otp|2fa|mfa|\btan\b|pass-?code|(verification|security|auth\w*|sms|login|access|confirm\w*)[-_ ]?code|\bcodes?\b|\bwe(['’]ve| have)?( just)? (sent|texted|e-?mailed)\b|\bpin\b|\b[4-8][- ]?(digit|number)s?\b|\bdigits?\b|\bnumbers?\b.{0,30}\b(app|authenticator|sent|texted|text message)\b|verification number/i;
  const NO_CODE = /zip|postal|post-?code|promo|coupon|discount|voucher|gift|country|area|card|cvv|cvc|invite|referral/i;
  const OTHER_CODE = /\b(postal|post|country|area|card|gift|promo|discount|qr|project|cost|item|product|job|(?<!one[- ]?)time|pay|task|charge|department|activity)[-_ ]?(codes?|numbers?)\b(?![^/]{0,20}\b(app|phone|authenticator|text|message|sms|e-?mail)\b)/gi;
  const APPROVE = /passkey|security key|two[- ]?(factor|step)|(approve|confirm|tap|check|open)\b.{0,60}\b(phone|device|authenticator|app)\b/i;
  const SITES_FRAME = "nav,[role=navigation],[role=banner],[role=contentinfo],:is(header,footer):not(:is(main,article,section,form,dialog,[role=dialog]) *)";
  const LEAD = 1 / 3;
  const SOLVED = "[name$='captcha-response'],[name='cf-turnstile-response']";
  const NO_LABEL = "Field";
  const NOT_TYPED = ["button", "submit", "image", "reset", "checkbox", "radio", "range", "color", "file", "hidden"];
  const NEAR = 300;
  const WORD = 4;
  const PLACES_KEPT = 200;
  const MOMENTS_KEPT = 1000;
  const LATE_MS = 50;
  const ELEMENTS_KEPT = 2000;
  const PASSWORDS_KEPT = 20;
  const TOUCH_MOST = 400;
  const BOXES = 4;
  const LOOKS_SHARE = 0.1;
  const SHOWN_MS = 1000;
  const UNDRAWN_MS = 500;

  const keys = new WeakMap<Element, string>();
  const asked = new WeakMap<Element, { value: string; label: string; what: string; at: number }>();
  const was_secret = new WeakSet<Element>();
  const typed_by = new WeakMap<Element, Who>();
  let typing: Who | null = null;
  let putting = false;
  let keys_for: "any" | "none" | { el: Element | null } = "none";
  let strayed = false;
  let filling: { el: Element | null; emptied: boolean } | null = null;
  const users_had = new Map<string, string>();
  const mon_gave = new Set<string>();
  const typed_unsaid = new Set<Element>();
  const users_were = new Set<string>();
  const held = new WeakMap<Element, string>();
  const stood = new Map<Element, Place[]>();
  const moments: Moment[] = [];
  let recorded_at = Infinity;
  let rolled_at = 0;
  let due: { el: Element; press: Element | null; to: Point } | null = null;
  let refused = false;
  let out_until = 0;
  const letting_by = new WeakSet<Element>();
  const rolled = new WeakMap<Element, number>();
  const last_without = new WeakMap<Element, number>();
  let covers = new Map<Element, Cover[]>();
  let last_inputs = new Set<Element>();
  const passwords_seen = new Map<Element, { value: string; at: number; beside: Element[] }>();
  let [count, until, marked]: [number, number, Element | null] = [0, 0, null];
  let touch: Element[] = [];
  let left_out = new Set<Element>();
  let hovered = false;
  let keys_before = -1;
  let scanned_at = 0;
  let [looked_at, looked_before, look_took] = [0, 0, 0];
  let group: Element | null = null;
  let captchas: Element[] = [];
  const named = new WeakMap<Element, string>();
  let marked_at: Element | null = null;
  let rows = new Set<Element>();
  let row = new Set<Element>();
  let codes: Element[] = [];
  let boxes = 0;
  let came_at = performance.timeOrigin;
  let focused_at = came_at;
  let focused: Element | null = null;
  let passed_field = false;
  let [came, passed] = [new Set<Element>(), new Set<Element>()];

  let still_caret: { on: Document; sheet: CSSStyleSheet } | null = null;

  const is_sizable = (el: Element): boolean => {
    const { width, height } = el.getBoundingClientRect();
    return width >= 120 && height >= 40;
  };
  const area = (el: Element): number => el.getBoundingClientRect().width * el.getBoundingClientRect().height;
  const rect = ({ x, y, width, height }: DOMRect): Rect => ({ x, y, w: width, h: height });
  const up = (el: Element): Element | null => el.parentElement ?? (el.getRootNode() instanceof ShadowRoot ? (el.getRootNode() as ShadowRoot).host : null);
  const holds = (outer: Element, inner: Element | null): boolean => {
    for (let at = inner; at !== null; at = up(at)) {
      if (at === outer) {
        return true;
      }
    }
    return false;
  };
  const all = (css: string, root: Document | ShadowRoot = document): Element[] => {
    const own = [...root.querySelectorAll(css)];
    const deeper = [...root.querySelectorAll("*")].flatMap((el) => (el.shadowRoot === null ? [] : all(css, el.shadowRoot)));
    return [...own, ...deeper];
  };
  const seen = (el: Element): boolean => {
    const { width, height, right, bottom } = el.getBoundingClientRect();
    return width > 4 && height > 4 && right + scrollX > 0 && bottom + scrollY > 0 && shows(el);
  };
  const shows = (el: Element): boolean => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const has = (r: DOMRect | null, { x, y }: Point): r is DOMRect => r !== null && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  const same = (p: DOMRect | null, q: DOMRect | null): boolean => p?.x === q?.x && p?.y === q?.y && p?.width === q?.width && p?.height === q?.height;
  const all_same = (p: DOMRect[], q: DOMRect[]): boolean => p.length === q.length && p.every((r, i) => same(r, q[i]));
  const joined = (els: Element[]): Rect => {
    const rects = els.map((el) => el.getBoundingClientRect());
    const [x, y] = [Math.min(...rects.map((r) => r.left)), Math.min(...rects.map((r) => r.top))];
    return { x, y, w: Math.max(...rects.map((r) => r.right)) - x, h: Math.max(...rects.map((r) => r.bottom)) - y };
  };
  const active = (): Element | null => {
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement) {
      at = at.shadowRoot.activeElement;
    }
    return at === null || at === document.documentElement || (at === document.body && !document.body.isContentEditable) ? null : at;
  };
  const kind_of = (el: Element): string => (el instanceof HTMLInputElement ? el.type : "text");
  const covered = (el: Element): boolean => {
    const style = getComputedStyle(el);
    return kind_of(el) === "password" || !["", "none"].includes(style.getPropertyValue("-webkit-text-security"));
  };
  const label_of = (el: Element): string => {
    const by = el.getAttribute("aria-labelledby")?.split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ") ?? "";
    const labels = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement ? [...el.labels ?? []].map((l) => l.textContent).join(" ") : "";
    return [el.getAttribute("aria-label"), by, labels, el.getAttribute("placeholder"), el.getAttribute("name"), NO_LABEL].map((x) => (x ?? "").replace(/\s+/g, " ").trim()).find((x) => x !== "")?.slice(0, 100) ?? NO_LABEL;
  };
  const value_of = (el: Element): string => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : el instanceof HTMLSelectElement ? "" : el.textContent);
  const key_of = (el: Element): string => {
    const key = keys.get(el) ?? "k" + ++count;
    keys.set(el, key);
    return key;
  };
  // a page may use one input for each of its steps
  const asks_since = (el: Element): number => {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      return 0;
    }
    const was = asked.get(el);
    const now = { value: el.value, label: label_of(el).replace(/\d+/g, ""), what: [covered(el), named_for_code(el), says_code(words_before(el))].join() };
    // a page may change its words before it empties the field, and a password with what was typed still in it is only shown
    const { label, what } = was !== undefined && was.value !== "" && was.value === now.value ? was : now;
    const at = was !== undefined && (was.what !== what || (was.value !== now.value && was.label !== label)) ? Date.now() : was?.at ?? 0;
    asked.set(el, { value: now.value, label, what, at });
    return at;
  };
  const watch_focus = (at = Date.now()): void => {
    const now = active();
    if (now !== null && now !== focused) {
      [focused, focused_at] = [now, at];
    }
  };
  const keys_down = (): number => performance.eventCounts.get("keydown") ?? 0;
  watch_focus(came_at);
  addEventListener("mousemove", ({ isTrusted }) => (hovered ||= isTrusted), true);
  addEventListener("focusin", () => watch_focus(), true);
  // Chrome gives a key to whatever has the focus by then, another site's frame too
  const keeps_key = (event: KeyboardEvent): void => {
    if (!event.isTrusted) {
      return;
    }
    if (event.type === "keydown") {
      strayed = keys_for === "none" || (keys_for !== "any" && active() !== keys_for.el);
    }
    if (strayed) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  // a page written anew by a script has lost every listener
  const keeps_keys = (): void => {
    addEventListener("keydown", keeps_key, true);
    addEventListener("keyup", keeps_key, true);
  };
  keeps_keys();
  // a page that had the focus before has it in the same element when it comes back from another frame
  window.addEventListener("focus", () => (focused_at = Date.now()));
  // the page may still move between where_now and the press
  for (const kind of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    addEventListener(kind, (event) => {
      if (!event.isTrusted) {
        return;
      }
      if (kind === "pointerdown") {
        const { clientX: x, clientY: y } = event as MouseEvent;
        refused = Date.now() < out_until || due !== null && Math.hypot(x - due.to.x, y - due.to.y) < 1 && presses_other(due, event.composedPath()[0] as Element, { x, y });
        due = null;
      }
      if (refused && (kind !== "click" || (event as MouseEvent).detail > 0)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
  }
  document.addEventListener("scroll", ({ target }) => {
    rolled_at = Date.now();
    target instanceof Element && rolled.set(target, rolled_at);
  }, { capture: true, passive: true });
  window.addEventListener("pageshow", ({ persisted }) => persisted && ([came_at, focused_at] = [Date.now(), Date.now()]));
  addEventListener("input", (event) => {
    const el = event.composedPath()[0] as Element;
    const [was, value] = [asked.get(el), value_of(el)];
    event.isTrusted && value === "" ? asked.delete(el) : was !== undefined && asked.set(el, { ...was, value });
  }, true);
  const takes_text = (el: Element): boolean => el.matches(FIELD) && !(el instanceof HTMLSelectElement) && !NOT_TYPED.includes(kind_of(el));
  const is_written_in = (el: Element): boolean => takes_text(el) || (el as HTMLElement).isContentEditable || Boolean((el as { editContext?: EditContext | null }).editContext);
  // a payment frame may get the focus by way of a hair-high field of its page
  const is_tappable = (el: Element): boolean => el.getBoundingClientRect().width > 4 && el.getBoundingClientRect().height > 4;
  const is_for_words = (el: Element): boolean => (is_written_in(el) && !(el as HTMLInputElement).readOnly && !el.matches(":disabled")) || el.matches("[role=textbox],[role=searchbox]");
  const is_component = (el: Element): boolean => el.localName.includes("-");
  // only these may have a closed root, which no script can ask for
  const may_hide_root = (el: Element): boolean => el.shadowRoot === null && (is_component(el) || el.matches("article,aside,blockquote,body,div,footer,h1,h2,h3,h4,h5,h6,header,main,nav,p,section,span"));
  const listened_in = new WeakSet<Element>();
  const passes = (event: Event): void => {
    const el = event.composedPath()[0];
    if (!event.isTrusted || !(el instanceof Element) || listened_in.has(el)) {
      return;
    }
    event.type !== "blur" && came.add(el);
    if (came.has(el) && is_tappable(el)) {
      passed_field ||= is_for_words(el);
      passed.add(el);
    }
  };
  const kind_alone = (el: Element): Tapped | null => {
    if (is_for_words(el)) {
      return "field";
    }
    // a page may let a field be written in only once it has the focus
    return (el as HTMLInputElement).readOnly ? "other" : el.matches(PRESS + ",a,summary,input,textarea,select,[contenteditable=false]") ? "button" : null;
  };
  const kind_at = (el: Element | null): Tapped => {
    if (el instanceof HTMLLabelElement && el.control !== null) {
      return is_component(el.control) ? "other" : is_tappable(el.control) ? kind_alone(el.control) ?? "button" : "button";
    }
    return el === null ? "other" : kind_alone(el) ?? kind_at(up(el));
  };
  const as_told = (el: Element): string => label_of(el) + "\n" + value_of(el);
  const is_users = (el: Element): boolean => typed_by.get(el) === "user" && !["", held.get(el)].includes(value_of(el));
  const users_now = (el: Element): void => {
    typed_by.set(el, "user");
    is_users(el) && users_were.add(as_told(el));
  };
  // a page may take a key and write the field itself
  for (const kind of ["keydown", "beforeinput", "input"]) {
    addEventListener(kind, (event) => {
      const el = event.composedPath()[0];
      if (!(el instanceof Element) || !takes_text(el)) {
        return;
      }
      if (kind === "input" && filling !== null && el === active()) {
        if (!filling.emptied && !event.isTrusted && value_of(el) === "" && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
          [filling.el, filling.emptied] = [el, true];
        }
        filling.el ??= el;
      }
      if (typing !== "mon") {
        if ((event.isTrusted || putting) && !(event instanceof KeyboardEvent && event.key.length > 1)) {
          kind === "input" || typed_by.get(el) === "user" || typed_unsaid.has(el) || users_were.has(as_told(el)) || held.set(el, value_of(el));
          typing === null ? typed_unsaid.add(el) : users_now(el);
        }
      } else if (kind === "input" && ((event.isTrusted && el === filling?.el) || ["", (event as InputEvent).data].includes(value_of(el)) || (!event.isTrusted && !TEXTS.includes(kind_of(el))))) {
        typed_by.set(el, "mon");
      }
    }, true);
  }
  // a page may come between the user and their next key
  const types = (by: Who): void => {
    [typing, filling] = [by, null];
    by === "user" && typed_unsaid.forEach(users_now);
    typed_unsaid.clear();
  };
  // each blink is a picture of the whole page
  const stills_caret = (): void => {
    // a new window's first page takes over the window, with this in it, from the blank one, whose sheets it refuses
    if (still_caret?.on !== document) {
      still_caret = { on: document, sheet: new CSSStyleSheet() };
      still_caret.sheet.replaceSync(":root{caret-animation:manual}");
    }
    document.adoptedStyleSheets.includes(still_caret.sheet) || document.adoptedStyleSheets.push(still_caret.sheet);
  };
  const field_of = (key: string): Element | undefined => all(FIELD).find((el) => keys.get(el) === key);
  const letters_of = (text: string): string => text.toLowerCase().replace(/\s+/g, "");
  const has_users_again = (el: Element): boolean => {
    const [had, now] = [users_had.get(label_of(el)) ?? "", value_of(el)].map(letters_of);
    return had !== "" && !mon_gave.has(value_of(el)) && (had.length < WORD ? now === had : now.includes(had));
  };
  const says_code = (text: string): boolean =>
    CODE.test(text.normalize("NFKC").replaceAll("\u00ad", "").replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").replace(OTHER_CODE, ""));
  const is_box = (el: Element): el is HTMLInputElement => el instanceof HTMLInputElement && (el.maxLength === 1 || row.has(el));
  const takes_code = (el: Element): el is HTMLInputElement => el instanceof HTMLInputElement && ["text", "tel", "number", "password", ""].includes(el.type);
  const named_for_code = (el: Element): boolean => {
    if (!takes_code(el)) {
      return false;
    }
    const names = [el.name, el.id, el.placeholder, label_of(el)].join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ");
    return el.autocomplete.includes("one-time-code") || (says_code(names) && !NO_CODE.test(names));
  };
  const is_code = (el: Element, among: number): boolean => named_for_code(el) || (takes_code(el) && is_box(el) && among >= BOXES);

  // a page may draw a field anew at any time, and change the words beside it
  const asking = (): Array<{ ask: string; el: Element }> => {
    if (marked !== null) {
      return [{ ask: "part", el: marked }];
    }
    const field = all(FIELD).find((el) => (was_secret.has(el) || is_code(el, boxes)) && seen(el));
    if (field !== undefined && !named.has(field)) {
      named.set(field, (is_code(field, boxes) ? "code " : "password ") + label_of(field).replace(/\d+/g, ""));
    }
    return [
      ...(field === undefined ? [] : [{ ask: named.get(field) ?? "", el: field }]),
      ...captchas.slice(0, 1).map((el) => ({ ask: "captcha", el })),
    ];
  };

  const form_around = (els: Element[]): Element => {
    const form = els[0].closest("form");
    let at: Element | null = els[0];
    while (at !== null && !(els.every((el) => holds(at as Element, el)) && (at === form || at.querySelector(PRESS) !== null))) {
      at = up(at);
    }
    return at ?? document.body ?? document.documentElement;
  };
  const words_in = (outer: Element): string => {
    const texts = document.createTreeWalker(outer, NodeFilter.SHOW_TEXT);
    let words = "";
    while (texts.nextNode() !== null) {
      words += texts.currentNode.parentElement?.closest("script,style") === null ? " / " + texts.currentNode.nodeValue : "";
    }
    return words;
  };
  const words_before = (el: Element): string => {
    let words = "";
    for (let from: Element | null = el; from !== null && words.length < NEAR; from = from.getRootNode() instanceof ShadowRoot ? (from.getRootNode() as ShadowRoot).host : null) {
      const texts = document.createTreeWalker(from.getRootNode(), NodeFilter.SHOW_TEXT);
      texts.currentNode = from;
      while (words.length < NEAR && texts.previousNode() !== null) {
        const { parentElement: around, nodeValue } = texts.currentNode;
        const text = around !== null && around.closest("script,style") === null && shows(around) ? nodeValue?.trim() ?? "" : "";
        words = text === "" ? words : text + " / " + words;
      }
    }
    return words;
  };
  const rows_of = (inputs: Element[]): Element[][] => {
    const in_line = Map.groupBy(inputs.filter((el) => el instanceof HTMLInputElement && (el.maxLength < 2 || el.maxLength >= BOXES + 2)), (el) => {
      const { top, width, height } = el.getBoundingClientRect();
      return [top, width, height].map(Math.round).join();
    });
    return [...in_line.values()].flatMap((els) => {
      const labelled_for_code = els.filter((el) => says_code(label_of(el)));
      const alike = Map.groupBy(els.filter((el) => !labelled_for_code.includes(el)), (el) => label_of(el).replace(/\d+/g, ""));
      return [[], ...alike.values()].map((some) => [...some, ...labelled_for_code]).filter((some) => some.length >= BOXES);
    });
  };
  const is_for_code = (els: Element[]): boolean =>
    els.some((el) => el instanceof HTMLInputElement && (el.maxLength === 1 || el.autocomplete.includes("one-time-code"))) || says_code([...els.map(label_of), words_before(form_around(els)), words_in(form_around(els))].join(" / "));
  const drawn_in = (outer: Element): Rect => {
    const parts = [...outer.querySelectorAll(DRAWN)].filter(seen);
    return parts.length === 0 ? rect(outer.getBoundingClientRect()) : joined(parts);
  };
  const says = (el: Element): boolean => [...el.childNodes].some((x) => x instanceof Text && x.data.trim() !== "");
  const all_drawn_in = (outer: Element): Rect => {
    const parts = [...outer.querySelectorAll("*")].filter((el) => (el.matches(DRAWN) || says(el)) && seen(el));
    return parts.length === 0 ? rect(outer.getBoundingClientRect()) : joined(parts);
  };
  // whatever isn't surely the site's own may be what the user needs
  const approval_in = (page: Element): Rect => {
    const matching = [...page.querySelectorAll("*")].filter((el) => APPROVE.test(el.textContent.replace(/\s+/g, " ")) && seen(el));
    const asks = matching.filter((el) => !matching.some((x) => x !== el && el.contains(x)));
    const { top, bottom } = (asks.at(0) ?? page).getBoundingClientRect();
    if (bottom > innerHeight) {
      return { x: 0, y: 0, w: innerWidth, h: innerHeight };
    }
    const sites = all(SITES_FRAME).filter((el) => !asks.some((x) => el.contains(x)) && (el.querySelector(PRESS) === null || el.getBoundingClientRect().bottom <= top));
    const only_holds = (el: Element) => !says(el) && [...asks, ...sites].some((x) => x !== el && holds(el, x));
    const { x, y, w, h } = joined([asks.at(0) ?? page, ...all("*").filter((el) => seen(el) && !only_holds(el) && !sites.some((x) => holds(x, el)))]);
    // the message is in view as the sheet opens, whatever stands above it
    const from = Math.max(y, top - innerHeight * LEAD);
    return { x, y: from, w, h: Math.min(y + h, innerHeight) - from };
  };

  const record = (frame_began = performance.now()): void => {
    const at = Date.now();
    const last = moments.at(-1);
    const rolls = last !== undefined && (rolled_at >= last.at || last.scroll.x !== scrollX || last.scroll.y !== scrollY);
    const resized = last !== undefined && last.width !== innerWidth;
    let moves = rolls || resized || last === undefined;
    watch_focus();
    focused !== null && asks_since(focused);
    const now = new Set([...touch, ...(group === null ? [] : [group])].filter((el) => el.isConnected));
    if (Date.now() - looked_at >= look_took / LOOKS_SHARE) {
      const began = performance.now();
      [looked_before, looked_at, covers] = [looked_at, Date.now(), new Map([...now].map((el) => [el, over_it(el)]))];
      look_took = performance.now() - began;
    }
    for (const el of new Set([...stood.keys(), ...now])) {
      const [r, by, places] = [now.has(el) ? el.getBoundingClientRect() : null, covers.get(el) ?? [], stood.get(el) ?? []];
      const [under, was] = [r === null ? [] : drawn_over(el, by), places.at(-1)];
      if (was === undefined || !all_same(was.under, under) || !same(was.r, r)) {
        const came = was !== undefined && same(was.r, r) && !all_same(drawn_over(el, was.by), under);
        moves = true;
        places.push({ at, not_at: (was?.r ?? null) === null ? last_without.get(el) ?? 0 : came ? looked_before : Infinity, r, by, under });
        stood.set(el, places.slice(-PLACES_KEPT));
      }
    }
    if (moves) {
      moments.push({ at, before: recorded_at, scroll: { x: scrollX, y: scrollY }, width: innerWidth, goes_on: rolls || resized || at - (last?.at ?? 0) < LATE_MS });
      moments.splice(0, moments.length - MOMENTS_KEPT);
    }
    // a busy page runs this late, on the scroll of when its frame began
    recorded_at = Date.now() - performance.now() + frame_began;
    [...stood.keys()].filter((el) => !now.has(el)).slice(0, Math.max(0, stood.size - ELEMENTS_KEPT)).forEach((el) => stood.delete(el));
    if (Date.now() < until) {
      requestAnimationFrame(record);
    } else {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== still_caret?.sheet);
    }
  };
  const at_point = ({ x, y }: Point): Element | null => {
    let over = document.elementFromPoint(x, y);
    while (over?.shadowRoot) {
      const inner = over.shadowRoot.elementFromPoint(x, y);
      if (inner === null || inner === over) {
        break;
      }
      over = inner;
    }
    return over;
  };

  const is_ground = (el: Element): boolean => {
    const { width, height } = el.getBoundingClientRect();
    return el === document.body || el === document.documentElement || width * height > (innerWidth * innerHeight) / 2;
  };
  const things_from = (el: Element | null): Element[] => (el === null || is_ground(el) ? [] : [el, ...things_from(up(el))]);

  const over_it = (el: Element): Cover[] => {
    // a tap beside it has it let events by, so it only seems to lie under the page
    if (letting_by.has(el)) {
      return covers.get(el) ?? [];
    }
    const own = el.getBoundingClientRect();
    const [left, right, top, bottom] = [Math.max(own.left, 0), Math.min(own.right, innerWidth), Math.max(own.top, 0), Math.min(own.bottom, innerHeight)];
    if (left >= right || top >= bottom) {
      return [];
    }
    const found = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].flatMap(([x, y]) => {
      const point = { x: left + (right - left) * x, y: top + (bottom - top) * y };
      const over = at_point(point);
      if (over === null || holds(over, el) || holds(el, over)) {
        return [];
      }
      // what is drawn outside its box, as a dialog's backdrop, may lie over all of it
      let cover: Cover = { el: over, whole: true };
      for (let at: Element | null = over; at !== null && !holds(at, el) && getComputedStyle(at).pointerEvents !== "none"; at = up(at)) {
        cover = has(at.getBoundingClientRect(), point) ? { el: at, whole: false } : cover;
      }
      return [cover];
    });
    return found.filter((c, i) => found.findIndex((other) => other.el === c.el) === i);
  };
  const drawn_over = (el: Element, by: Cover[]): DOMRect[] =>
    shows(el) ? by.filter((c) => c.el.isConnected && shows(c.el)).map((c) => (c.whole ? el : c.el).getBoundingClientRect()) : [el.getBoundingClientRect()];

  const held_by = (el: Element | null, position: string): boolean => {
    for (let at = el; at !== null; at = up(at)) {
      if (getComputedStyle(at).position === position) {
        return true;
      }
    }
    return false;
  };
  const by_scrolls_alone = (seen_at: number, { x, y }: Point): Point | null => {
    const last = moments.findLast((m) => m.at <= seen_at);
    if (last !== undefined && last.width !== innerWidth) {
      return null;
    }
    const then = last?.scroll ?? { x: scrollX, y: scrollY };
    const here = at_point({ x, y });
    const by = held_by(here, "fixed") ? { x: 0, y: 0 } : { x: then.x - scrollX, y: then.y - scrollY };
    const to = { x: x + by.x, y: y + by.y };
    const over = at_point(to);
    if ((by.x !== 0 || by.y !== 0) && (held_by(over, "fixed") || [here, over].some((el) => held_by(el, "sticky")))) {
      return null;
    }
    for (let at = over; at !== null; at = up(at)) {
      if ((rolled.get(at) ?? 0) > seen_at - LATE_MS) {
        return null;
      }
    }
    return to;
  };
  const stood_at = (seen_at: number, x: number, y: number): (Point & { frame: boolean }) | null => {
    const contains = (r: DOMRect | null): r is DOMRect => has(r, { x, y });
    const place_then = (places: Place[]) => places.findLast((p) => p.at <= seen_at);
    const place_maybe = (places: Place[]) => places.find((p) => p.at > seen_at && p.not_at < seen_at);
    const free = (places: Place[]): boolean => ![place_then(places), place_maybe(places)].some((p) => p?.under.some(contains) === true);
    const stood_so = (el: Element, places: Place[], holds_it: (r: DOMRect | null) => boolean): boolean =>
      (free(places) || drawn_over(el, over_it(el)).some(contains)) && [place_then(places), place_maybe(places)].some((p) => p !== undefined && holds_it(p.r));
    // what is drawn of a link, or takes its taps, may lie outside its box
    const stands = (el: Element, places: Place[]): boolean => el.isConnected && stood_so(el, places, (r) => same(r, el.getBoundingClientRect()));
    const was_elsewhere = (el: Element, to: Point): boolean => {
      const places = stood.get(el);
      return places === undefined ? !left_out.has(el) && scanned_at > seen_at : !(to.x === x && to.y === y && stands(el, places)) && !stood_so(el, places, contains);
    };
    const reached = (el: Element | null, to: Point): (Point & { frame: boolean }) | null => {
      const over = at_point(to);
      if (over === null) {
        return null;
      }
      if (el instanceof HTMLLabelElement && el.control === over) {
        return { ...to, frame: false };
      }
      if (el !== null && !holds(el, over) && !holds(over, el)) {
        return null;
      }
      for (let at: Element | null = over; at !== null && (el === null || !holds(at, el)); at = up(at)) {
        if (at.matches(TOUCH) && was_elsewhere(at, to)) {
          return null;
        }
      }
      return { ...to, frame: over instanceof HTMLIFrameElement };
    };
    const under = [place_then, place_maybe].map((place) => [...stood].flatMap(([el, places]): Array<[Element, DOMRect]> => {
      const p = place(places);
      return p !== undefined && contains(p.r) && free(places) ? [[el, p.r]] : [];
    }).sort(([, p], [, q]) => p.width * p.height - q.width * q.height)).flat();
    if (under.length === 0) {
      const to = by_scrolls_alone(seen_at, { x, y });
      return to === null ? null : reached(null, to);
    }
    const here = under.every(([el]) => stands(el, stood.get(el) ?? [])) ? reached(null, { x, y }) : null;
    if (here !== null) {
      return here;
    }
    const along = (d: number, was: number, now: number): number => (d < now ? d : (d * now) / was);
    for (const [el, was] of under) {
      if ((!el.isConnected || !shows(el)) && el.matches(TOUCH)) {
        return null;
      }
      const now = el.getBoundingClientRect();
      const to = el.isConnected && now.width > 0 && now.height > 0 ? reached(el, { x: now.x + along(x - was.x, was.width, now.width), y: now.y + along(y - was.y, was.height, now.height) }) : null;
      if (to !== null) {
        return to;
      }
    }
    return null;
  };
  // Chrome's picture of a moving page may be a little behind the page's own scripts, or ahead of them
  const could_show = (seen_at: number, scroll: Point | null): number[] => {
    const last = moments.findLastIndex((m) => m.at <= seen_at);
    return last < 0 ? [seen_at] : moments.flatMap((m, i) => {
      const next = moments.at(i + 1);
      const till = next?.at ?? Infinity;
      const could = i <= last ? till > seen_at - (next?.goes_on === true ? LATE_MS : 0) : m.goes_on && m.before <= seen_at;
      const there = scroll === null || (Math.abs(m.scroll.x - scroll.x) <= 1 && Math.abs(m.scroll.y - scroll.y) <= 1);
      return could && there ? [i <= last ? Math.min(seen_at, till - 1) : m.at] : [];
    });
  };
  const in_one_press = (a: Element, b: Element): boolean => {
    const whole = a.closest(PRESS + ",a,label,summary");
    return whole !== null && holds(whole, b);
  };
  const press_of = (el: Element | null): Element | null => (el === null || el.matches(TOUCH) ? el : press_of(up(el)));
  const looks = (el: Element): string => JSON.stringify([el.localName, ...["href", "src", "title", "type", "name", "value", "aria-label"].map((x) => el.getAttribute(x)), el.textContent.trim() || el.innerHTML]);
  const redrawn = (was: Element | null, el: Element | null): boolean => {
    if (was === null || was.isConnected) {
      return false;
    }
    for (let [p, q]: [Element | null, Element | null] = [was, el]; p !== null; [p, q] = [up(p), up(q)]) {
      if (q === null || looks(p) !== looks(q)) {
        return false;
      }
    }
    return true;
  };
  const presses_other = ({ el, press }: { el: Element; press: Element | null }, over: Element, at: Point): boolean => {
    const now = press_of(over);
    if (redrawn(press, now) || redrawn(el, over)) {
      return false;
    }
    const moved_off = !has(el.getBoundingClientRect(), at);
    if (holds(over, el)) {
      return press !== now && moved_off && is_ground(over);
    }
    return press !== now || (!in_one_press(el, over) && moved_off);
  };
  const same_press = (p: Point | null, q: Point | null): boolean => {
    const [a, b] = [p, q].map((to) => to && at_point(to));
    if (p === null || q === null || !a || !b) {
      return false;
    }
    const near = Math.abs(p.x - q.x) <= 1 && Math.abs(p.y - q.y) <= 1;
    return in_one_press(a, b) || (a === b && (near || !a.matches(BY_PLACE)));
  };

  new MutationObserver((changes) => changes.forEach(({ target, oldValue }) => oldValue === "password" && was_secret.add(target as Element)))
    .observe(document, { subtree: true, attributes: true, attributeFilter: ["type"], attributeOldValue: true });

  return {
    scan: () => {
      all(FIELD).filter((el) => typed_by.get(el) !== "user" && takes_text(el) && has_users_again(el)).forEach((el) => typed_by.set(el, "user"));
      users_were.size > 0 && all(FIELD).filter((el) => !typed_by.has(el) && takes_text(el) && value_of(el) !== "" && users_were.has(as_told(el))).forEach((el) => typed_by.set(el, "user"));
      const inputs = all(FIELD).filter((el) => TEXTS.includes(kind_of(el)) && seen(el));
      const alike = rows_of(inputs);
      rows = new Set(alike.flat());
      row = new Set(alike.filter(is_for_code).flat());
      boxes = inputs.filter(is_box).length;
      inputs.filter((el) => covered(el) || (el.getAttribute("autocomplete") ?? "").includes("current-password")).forEach((el) => was_secret.add(el));
      // "Show" may put another input in the password's stead, with what stood in it, or an empty one while the rest of the form stays
      const come = inputs.filter((el) => !last_inputs.has(el));
      const only_plain = !come.some((el) => covered(el) || named_for_code(el));
      come.filter((el) => [...passwords_seen].some(([was, { value, at, beside }]) => (value === ""
        ? only_plain && kind_of(el) === "text" && value_of(el) === "" && at >= Math.min(scanned_at, Date.now() - SHOWN_MS) && !inputs.includes(was) && beside.every((x) => inputs.includes(x))
        : value_of(el).startsWith(value)))).forEach((el) => was_secret.add(el));
      const passwords = inputs.filter((el) => was_secret.has(el) && !is_box(el));
      codes = inputs.filter((el) => is_code(el, boxes));
      const waits = codes.filter((el) => !passwords.includes(el));
      const answers = all(SOLVED).map(value_of);
      const drawn = all("[class*='captcha' i],[id*='captcha' i]").filter((el, _, every) =>
        is_sizable(el) && seen(el) && !(el instanceof HTMLInputElement) && el.closest(".grecaptcha-badge") === null && !every.some((other) => other !== el && holds(other, el)));
      const captcha_solved = answers.some((x) => x !== "");
      captchas = captcha_solved ? [] : drawn;
      const needs: Scan["needs"] = [];
      group = null;
      for (const [kind, els] of [["sign-in", passwords], ["code", waits]] as const) {
        if (els.length > 0) {
          group ??= form_around(els);
          needs.push({ kind, rect: drawn_in(form_around(els)), all: all_drawn_in(form_around(els)) });
        }
      }
      captchas.map((el) => rect(el.getBoundingClientRect())).forEach((r) => needs.push({ kind: "captcha", rect: r, all: r }));
      group ??= captchas.at(0) ?? null;
      const text = window === top && needs.length === 0 && inputs.length === 0 ? document.body?.innerText ?? "" : "";
      if (text.length < 1500 && APPROVE.test(text)) {
        needs.push({ kind: "approval", rect: drawn_in(document.body), all: approval_in(document.body) });
      }
      const signs_in = needs.length > 0 ? undefined : inputs.find((el) => (kind_of(el) === "email" || (el.getAttribute("autocomplete") ?? "").includes("username")) && SIGN_IN.test([location.pathname, document.title, words_in(form_around([el]))].join(" / ")));
      const before = new Set(touch);
      const touched = all(TOUCH);
      const every = [...new Set([...[...all(FIELD), ...all(PRESS), ...touched, ...all("a *")].filter(seen), ...drawn.flatMap((el) => [...el.querySelectorAll("*")]), ...touched])];
      touch = every.slice(0, TOUCH_MOST);
      left_out = new Set(every.slice(TOUCH_MOST));
      touch.forEach((el) => before.has(el) || last_without.set(el, scanned_at));
      scanned_at = Date.now();
      look_took = 0;
      passwords.forEach((el) => passwords_seen.delete(el));
      passwords.forEach((el) => passwords_seen.set(el, { value: value_of(el), at: scanned_at, beside: inputs.filter((x) => !passwords.includes(x)) }));
      [...passwords_seen.keys()].slice(0, -PASSWORDS_KEPT).forEach((el) => passwords_seen.delete(el));
      last_inputs = new Set(inputs);
      // no picture need show that a field asks for something else, yet the user types on by a newer one
      const asked_at = Math.max(0, ...inputs.map(asks_since));
      const near = marked !== null && marked.isConnected && seen(marked) ? rect(marked.getBoundingClientRect()) : null;
      group ??= marked;
      const with_password = passwords.length > 0;
      return {
        url: location.href, origin: location.origin, title: document.title, status: performance.getEntriesByType("navigation").map((x) => (x as PerformanceNavigationTiming).responseStatus)[0] ?? 0, view: { w: innerWidth, h: innerHeight }, scroll: { x: Math.round(scrollX), y: Math.round(scrollY) }, captcha_solved, needs, form: signs_in === undefined ? null : all_drawn_in(form_around([signs_in])), asks: asking().map(({ ask }) => ask), reloaded: performance.getEntriesByType("navigation").some((x) => (x as PerformanceNavigationTiming).type === "reload"), marked: near, moved_at: Math.max(asked_at, moments.findLast((m) => m.goes_on)?.at ?? 0),
        loaded: document.readyState === "complete", busy: all("[aria-busy=true],[role=progressbar],progress").some(seen),
        hints: inputs.some((el) => ![null, "", label_of(el)].includes(el.getAttribute("placeholder"))),
        typed: all(FIELD).filter(is_users).map((el) => {
          const rich = el instanceof HTMLElement && el.isContentEditable;
          return { label: label_of(el), value: rich ? el.innerText : value_of(el), rect: rect(el.getBoundingClientRect()), readable: !covered(el), pieces: rich ? [el, ...el.querySelectorAll("*")].flatMap((x) => [...x.childNodes]).flatMap((x) => (x instanceof Text ? [x.data] : [])) : [] };
        }),
        fields: inputs.filter((el) => !(el instanceof HTMLSelectElement)).map((el): Field => {
          const [type, words] = [kind_of(el), el.getAttribute("autocomplete") ?? ""];
          const [secret, code] = [passwords.includes(el), codes.includes(el)];
          const fill = code ? "one-time-code" as const : secret ? words.includes("new-password") ? "new-password" as const : "current-password" as const : words.includes("username") || type === "email" || with_password ? "username" as const : null;
          const kind = secret ? "password" as const : type === "email" || type === "tel" || type === "number" ? type : "text" as const;
          return { key: key_of(el), kind, label: label_of(el), rect: rect(el.getBoundingClientRect()), focused: document.hasFocus() && active() === el, fill, secret: secret || code, one_letter: is_box(el), may_move_on: is_box(el) || (rows.has(el) && value_of(el) === ""), readable: !covered(el), value: value_of(el), by: typed_by.get(el) ?? null };
        }),
      };
    },

    draws: () => new Promise((done) => {
      requestAnimationFrame(() => done());
      setTimeout(done, UNDRAWN_MS);
    }),
    // Chrome says a wheel is done before the page's own places have moved, and a frame it began before then has the old ones
    scrolled: () => new Promise((done) => {
      const asked = performance.now();
      const drawn = (frame_began: number): void => {
        frame_began > asked ? done() : requestAnimationFrame(drawn);
      };
      requestAnimationFrame(drawn);
      setTimeout(done, UNDRAWN_MS);
    }),
    where_now: (seen_at, x, y, scroll) => {
      if (came_at > seen_at) {
        return null;
      }
      const [first = null, ...others] = could_show(seen_at, scroll).map((at) => stood_at(at, x, y));
      const to = others.every((other) => same_press(first, other)) ? first : null;
      const el = to === null || to.frame ? null : at_point(to);
      due = to === null || el === null ? null : { el, press: press_of(el), to };
      const kind = el === null || may_hide_root(el) ? "other" : kind_at(el);
      return to && { ...to, on_page: { x: to.x + scrollX, y: to.y + scrollY }, tapped: kind === "other" ? undefined : kind };
    },

    lets_by: (el, on) => {
      on ? letting_by.add(el) : letting_by.delete(el);
    },

    keeps_out: (ms) => {
      out_until = Date.now() + ms;
    },

    // what is still due never came here: something in the page around took it
    press_missed: () => {
      const missed = refused;
      [refused, due, out_until] = [false, null, 0];
      return missed;
    },

    // counted by Chrome, as a page can keep a key from every listener
    heard_key: () => !strayed && keys_down() !== keys_before,

    take_hover: () => {
      const was = hovered;
      hovered = false;
      return was;
    },

    watch: (ms) => {
      types("user");
      stills_caret();
      const runs = Date.now() < until;
      until = Date.now() + ms;
      runs || record();
    },

    mark: (x, y) => {
      let at = document.elementFromPoint(x, y);
      marked_at = at;
      while (at !== null && at !== document.body) {
        const { width, height } = at.getBoundingClientRect();
        if (width >= 240 && height >= 100) {
          break;
        }
        at = up(at);
      }
      marked = at;
      return at !== null;
    },

    show: () => {
      const [first] = all(FIELD).filter((el) => was_secret.has(el) || is_code(el, BOXES));
      (marked ?? first ?? group)?.scrollIntoView({ block: "center", behavior: "instant" });
    },

    center: (ask) => {
      const el = asking().find((one) => one.ask === ask)?.el;
      if (el === undefined) {
        return;
      }
      const wide = (x: Element): boolean => x.getBoundingClientRect().width > innerWidth;
      const parts = el === marked && marked_at?.isConnected === true ? [marked_at] : [...el.querySelectorAll("*")].filter((x) => is_sizable(x) && seen(x) && !wide(x)).toSorted((x, y) => area(y) - area(x));
      const to = wide(el) ? parts[0] ?? el : el;
      to.scrollIntoView({ block: "center", inline: wide(to) ? "start" : "center", behavior: "instant" });
    },

    grip: (node, in_captcha) => {
      const hit = node instanceof Element ? node : node.parentElement;
      if (hit === null) {
        return { drags: false, ground: 0 };
      }
      const { width, height } = hit.getBoundingClientRect();
      const things = things_from(hit);
      const drags = hit.closest(DRAGS) !== null || GRIP.test(getComputedStyle(hit).cursor) || things.some((el) => !PANS.test(getComputedStyle(el).touchAction)) || (in_captcha && Math.max(width, height) <= KNOB);
      return { drags, ground: things.length };
    },

    tapped_on: (node) => {
      [passed_field, came, passed] = [false, new Set(), new Set()];
      // by the time of a focusin the page may have moved the focus on, and it may let a
      // field be written in only while it has the focus
      for (const kind of ["focus", "focusin", "blur"]) {
        addEventListener(kind, passes, true);
        for (let root = node.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) {
          listened_in.add(root.host);
          root.addEventListener(kind, passes, true);
        }
      }
      return kind_at(node instanceof Element ? node : node.parentElement);
    },

    passed_field: () => passed_field || [...passed].some(is_for_words),

    passed: (k) => [...passed].filter(may_hide_root)[k],

    holds_field: (root) => all("*", root).some((el) => (is_written_in(el) || is_for_words(el)) && (is_tappable(el) || el.getClientRects().length === 0)),

    aim: (key) => {
      const el = field_of(key);
      if (!(el instanceof HTMLElement)) {
        return false;
      }
      let reached = active() === el;
      if (!reached) {
        const reaches = () => (reached = true);
        el.addEventListener("focus", reaches);
        el.focus({ preventScroll: true });
        el.removeEventListener("focus", reaches);
        if (active() !== el) {
          return reached;
        }
        if ((el instanceof HTMLInputElement && ["text", "password", "tel", "search", "url"].includes(el.type)) || el instanceof HTMLTextAreaElement) {
          el.setSelectionRange(el.value.length, el.value.length);
        }
      }
      return reached && document.hasFocus();
    },

    origin: () => self.origin,

    typed_in: (by, only) => {
      keys_before = keys_down();
      keeps_keys();
      types(by);
      watch_focus();
      const focus = active();
      const here = document.hasFocus() && focus?.matches("iframe,frame,object,embed") !== true;
      keys_for = !only ? "any" : here ? { el: focus } : "none";
      strayed = keys_for === "none";
      const el = focus ?? document.documentElement;
      if (!here) {
        return null;
      }
      const field = el.matches(FIELD);
      // the caret is at the place of a closed component when a field in it has the focus
      const caret = (el.getRootNode() as Document).getSelection();
      const inert = !is_written_in(el) && caret?.anchorNode?.childNodes[caret.anchorOffset] !== el;
      return { key: key_of(el), origin: self.origin, since: focused_at, asks_since: asks_since(el), rect: rect(el.getBoundingClientRect()), room: el instanceof HTMLInputElement ? el.maxLength - el.value.length : -1, field, inert, bare: focus === null, sends: el instanceof HTMLInputElement && el.form !== null };
    },

    type_in: (key, text) => {
      const el = active();
      if (!(el instanceof HTMLElement) || keys.get(el) !== key) {
        return false;
      }
      putting = true;
      try {
        return put_in(el, text, false) === "typed";
      } finally {
        putting = false;
      }
    },

    will_fill: (text) => {
      mon_gave.add(text);
      all(FIELD).filter((el) => takes_text(el) && is_users(el)).forEach((el) => users_had.set(label_of(el), value_of(el)));
      filling = { el: null, emptied: false };
    },

    filled: () => {
      const { el = null, emptied = false } = filling ?? {};
      filling = null;
      return el && { key: key_of(el), emptied };
    },

    field_of,

    mark_users: (given) => all(FIELD).filter((el) => given.includes(keys.get(el) ?? "")).forEach((el) => typed_by.set(el, "user")),

    fill: (key, origin, value, user) => {
      const el = all("input[type=password]").find((x) => keys.get(x) === key);
      if (location.origin !== origin || !(el instanceof HTMLInputElement) || !seen(el)) {
        return false;
      }
      const put = (into: HTMLInputElement, text: string): void => {
        into.value = text;
        into.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText" }));
        into.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const before = [...form_around([el]).querySelectorAll("input")].filter((x) => ["text", "email", "tel"].includes(x.type) && seen(x) && (x.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).at(-1);
      before !== undefined && user !== "" && put(before, user);
      el.focus();
      put(el, value);
      return true;
    },

    wipe: () => codes.forEach((el) => is_box(el) && (el.value = "")),

    secret: (el) => covered(el) || was_secret.has(el) || is_code(el, boxes),

    is_users,
  };
}
