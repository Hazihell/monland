import type { CalledOut, ToAddon } from "../../protocol/addon.ts";
import { Late } from "./cdp.ts";
import { asked } from "./copy.ts";
import { masked } from "./secrets.ts";
import { CAPTCHA, close, evaluated, go, look, new_tab, passing, secrets_in, settled, top_of, type Look, type Owner, type Tab } from "./tabs.ts";
import { ANSWERS_MS, address, filled, started } from "./tools.ts";

type Call = Extract<ToAddon, { $: "call" }>;

const AT_ONCE = 3;
const LOOKS_MS = 250;
const VALUE_MOST = 2 ** 20;
// a page with a captcha and more text than this has it for a form of its own
const CHECK_MOST = 1500;
const DRAWN_MS = 1500;

// what Chrome shows for an answer with no body, or for none
const NO_PAGE = "chrome-error:";

const LATE_EXIT = 3;
const REFUSED_EXIT = 10;
const SCRIPT_EXIT = 11;

// 202 and 405 are what some shields give with a check of theirs
const REFUSALS = [202, 401, 403, 405, 406, 418, 429, 451, 503, 999];

class Failed extends Error {
  constructor(why: string, readonly exit?: number) {
    super(why);
  }
}

const VISITS = new Map<string, AbortController>();

export function cancelled(id: string): void {
  VISITS.get(id)?.abort();
}

export async function visited({ id, input, mon }: Call, until: number): Promise<CalledOut> {
  const [cancel, refusal] = [new AbortController(), { why: "" }];
  const over = AbortSignal.any([cancel.signal, AbortSignal.timeout(Math.max(0, until - Date.now()))]);
  VISITS.set(id, cancel);
  const visit = (async () => {
    try {
      const to = address(String(input.url).trim());
      while ([...VISITS.keys()].indexOf(id) >= AT_ONCE) {
        over.throwIfAborted();
        await Bun.sleep(LOOKS_MS);
      }
      over.throwIfAborted();
      return await passing(mon, (owner) => read(owner, to, String(input.script), until, over, refusal));
    } finally {
      VISITS.delete(id);
    }
  })();
  const { promise: late, reject } = Promise.withResolvers<never>();
  over.addEventListener("abort", () => reject(refusal.why === "" ? new Failed("The page took too long.", LATE_EXIT) : new Failed(refusal.why, REFUSED_EXIT)));
  try {
    return { text: await Promise.race([visit, late]), fail: false };
  } catch (err) {
    return { text: masked(err instanceof Error ? err.message : String(err)), fail: true, ...(err instanceof Failed && err.exit !== undefined ? { exit: err.exit } : {}) };
  }
}

async function read(owner: Owner, to: string, script: string, until: number, over: AbortSignal, refusal: { why: string }): Promise<string> {
  over.addEventListener("abort", () => owner.tabs.forEach((tab) => void close(tab).catch(() => {})));
  await started(owner);
  over.throwIfAborted();
  await new_tab(owner, "about:blank");
  // a Chrome without a window can crash as it leaves a page this new
  await settled(owner);
  over.throwIfAborted();
  await go(owner, to).catch((err: unknown) => {
    if (!(err instanceof Late)) {
      throw new Error("The page didn't open: " + (err instanceof Error ? err.message : String(err)), { cause: err });
    }
  });
  for (;; await Bun.sleep(LOOKS_MS)) {
    over.throwIfAborted();
    const { tab } = owner;
    const seen = await settled(owner);
    if (tab === null) {
      throw new Error("The page closed itself.");
    }
    if (seen === null || seen.url === "about:blank") {
      continue;
    }
    if (seen.url.startsWith(NO_PAGE) && seen.status === 0) {
      throw new Error("The page didn't open.");
    }
    refusal.why = await barred(tab, seen);
    if (REFUSALS.includes(seen.status) && !await goes_on(tab)) {
      throw new Failed(refusal.why, REFUSED_EXIT);
    }
    if (refusal.why !== "") {
      continue;
    }
    const page = await filled(owner, script, until);
    const same_page = page?.seen.came_at === seen.came_at;
    if (page === null || !same_page) {
      continue;
    }
    // a page's code may draw its captcha a moment after it has loaded
    if (page.got.found === "all" && await little_on(tab) && await goes_on(tab)) {
      await Bun.sleep(Math.max(0, Math.min(DRAWN_MS, until - Date.now() - ANSWERS_MS)));
    }
    const now = await look(tab);
    if (now?.came_at !== seen.came_at) {
      continue;
    }
    refusal.why = await barred(tab, now);
    if (refusal.why !== "") {
      continue;
    }
    const { got, seen: { url, title, status, fields } } = page;
    if (got.fail) {
      throw new Failed(got.text, SCRIPT_EXIT);
    }
    const secrets = secrets_in({ fields });
    const text = JSON.stringify({ url: url.startsWith(NO_PAGE) ? to : masked(url, secrets), title: masked(title, secrets), status, value: got.value });
    if (text.length > VALUE_MOST) {
      throw new Failed("The script gave " + text.length + " characters, and the most is " + VALUE_MOST + ": return less.", SCRIPT_EXIT);
    }
    return text;
  }
}

async function barred(tab: Tab, { status, captchas }: Look): Promise<string> {
  const check = captchas.length > 0 && await little_on(tab);
  return [...(REFUSALS.includes(status) ? ["The site refused this page (status " + status + ")."] : []), ...(check ? ["The site asks for a captcha."] : [])].join(" ");
}

async function little_on(tab: Tab): Promise<boolean> {
  const { value } = await asked(tab, "document.querySelectorAll('[data-frame]').forEach((x) => " + CAPTCHA + ".test(x.dataset.frame) && x.remove()); document.body.textContent.replace(/\\s+/g, ' ').length");
  return Number(value) < CHECK_MOST;
}

async function goes_on(tab: Tab): Promise<boolean> {
  const frame = top_of(tab);
  return frame !== undefined && await evaluated(frame, "document.querySelector('script,iframe,meta[http-equiv=refresh i]') !== null || performance.getEntriesByType('resource').some((x) => x.initiatorType === 'script')").catch(() => true) === true;
}
