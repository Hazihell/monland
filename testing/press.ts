import type { BrowserContext, Locator, Page } from "playwright-core";
import { until } from "./rig.ts";

export type Spot = { x: number; y: number };

export async function works_and_stands_still(button: Locator, before = async () => {}): Promise<void> {
  await until("it works and stands still", async () => {
    await before();
    const was = await button.boundingBox();
    await Bun.sleep(100);
    return await button.isEnabled() && Bun.deepEquals(await button.boundingBox(), was);
  });
}

// before a tap or click of Playwright's own, which else scrolls the chat just
// before it: a card that has just moved takes none
export async function in_place(button: Locator): Promise<void> {
  await works_and_stands_still(button, () => button.scrollIntoViewIfNeeded());
}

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

// a pause after something moved or changed lasts, however slow the computer,
// until the function it gives is called: no timer of 0.6 s starts before
export async function pause_lasts(page: Page): Promise<() => Promise<void>> {
  const held = await page.evaluateHandle(() => {
    const later = window.setTimeout.bind(window);
    const waiting: Array<() => void> = [];
    Object.assign(window, { setTimeout: (run: () => void, ms?: number) => (ms === 600 ? -waiting.push(run) : later(run, ms)) });
    return { goes_on: () => {
      window.setTimeout = later;
      waiting.forEach((run) => later(run, 600));
    } };
  });
  return () => held.evaluate(({ goes_on }) => goes_on());
}

// the first visit's intro stays until it is pressed, however slow the page: no
// timer of 3 s or more ever ends
export async function intro_stays(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
    const later = window.setTimeout.bind(window);
    Object.assign(window, { setTimeout: (run: () => void, ms?: number) => (ms !== undefined && ms >= 3000 ? 0 : later(run, ms)) });
  });
}
