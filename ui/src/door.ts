import { RETRY } from "../../protocol/app.ts";
import { colors_apply, colors_read } from "./colors.ts";

// a tap this soon after the page came under the finger was meant for
// what was there before it
const STILL = 1000;
// a code that ends this near its time ran out by itself
const NEAR = 10 * 1000;
// a page loaded again ends the code of the one before, which is still
// there for a moment and must not go anywhere itself
const LEAVING = 1000;
// once a tab: a second time is another tab of this browser, or one that keeps
// no cookies, and would go on forever
const AGAIN = "monland.auth.again";

let since = performance.now();

function stirred(): void {
  since = performance.now();
}

// a browser that keeps nothing refuses the storage itself
function stored<T>(does: () => T, none: T): T {
  try {
    return does();
  } catch {
    return none;
  }
}

function go(to: string): void {
  const url = URL.parse(to, location.origin);
  if (url !== null && url.origin === location.origin) {
    location.replace(url);
  }
}

function pressed(ev: MouseEvent): void {
  const button = ev.target instanceof Element ? ev.target.closest<HTMLButtonElement>("[data-pick]") : null;
  const pick = button?.form?.elements.namedItem("pick");
  if (button?.form && pick instanceof HTMLInputElement && performance.now() - since >= STILL) {
    since = Infinity;
    pick.value = button.dataset.pick ?? "";
    button.form.submit();
  }
}

function wait(to: string, life: number): void {
  const ends = performance.now() + life;
  const again = () => go("/auth?to=" + encodeURIComponent(to));
  const over = () => {
    if (performance.now() >= ends && document.visibilityState === "visible") {
      stored(() => sessionStorage.removeItem(AGAIN), undefined);
      again();
    }
  };
  setTimeout(over, life);
  document.addEventListener("visibilitychange", over);
  const early = () => {
    if (stored(() => sessionStorage.getItem(AGAIN), "1") === null && stored(() => (sessionStorage.setItem(AGAIN, "1"), true), false)) {
      again();
      return;
    }
    const button = document.getElementById("again");
    document.getElementById("comes")?.setAttribute("hidden", "");
    button?.removeAttribute("hidden");
    button?.addEventListener("click", again);
  };
  const ask = async (): Promise<void> => {
    // or Chrome has a second tab wait for this one's answer, and share it
    const status = await fetch("/api/wait", { cache: "no-store" }).then((res) => res.status, () => null);
    if (status === 200) {
      stored(() => sessionStorage.removeItem(AGAIN), undefined);
      go(to);
    } else if (status === 410) {
      ends - performance.now() > NEAR && setTimeout(early, LEAVING);
    } else {
      setTimeout(() => void ask(), status === 408 ? 0 : RETRY);
    }
  };
  void ask();
}

stored(() => colors_apply(colors_read()), undefined);
for (const [on, what] of [[window, "focus"], [window, "pageshow"], [document, "visibilitychange"], [document, "prerenderingchange"]] as const) {
  on.addEventListener(what, stirred);
}
document.addEventListener("click", pressed);
document.addEventListener("DOMContentLoaded", () => {
  stirred();
  const { wait: life, to } = document.querySelector("main")?.dataset ?? {};
  if (life !== undefined && to !== undefined) {
    wait(to, Number(life));
  }
});
const worker = navigator.serviceWorker as ServiceWorkerContainer | undefined;
worker?.addEventListener("message", (ev: MessageEvent<{ go?: unknown } | null>) => typeof ev.data?.go === "string" && go(ev.data.go));
worker?.startMessages();
