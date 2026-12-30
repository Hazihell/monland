// Outside the app, so nothing that runs in the app can press their buttons.
// Their style and script are under /auth/, which the service worker never answers.

import { encode } from "uqr";
import { LOOP } from "../../lib/mark.ts";
import files from "../../ui/dist/files.ts";
import { Agent } from "./agent.ts";
import type { Ask } from "./requests.ts";

class Html {
  constructor(readonly text: string) {}
}

function escaped(text: string): string {
  return text.replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
}

function html(parts: TemplateStringsArray, ...given: Array<string | number | Html | Html[]>): Html {
  const text = (x: string | number | Html) => (x instanceof Html ? x.text : escaped(String(x)));
  return new Html(parts.map((part, k) => part + (k < given.length ? [given[k]].flat().map(text).join("") : "")).join(""));
}

const NONE = html``;

function built(end: string): string {
  return Object.keys(files).find((name) => name.startsWith("/auth/") && name.endsWith(end)) ?? "";
}

const [STYLE, SCRIPT] = [built(".css"), built(".js")];

const LOGO = html`<svg class="logo" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="25" fill="#6e56f8"/><path d="${LOOP}" transform="translate(13.6 13.6) scale(0.575)" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function icon(path: string): Html {
  return html`<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${path}"/></svg>`;
}

const CARET = icon("M184.49,136.49l-80,80a12,12,0,0,1-17-17L159,128,87.51,56.49a12,12,0,1,1,17-17l80,80A12,12,0,0,1,184.49,136.49Z");
const DESKTOP = icon("M208,40H48A24,24,0,0,0,24,64V176a24,24,0,0,0,24,24h72v16H96a8,8,0,0,0,0,16h64a8,8,0,0,0,0-16H136V200h72a24,24,0,0,0,24-24V64A24,24,0,0,0,208,40ZM48,56H208a8,8,0,0,1,8,8v80H40V64A8,8,0,0,1,48,56ZM208,184H48a8,8,0,0,1-8-8V160H216v16A8,8,0,0,1,208,184Z");
const PHONE = icon("M176,16H80A24,24,0,0,0,56,40V216a24,24,0,0,0,24,24h96a24,24,0,0,0,24-24V40A24,24,0,0,0,176,16ZM72,64H184V192H72Zm8-32h96a8,8,0,0,1,8,8v8H72V40A8,8,0,0,1,80,32Zm96,192H80a8,8,0,0,1-8-8v-8H184v8A8,8,0,0,1,176,224Z");
const TERMINAL = icon("M128,128a8,8,0,0,1-3,6.25l-40,32a8,8,0,1,1-10-12.5L107.19,128,75,102.25a8,8,0,1,1,10-12.5l40,32A8,8,0,0,1,128,128Zm48,24H136a8,8,0,0,0,0,16h40a8,8,0,0,0,0-16Zm56-96V200a16,16,0,0,1-16,16H40a16,16,0,0,1-16-16V56A16,16,0,0,1,40,40H216A16,16,0,0,1,232,56ZM216,200V56H40V200H216Z");
const WARNING = icon("M236.8,188.09,149.35,36.22h0a24.76,24.76,0,0,0-42.7,0L19.2,188.09a23.51,23.51,0,0,0,0,23.72A24.35,24.35,0,0,0,40.55,224h174.9a24.35,24.35,0,0,0,21.33-12.19A23.51,23.51,0,0,0,236.8,188.09ZM120,104a8,8,0,0,1,16,0v40a8,8,0,0,1-16,0Zm8,88a12,12,0,1,1,12-12A12,12,0,0,1,128,192Z");

type Parts = { title: string; body: Html; side?: Html; way?: Html; data?: Html };

function page({ title, body, side, way, data = NONE }: Parts): string {
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#f4f3ef" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#08080a" media="(prefers-color-scheme: dark)"><title>${title} · Monland</title><link rel="stylesheet" href="${STYLE}"><script src="${SCRIPT}"></script></head><body><div class="aurora" data-at="team"><i></i><i></i><i></i></div><main${side === undefined ? NONE : html` class="wide"`}${data}><div class="body">${LOGO}<h1>${title}</h1>${body}</div>${side === undefined ? NONE : html`<div class="side">${side}</div>`}${way === undefined ? NONE : html`<nav>${way}</nav>`}</main></body></html>`.text;
}

