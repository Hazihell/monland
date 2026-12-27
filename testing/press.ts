import type { BrowserContext, Page } from "playwright-core";

export type Spot = { x: number; y: number };

// sooner than this after another one, a press can be the second half of a
// double one, or be meant for what has just gone
export const APART_MS = 650;

// clicks what is at this spot, ms after the page's next click, or after its
// message goes or reads this. The page times it: a busy computer can't make it
// later than a pause of the app's
export async function click_after(page: Page, at: Spot, ms: number, when: "click" | "gone" | { reads: string }): Promise<() => Promise<void>> {
  const timed = await page.evaluateHandle(({ at, ms, when }) => ({
    clicked: new Promise<void>((done) => {
      const click = () => setTimeout(() => {
        document.elementFromPoint(at.x, at.y)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        done();
      }, ms);
      if (when === "click") {
        window.addEventListener("click", click, { capture: true, once: true });
        return;
      }
      const watch = new MutationObserver(() => {
        const message = document.querySelector("[data-slot=toast-title]")?.textContent;
        if (message === (when === "gone" ? undefined : when.reads)) {
          watch.disconnect();
          click();
        }
      });
      watch.observe(document, { subtree: true, childList: true, characterData: true });
    }),
  }), { at, ms, when });
  return () => timed.evaluate(({ clicked }) => clicked);
}

// the message that comes next stays until another takes its place, however slow
// the page: no timer of 3 s or more starts until the function it gives is called
export async function message_stays(page: Page): Promise<() => Promise<void>> {
  const kept = await page.evaluateHandle(() => {
    const later = window.setTimeout.bind(window);
    Object.assign(window, { setTimeout: (run: () => void, ms?: number) => (ms !== undefined && ms >= 3000 ? 0 : later(run, ms)) });
    return { later };
  });
  return () => kept.evaluate(({ later }) => { window.setTimeout = later; });
}

// every press from now on comes at one moment, as those of a double press do,
// however slow the computer, until the function it gives has come back
export async function double_press_lasts(page: Page): Promise<() => Promise<void>> {
  const held = await page.evaluateHandle((apart) => {
    const [at, now] = [performance.now(), performance.now.bind(performance)];
    const stamp = Object.getOwnPropertyDescriptor(Event.prototype, "timeStamp") ?? {};
    Object.defineProperty(Event.prototype, "timeStamp", { configurable: true, get: () => at });
    performance.now = () => at;
    return { over: async () => {
      Object.defineProperty(Event.prototype, "timeStamp", stamp);
      performance.now = now;
      await new Promise((ok) => setTimeout(ok, at + apart - now()));
    } };
  }, APART_MS);
  return () => held.evaluate(({ over }) => over());
}

// the first visit's intro stays until it is pressed, however slow the page: no
// timer of 3 s or more ever ends
export async function intro_stays(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
    const later = window.setTimeout.bind(window);
    Object.assign(window, { setTimeout: (run: () => void, ms?: number) => (ms !== undefined && ms >= 3000 ? 0 : later(run, ms)) });
  });
}
