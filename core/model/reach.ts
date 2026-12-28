// Reach
// =====
// A call that got no answer, or lost one midway, while its AI service can't
// be reached waits for the connection and goes on by itself. Whether it's
// the connection is the service's to tell: any answer of its host is one,
// so a refused key, a bad request or a busy service never waits here.

import type { Vendor } from "../../lib/pick.ts";
import { err_code } from "../../lib/err.ts";
import { DeviceTools } from "../devices/devices.ts";
import { Anthropic } from "./anthropic.ts";
import { ChatGPT } from "./chatgpt.ts";
import type { Limit } from "./limit.ts";
import { OpenAI } from "./openai.ts";

const SERVICE: Record<Vendor, string> = {
  "claude-api" : Anthropic.api.url,
  "claude-sub" : Anthropic.api.url,
  "openai-api" : OpenAI.api.url,
  "openai-sub" : ChatGPT.api.url,
};

const EVERY  = 5e3;
const ANSWER = 10e3;

// how many calls in a row may lose their connection to a service that can
// be reached
const CUTS = 3;

// a certificate refused: a host answered, and waiting won't change it
const CERTIFICATE = /CERT|SIGNATURE/;

export namespace Reach {

  // up: the service could be reached all along; back: the call waited till
  // it could; fall: it can't, but a fallback's can
  export async function wait(l: Limit, acted: boolean): Promise<"up" | "back" | "fall"> {
    const { vendor, fallback, falls } = l.ask;
    if (l.out === null && await reached(vendor, l.signal)) {
      return "up";
    }
    const others = fallback === true && !acted ? [...new Set(falls.map((f) => f.vendor))].filter((v) => v !== vendor) : [];
    if ((await Promise.all(others.map((v) => reached(v, l.signal)))).includes(true)) {
      return "fall";
    }
    await watch(l);
    return "back";
  }

  // the wait told as it begins and ends, one at a time for a call
  export function watch(l: Limit): Promise<void> {
    l.out ??= waited(l).finally(() => (l.out = null));
    return l.out;
  }

  // whether a turn a provider's own program gave up on, having asked again
  // itself, is to go on
  export async function goes_on(l: Limit, acted: boolean): Promise<boolean> {
    const got = await wait(l, acted);
    l.cuts = got === "up" ? l.cuts + 1 : 0;
    return got !== "fall" && l.cuts <= CUTS;
  }

  async function waited(l: Limit): Promise<void> {
    if (await reached(l.ask.vendor, l.signal) || l.signal.aborted) {
      return;
    }
    l.on({ $: "Offline", vendor: l.ask.vendor });
    do {
      await DeviceTools.nap(EVERY, l.signal);
    } while (!l.signal.aborted && !await reached(l.ask.vendor, l.signal));
    l.on({ $: "Offline", vendor: null });
  }

  async function reached(vendor: Vendor, signal: AbortSignal): Promise<boolean> {
    try {
      await fetch(new URL("/", SERVICE[vendor]), { method: "HEAD", redirect: "manual", keepalive: false, signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER)]) });
      return true;
    } catch (err) {
      return CERTIFICATE.test(err_code(err) ?? "");
    }
  }

}
