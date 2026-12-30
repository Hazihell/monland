import type { Locator, Page } from "playwright-core";

// how far what stands last in the chat is from the view's end, as a frame paints it.
// scrollHeight counts what the list adds under it for a frame too, which no one sees
export async function off_end(view: Locator): Promise<number> {
  return await view.evaluate((el) => new Promise<number>((r) => requestAnimationFrame(() => new ResizeObserver((_, once) => {
    once.disconnect();
    const last = [...el.querySelectorAll("*")].findLast((x) => x.childElementCount === 0 && x.clientWidth > 0);
    r(Math.abs((last?.getBoundingClientRect().bottom ?? Infinity) - el.getBoundingClientRect().bottom));
  }).observe(el))));
}

// for a failure to show: each wheel, touch and key, and each frame the chat's place changed in
export async function path_of(view: Locator): Promise<() => Promise<string>> {
  const seen = await view.evaluateHandle((el) => {
    const all: string[] = [];
    const from = performance.now();
    const note = (what: string) => all.push(Math.round(performance.now() - from) + " ms " + what);
    for (const type of ["wheel", "touchstart", "touchend", "keydown"]) {
      window.addEventListener(type, () => note(type), { capture: true, passive: true });
    }
    let was = "";
    const tick = () => {
      const now = "top " + Math.round(el.scrollTop) + " of " + (el.scrollHeight - el.clientHeight) + ", view " + el.clientHeight;
      now === was || note(now);
      was = now;
      requestAnimationFrame(tick);
    };
    tick();
    return all;
  });
  return async () => "the chat's path: " + (await seen.jsonValue()).join("; ");
}

export async function hold_frames(page: Page): Promise<() => Promise<void>> {
  const held = await page.evaluateHandle(() => {
    const frame = window.requestAnimationFrame.bind(window);
    const kept: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (then) => -kept.push(then);
    return { go: () => {
      window.requestAnimationFrame = frame;
      kept.forEach((then) => frame(then));
    } };
  });
  return () => held.evaluate(({ go }) => go());
}

// for a step that must be done before a wait of the page's is over, however slow the computer is
export async function hold_timers(page: Page): Promise<() => Promise<void>> {
  const held = await page.evaluateHandle(() => {
    const timer = window.setTimeout.bind(window);
    const kept: Array<() => void> = [];
    window.setTimeout = ((then: () => void, ms?: number) => -kept.push(() => timer(then, ms))) as typeof window.setTimeout;
    return { go: () => {
      window.setTimeout = timer;
      kept.forEach((start) => start());
    } };
  });
  return () => held.evaluate(({ go }) => go());
}
