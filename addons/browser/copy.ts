import { BY_USER, masked_all, masked } from "./secrets.ts";
import { alone, evaluated, frames_of, marked_typed, secrets_in, type Frame, type Tab } from "./tabs.ts";
import { WORLD, type Field, type Typed, type World } from "./world.ts";

type Copied = string | [name: string, attributes: Array<[string, string]>, inner: Copied[]];
type Part = { url: string; title: string; head: Copied[]; body: Copied; fields: Field[]; typed: Typed[] };

const RUN_MS = 3000;
const POLICY = "default-src 'none'; form-action 'none'";

function copied(world: World, by_user: string): Part {
  const LEFT_OUT = ["script", "style", "template", "noscript", "link", "meta", "iframe", "frame", "object", "embed", "base"];
  const NOT_COPIED = /^(on.*|value|checked|selected|style|srcdoc|srcset|nonce|http-equiv)$/i;
  const NAMES = ["type", "name", "id", "class", "placeholder", "aria-label", "autocomplete"];
  const INLINE = ["a", "abbr", "b", "bdi", "cite", "code", "data", "em", "font", "i", "label", "mark", "q", "s", "small", "span", "strong", "sub", "sup", "time", "u"];
  const VALUE_MOST = 2000;
  const FRAME_LEAST = 20;
  const { fields, typed } = world.scan();

  const attributes = (el: Element): Array<[string, string]> => [...el.attributes].filter(({ name, value }) => !NOT_COPIED.test(name) && value.length <= VALUE_MOST).map(({ name, value }) => [name, value]);
  const data = (root: ParentNode): Copied[] => [...root.querySelectorAll("script[type='application/ld+json']")].map((el) => ["script", [["type", "application/ld+json"]], [el.textContent]]);
  const nodes = (all: Iterable<Node>): Copied[] => [...all].flatMap(node);
  const node = (at: Node): Copied[] => {
    if (at instanceof Text) {
      return [at.data];
    }
    if (!(at instanceof Element) || LEFT_OUT.includes(at.localName) || (at instanceof HTMLInputElement && at.type === "hidden")) {
      return [];
    }
    const { display } = getComputedStyle(at);
    const option = at instanceof HTMLOptionElement || at instanceof HTMLOptGroupElement;
    if (!option && display !== "contents" && !at.checkVisibility()) {
      return [];
    }
    if (world.secret(at)) {
      return [[at.localName, attributes(at).filter(([name]) => NAMES.includes(name)), []]];
    }
    if (world.is_users(at)) {
      const named = attributes(at).filter(([name]) => NAMES.includes(name));
      return [at instanceof HTMLInputElement ? ["input", [...named, ["value", by_user]], []] : [at.localName, named, [by_user]]];
    }
    const own = attributes(at);
    (display === "inline") === (INLINE.includes(at.localName) || at.localName.includes("-")) || own.push(["style", display]);
    if (at instanceof HTMLInputElement) {
      at.type === "file" || own.push(["value", at.value]);
      at.checked && own.push(["checked", ""]);
      return [["input", own, []]];
    }
    at instanceof HTMLOptionElement && at.selected && own.push(["selected", ""]);
    const inner = at instanceof HTMLTextAreaElement ? [at.value]
      : at instanceof SVGElement ? []
      : nodes(at.shadowRoot?.childNodes ?? (at instanceof HTMLSlotElement ? at.assignedNodes({ flatten: true }) : at.childNodes));
    return [[at.localName, own, inner]];
  };

  const about = [...document.querySelectorAll("meta[property],meta[itemprop],meta[name=description]")].map((el): Copied => ["meta", attributes(el), []]);
  const empty = document.body === null || (window !== top && (innerWidth < FRAME_LEAST || innerHeight < FRAME_LEAST));
  return { url: location.href, title: document.title, head: [...about, ...data(document)], body: (empty ? undefined : node(document.body)[0]) ?? ["body", [], []], fields, typed };
}