function link(to: string, text: string): Html {
  return html`<a class="way" href="${to}">${text}${CARET}</a>`;
}

const BACK = link("/", "Back to Monland");

function button(to: string, text: string): Html {
  return html`<a class="button" href="${to}">${text}</a>`;
}

function err(text: Html | null): Html {
  return text === null ? NONE : html`<p class="err" role="alert">${text}</p>`;
}

const FIELD = html`<input name="code" inputmode="numeric" autocomplete="one-time-code" autofocus aria-label="Sign-in code" placeholder="6-digit code">`;

function square(of: string): Html {
  const { data, size } = encode(of, { ecc: "M", border: 2 });
  const dots = data.flatMap((row, y) => row.flatMap((on, x) => (on ? ["M" + x + " " + y + "h1v1h-1z"] : []))).join("");
  return html`<div class="square"><svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="Square code"><path d="${dots}" fill="#000"/></svg></div>`;
}

function spaced(code: string): string {
  return code.slice(0, 3) + " " + code.slice(3);
}

function asked(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60e3);
  return "Asked " + (minutes < 1 ? "just now" : minutes === 1 ? "1 minute ago" : minutes + " minutes ago");
}

function warn(text: string): Html {
  return html`<div class="warn">${WARNING}<span>${text}</span></div>`;
}

const CARE = html`<p class="small">Only for a screen in front of you. It will read your chats and run commands on your computers, as you. A mon never needs this.</p>`;

function to_query(to: string): string {
  return to === "/" ? "" : "to=" + encodeURIComponent(to);
}

export namespace Pages {

  export function sign_in({ code, to, life, link: opens }: { code: string; to: string; life: number; link: string | null }): string {
    return page({
      title: "Sign in",
      data: html` data-wait="${life}" data-to="${to}"`,
      body: html`<p>A phone or computer that is already signed in to Monland can let this one in.</p><h2>Type this code there</h2><p>In Settings, Add a device.</p><div class="code">${spaced(code)}</div><p class="small" id="comes">A new code comes by itself every 5 minutes.</p><button id="again" type="button" hidden>Show a new code</button>`,
      side: opens === null ? undefined : html`<h2>Or scan it</h2><p class="by">Point a signed-in phone's camera at this.</p>${square(opens)}`,
      way: link("/auth?" + ["way=terminal", to_query(to)].filter((q) => q !== "").join("&"), "Nothing else is signed in"),
    });
  }

  export function terminal({ to, why, other }: { to: string; why: "wrong" | "gone" | null; other: boolean }): string {
    const run = html`<code>monland serve login</code>`;
    return page({
      title: "Sign in",
      body: html`<p>This Monland server is private. Run&nbsp;${run} on the computer it runs on, and type the code it prints here.</p>${err(why === null ? null : why === "wrong" ? html`That code didn't sign in. Check the code ${run} printed, or run it again for a new one.` : html`5 wrong codes: this sign-in code works no more. Run ${run} again for a new one.`)}<form method="post" action="/auth"><input type="hidden" name="to" value="${to}">${FIELD}<button type="submit">Sign in</button></form>`,
      way: other ? link("/auth" + (to === "/" ? "" : "?" + to_query(to)), "Use a signed-in phone or computer") : undefined,
    });
  }

