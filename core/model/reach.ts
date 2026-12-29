// Reach
// =====
// A call whose answer never came, or was lost midway, waits until its AI
// service can be reached, then goes on by itself. Any answer of the
// service's host counts, a refusal too.

import type { Vendor } from "../../lib/pick.ts";
import { err_code } from "../../lib/err.ts";
import { backoff } from "../../lib/wait.ts";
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

// how many times within a day a turn cut with its service in reach goes on:
// a provider's program may try a service that hangs for hours before it gives up
const CUTS = 3;
const WITHIN = 86400e3;

// the codes of a refused certificate: a host did answer
const CERTIFICATE = /CERT|SIGNATURE/;

export namespace Reach {

  // up: the service can be reached; back: it couldn't, and the call waited
  // till it could; fall: only a fallback's can
  export async function wait(l: Limit, acted: boolean): Promise<"up" | "back" | "fall"> {
    const { vendor, fallback, falls } = l.ask;
    if (l.reconnecting === null && await reached(vendor, l.signal)) {
      return "up";
    }
    const others = fallback === true && !acted ? [...new Set(falls.map((f) => f.vendor))].filter((v) => v !== vendor) : [];
    if ((await Promise.all(others.map((v) => reached(v, l.signal)))).includes(true)) {
      return "fall";
    }
    await watch(l);
    return "back";
  }

  export function watch(l: Limit): Promise<void> {
    l.reconnecting ??= until_reached(l).finally(() => (l.reconnecting = null));
    return l.reconnecting;
  }

  export async function waited_out(l: Limit, acted: boolean): Promise<boolean> {
    const got = await wait(l, acted);
    if (got !== "up") {
      return got === "back";
    }
    l.cuts = [...l.cuts.filter((at) => Date.now() - at < WITHIN), Date.now()];
    if (l.cuts.length > CUTS) {
      return false;
    }
    await DeviceTools.nap(backoff(l.cuts.length), l.signal);
    return true;
  }

  async function until_reached(l: Limit): Promise<void> {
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