function built(parts: Array<Omit<Part, "fields" | "typed">>, policy: string): void {
  const make = (one: Copied): Node => {
    if (typeof one === "string") {
      return document.createTextNode(one);
    }
    const [name, attributes, inner] = one;
    const el = document.createElement(name);
    for (const [key, value] of attributes) {
      try {
        key === "style" ? el.style.display = value : el.setAttribute(key, value);
      } catch {}
    }
    el.append(...inner.map(make));
    return el;
  };
  const [top, ...framed] = parts;
  const [meta, base] = [document.createElement("meta"), document.createElement("base")];
  [meta.httpEquiv, meta.content, base.href] = ["content-security-policy", policy, top.url];
  document.head.append(meta, base);
  document.title = top.title;
  document.head.append(...top.head.map(make));
  document.body.replaceWith(make(top.body));
  document.body.append(...framed.map(({ url, body }) => make(["section", [["data-frame", url]], typeof body === "string" ? [body] : body[2]])));
}

function strings(one: Copied, on: { text: (text: string) => string; value: (text: string) => string }): Copied {
  return typeof one === "string" ? on.text(one) : [one[0], one[1].map(([key, value]) => [key, on.value(value)]), one[2].map((x) => strings(x, on))];
}

function without_secrets(parts: Part[], secrets: string[]): Array<Omit<Part, "fields" | "typed">> {
  const [texts, values]: [string[], string[]] = [[], []];
  const each = (on: Parameters<typeof strings>[1]) => parts.map(({ url, title, head, body }) => ({ url: on.value(url), title: on.value(title), head: head.map((x) => strings(x, on)), body: strings(body, on) }));
  const put = (into: string[]) => (text: string) => (into.push(text), text);
  each({ text: put(texts), value: put(values) });
  const [clean_texts, clean_values] = [masked_all(texts, secrets).values(), masked_all(values, secrets).values()];
  return each({ text: () => clean_texts.next().value ?? "", value: () => clean_values.next().value ?? "" });
}

function nothing(value: unknown): boolean {
  return value === undefined || value === null || value === "" || (typeof value === "object" && Object.values(value).every(nothing));
}

function lacks(value: unknown): boolean {
  return value === 0 || (Array.isArray(value) && value.length === 0) || (typeof value === "object" && value !== null && Object.values(value).some(lacks));
}

function text_of(value: unknown): string {
  return typeof value === "string" ? value : Array.isArray(value) ? value.map((x: unknown) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n") : JSON.stringify(value) ?? "undefined";
}

function masked_in(value: unknown, secrets: string[]): unknown {
  const each = (x: unknown, on: (text: string) => string): unknown => {
    if (typeof x === "number") {
      const text = on(String(x));
      return text === String(x) ? x : text;
    }
    return typeof x === "string" ? on(x) : Array.isArray(x) ? x.map((y) => each(y, on))
      : typeof x === "object" && x !== null ? Object.fromEntries(Object.entries(x).map(([key, y]) => [on(key), each(y, on)])) : x;
  };
  const texts: string[] = [];
  each(value, (text) => (texts.push(text), text));
  const clean = masked_all(texts, secrets).values();
  return each(value, () => clean.next().value ?? "");
}

export type Asked = { text: string; value: unknown; fail: boolean; found: "all" | "some" | "nothing"; of: string };

export async function asked(tab: Tab, script: string): Promise<Asked> {
  const frames = frames_of(tab).sort((a, b) => Number(b.id === tab.target) - Number(a.id === tab.target));
  const copy = async (frame: Frame): Promise<Part> => {
    const part: unknown = JSON.parse(String(await evaluated(frame, "JSON.stringify((" + copied.toString() + ")(" + WORLD + "," + JSON.stringify(BY_USER) + "))")));
    return await marked_typed(frame, part as Part) ? await copy(frame) : part as Part;
  };
  const parts = (await Promise.all(frames.map((frame) => copy(frame).catch(() => null)))).filter((part) => part !== null);
  if (parts.length === 0) {
    return { text: "", value: null, fail: false, found: "nothing", of: "" };
  }
  const secrets = parts.flatMap(secrets_in);
  const clean = JSON.stringify(without_secrets(parts, secrets));
  return await alone(async (run) => {
    await run("(" + built.toString() + ")(" + clean + "," + JSON.stringify(POLICY) + ")", RUN_MS);
    try {
      const value = await run(script, RUN_MS);
      return { text: masked(text_of(value), secrets), value: masked_in(value ?? null, secrets), fail: false, found: nothing(value) ? "nothing" : lacks(value) ? "some" : "all", of: clean };
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      return { text: why === "Execution was terminated" ? "The script took over " + RUN_MS / 1e3 + " s and was stopped." : masked(why, secrets), value: null, fail: true, found: /^TypeError/.test(why) ? "nothing" : "all", of: clean };
    }
  });
}