  export function question(r: Ask, { key, typed, strange }: { key: string; typed: boolean; strange: boolean }): string {
    const browser = r.kind === "browser";
    const pick = (value: string, text: string, look = "") => html`<button type="button" class="${look}" data-pick="${value}">${text}</button>`;
    return page({
      title: !browser ? "Let this computer in?" : typed ? "Let this one in?" : "Let this browser in?",
      body: html`<div class="who">${!browser ? TERMINAL : Agent.handheld(r.what) ? PHONE : DESKTOP}<div><b>${Agent.called(r.what)}</b><span>${asked(r.at)}</span></div></div>${
        browser && r.here ? warn("It is on the computer Monland runs on. Your mons have a browser there too, and once theirs is in, it can let others in. Go on only if you opened this page yourself.") : NONE}${
        browser ? html`<p>Its address bar must say <b class="address">${r.host}</b></p>` : html`<p>Your mons will run commands on it. It can't let others in.</p>`}${
        browser && strange ? warn("You have never used Monland at this address. If you don't know it, someone may be trying to get in.") : NONE}<form method="post" action="/auth" id="question"><input type="hidden" name="request" value="${r.id}"><input type="hidden" name="key" value="${key}"><input type="hidden" name="pick" value="">${
        typed ? [pick(r.code, "Let it in"), pick("", "No", "plain")]
        : [html`<p class="tap">${browser ? "Tap the code that screen shows:" : "Tap the code its terminal shows:"}</p>`, ...[r.code, ...r.others].sort().map((code) => pick(code, spaced(code), "plain digits")), pick("", "None of these", "plain")]}</form>${browser ? CARE : NONE}`,
    });
  }

  export function let_in(r: Ask): string {
    return page({
      title: "It's in",
      body: html`<p>${Agent.called(r.what)} is signed in now. ${r.kind === "browser" ? "Its page opens by itself." : "Its terminal goes on by itself."}</p>${button("/", "Back to Monland")}`,
      way: link("/settings", "See all that is signed in"),
    });
  }

  export function not_let_in(r: Ask): string {
    return page({
      title: "It's not in",
      body: html`<p>${Agent.called(r.what)} was not let in, and its code is over. ${r.kind === "browser" ? "Its screen shows a new one by itself." : "In its terminal, run the command again for a new one."}</p>${button("/auth", "Add a device")}`,
      way: BACK,
    });
  }

  export function ran_out(): string {
    return page({
      title: "This code ran out",
      body: html`<p>It was used already, or its time is over. A screen shows a new one by itself. In a terminal, run the command again.</p>${button("/auth", "Add a device")}`,
      way: BACK,
    });
  }

  export function add({ key, https, why }: { key: string; https: string | null; why: string | null }): string {
    return page({
      title: "Add a device",
      body: html`<p>Open Monland on the new phone or computer. It shows a code: type it here.</p>${err(why === null ? null : html`${why}`)}<form method="post" action="/auth"><input type="hidden" name="key" value="${key}">${FIELD}<button type="submit">Go on</button></form>${https === null ? NONE : html`<p class="narrow">Or point this phone's camera at the square code on the new screen.</p><p class="small">A computer for your mons to work on? Run <code class="long">monland device ${https}</code> on it. It shows a code too.</p>`}`,
      side: https === null
        ? html`<h2>A phone can't open it yet</h2><p>This Monland has no https address. Put Tailscale on this computer and on the phone, then ask a mon to set up Tailscale Serve for Monland.</p><p>Open the new address here once, and come back to this page there.</p>`
        : html`<h2>Not open there yet?</h2><p>Scan this with the new one, or open <b class="address">${new URL(https).host}</b></p>${square(https + "/auth")}`,
      way: BACK,
    });
  }

  export function not_signed_in(agent: string): string {
    const iphone = agent.endsWith(" on iPhone");
    return page({
      title: "Not signed in here",
      body: html`<p>This browser isn't signed in, so it can't let others in.${iphone ? " On an iPhone the camera opens the browser, and Monland on your Home Screen has its own sign-in." : ""}</p><p>${iphone ? "Open Monland from your Home Screen" : "Open Monland where you are signed in"}. In Settings, Add a device, type the 6 digits that the new screen shows.</p>`,
      way: link("/auth", "Sign in this browser instead"),
    });
  }

  export function not_from({ address, https, there }: { address: string; https: string | null; there: string }): string {
    return page({
      title: "Not from this address",
      body: html`<p>Others can be let in only from an address that starts with https, or from a browser on Monland's own computer. This one is <b class="address">${address}</b></p>${https === null
        ? html`<p>This Monland has no https address. Put Tailscale on its computer and on this one, then ask a mon to set up Tailscale Serve for Monland.</p>`
        : html`<p>Open Monland at <b class="address">${https}</b> and try again there.</p>${button(https + there, "Open it there")}`}`,
      way: BACK,
    });
  }

}
