import { masked } from "./secrets.ts";
import { evaluated, frames_of, look, secrets_in, top_of, type Frame, type Look, type Owner } from "./tabs.ts";

export type Shown = { seen: Look; top: Frame | undefined; text: string };

const READY_MS = 5000;
const MOVES_MS = 1500;
const CALM_MS = 150;
const LOOKS_MS = 40;
const MOST = 600;

function said(): string {
  const inner = (root: ParentNode): string => [...root.querySelectorAll("*")].flatMap((el) => (el.shadowRoot === null ? [] : [...[...el.shadowRoot.children].map((x) => (x instanceof HTMLElement ? x.innerText : "")), inner(el.shadowRoot)])).join("\n");
  return document.body === null ? "" : document.body.innerText + "\n" + inner(document);
}

export async function shown({ tab }: Owner): Promise<Shown | null> {
  const seen = tab === null ? null : await look(tab);
  if (tab === null || seen === null) {
    return null;
  }
  const texts = await Promise.all(frames_of(tab).map((frame) => evaluated(frame, "(" + said.toString() + ")()").then(String, () => "")));
  return { seen, top: top_of(tab), text: texts.join("\n") };
}

// the page once it stands still, waited for longer while nothing on it is new
export async function after(owner: Owner, before: Shown | null, wait: number): Promise<Shown | null> {
  const began = Date.now();
  let [now, since]: [Shown | null, number] = [null, began];
  for (;;) {
    const next = await shown(owner);
    since = next?.text === now?.text && next?.top === now?.top ? since : Date.now();
    now = next;
    const took = Date.now() - began;
    const [left, moved] = [now?.top !== before?.top, now?.text !== before?.text];
    if (took > READY_MS || (now?.seen.ready === true && (left || took > MOVES_MS || (Date.now() - since >= CALM_MS && (moved || took >= wait))))) {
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

export function news(before: Shown | null, now: Shown): { came: string; went: number } {
  const secrets = [before, now].flatMap((x) => (x === null ? [] : secrets_in(x.seen)));
  const [had, has] = [before?.text ?? "", now.text].map((text) => lines_of(masked(text, secrets)));
  const came = not_in(had, has).join("\n");
  return { came: came.length > MOST ? came.slice(0, MOST) + "…" : came, went: not_in(has, had).length };
}
