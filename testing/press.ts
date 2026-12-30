import type { BrowserContext, Locator, Page } from "playwright-core";

export type Spot = { x: number; y: number };

// a press after this is one of its own: what the page has now is on the screen,
// and has been for longer than a double press takes
export async function rests(page: Page): Promise<void> {
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 650))));
}

// until the app takes a press on this, in an addon's page: it has looked at it
// where it now is, as it looks at every control there again and again, and for
// longer than a double press found it no other. On a slow page that is long
// after it is drawn
// grows: its width changes all the time, its place doesn't
export async function takes_press(what: Locator, grows = false): Promise<void> {
  await what.scrollIntoViewIfNeeded();
  const taken = await what.evaluate((el, grows) => new Promise<boolean>((done) => {
    const look = document.elementFromPoint.bind(document);
    const place = ({ left, top, width, height }: DOMRect) => [left, top, height, grows || width];
    const stands = (at: Element | null) => JSON.stringify([place(el.getBoundingClientRect()), el.getAttribute("data-press"), at !== null && (el.contains(at) || at.contains(el))]);
    let seen = { as: "", from: 0 };
    document.elementFromPoint = (x, y) => {
      const at = look(x, y);
      const { left, right, top, bottom } = el.getBoundingClientRect();
      if (x >= left && x <= right && y >= top && y <= bottom && stands(at) !== seen.as) {
        seen = { as: stands(at), from: performance.now() };
      }
      return at;
    };
    const wait = setInterval(() => {
      const taken = seen.as === stands(el) && performance.now() - seen.from > 650;
      if (taken || !el.isConnected) {
        clearInterval(wait);
        document.elementFromPoint = look;
        done(taken);
      }
    }, 50);
  }), grows);
  taken || await takes_press(what, grows);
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

// the page stands still for ms once this is so, before what made it so is
// drawn, as on a phone with much to do. It waits for an answer, so the
// computer has no more to do
export async function drawn_late(page: Page, ms: number, once: "moved" | "gone", what: string): Promise<void> {
  await page.route("**/drawn-late", async (route) => {
    await new Promise((ok) => setTimeout(ok, ms));
    await route.fulfill({ body: "" });
  });
  await page.evaluate(({ once, what }) => {
    const top = () => document.querySelector(what)?.getBoundingClientRect().top;
    const was = top();
    const watch = new MutationObserver(() => {
      if (once === "gone" ? top() === undefined : top() !== was) {
        watch.disconnect();
        const answer = new XMLHttpRequest();
        answer.open("GET", "/drawn-late", false);
        answer.send();
      }
    });
    watch.observe(document, { subtree: true, childList: true, attributes: true });
  }, { once, what });
}

// presses what is at this spot, or the first Yes well in view, ms after what
// this finds is seen to have gone; whether there was one
export async function press_once_gone(page: Page, what: string, on: Spot | "Yes", ms: number): Promise<() => Promise<boolean>> {
  const pressed = await page.evaluateHandle(({ what, on, ms }) => ({ at: new Promise<boolean>((done) => {
    const yes = () => {
      const at = [...document.querySelectorAll("[role=group] button")].filter((el) => el.textContent === "Yes").map((el) => el.getBoundingClientRect()).find(({ top, bottom }) => top > 150 && bottom < innerHeight - 150);
      return at === undefined ? undefined : { x: at.x + at.width / 2, y: at.y + at.height / 2 };
    };
    const watch = new MutationObserver(() => {
      if (document.querySelector(what) !== null) {
        return;
      }
      watch.disconnect();
      requestAnimationFrame(() => setTimeout(() => {
        const at = on === "Yes" ? yes() : on;
        at !== undefined && document.elementFromPoint(at.x, at.y)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: at.x, clientY: at.y }));
        done(at !== undefined);
      }, ms));
    });
    watch.observe(document, { subtree: true, childList: true });
  }) }), { what, on, ms });
  return () => pressed.evaluate(({ at }) => at);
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
  const held = await page.evaluateHandle(() => {
    const [at, now] = [performance.now(), performance.now.bind(performance)];
    const stamp = Object.getOwnPropertyDescriptor(Event.prototype, "timeStamp") ?? {};
    Object.defineProperty(Event.prototype, "timeStamp", { configurable: true, get: () => at });
    performance.now = () => at;
    return { over: () => {
      Object.defineProperty(Event.prototype, "timeStamp", stamp);
      performance.now = now;
    } };
  });
  return async () => {
    await held.evaluate(({ over }) => over());
    await rests(page);
  };
}

// the moment double_press_lasts holds is this much later from now on
export async function held_moment_goes_on(page: Page, ms: number): Promise<void> {
  await page.evaluate((ms) => {
    const at = performance.now() + ms;
    Object.defineProperty(Event.prototype, "timeStamp", { configurable: true, get: () => at });
    performance.now = () => at;
  }, ms);
}

// the first visit's intro stays until it is pressed, however slow the page: no
// timer of 3 s or more ever ends
export async function intro_stays(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
    const later = window.setTimeout.bind(window);
    Object.assign(window, { setTimeout: (run: () => void, ms?: number) => (ms !== undefined && ms >= 3000 ? 0 : later(run, ms)) });
  });
}

declare global {
  var said_held: { has: (text: string) => boolean; draw: () => void };
}

// what the server says to the pages opened from now on is held. heard: till
// something with this text is; drawn_with: presses this, and draws all that is
// held before anything the press left for later runs
export async function server_held(page: Page): Promise<{ heard: (text: string) => Promise<unknown>; drawn_with: (what: Locator) => Promise<void> }> {
  await page.addInitScript(() => {
    const held: Array<{ data: string; tell: () => void }> = [];
    let open = false;
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL) {
        super(url);
        let hear: ((ev: MessageEvent<string>) => void) | null = null;
        Object.defineProperty(this, "onmessage", { set: (to: typeof hear) => { hear = to; } });
        this.addEventListener("message", (ev: MessageEvent<string>) => (open ? hear?.(ev) : held.push({ data: ev.data, tell: () => hear?.(ev) })));
      }
    };
    globalThis.said_held = {
      has: (text) => held.some(({ data }) => data.includes(text)),
      draw: () => {
        open = true;
        const frame = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (draw) => {
          draw(performance.now());
          return 0;
        };
        held.splice(0).forEach(({ tell }) => tell());
        window.requestAnimationFrame = frame;
      },
    };
  });
  return {
    heard: (text) => page.waitForFunction((text) => said_held.has(text), text),
    drawn_with: (what) => what.evaluate((el: HTMLElement) => {
      el.click();
      said_held.draw();
    }),
  };
}

export async function look(page: Page, state: "visible" | "hidden"): Promise<void> {
  await page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { get: () => s, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

export async function drawn(page: Page): Promise<void> {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

// whether link name takes no press in the very moment that link comes is there
export async function dead_once_there(page: Page, comes: string, name: string): Promise<() => Promise<boolean>> {
  const got = await page.evaluateHandle((names) => {
    const [there, link] = names.map((words) => () => [...document.querySelectorAll("a")].find((a) => a.textContent.includes(words)));
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const watch = new MutationObserver(() => {
      const [it, other] = [there(), link()];
      if (it !== undefined && other !== undefined) {
        watch.disconnect();
        resolve(getComputedStyle(other).pointerEvents === "none");
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    return { promise };
  }, [comes, name]);
  return () => got.evaluate(({ promise }) => promise);
}
