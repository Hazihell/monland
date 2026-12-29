// Loop
// ====
// The driver over a vendor's API (a VendorApi, Api): Monland runs the model's
// loop, each tool call it makes run through the holder (io.call) and its
// result sent in the next request, till a turn ends with none. Its first
// message is the launch's first blocks and the holder's first message, and
// the conversation is kept in a transcript in the holder's folder, which
// a later holder resumes by its id. The messages that come in go in
// before the next request, and those still waiting when a turn ends start
// another. A usage limit and a lost connection are waited out (Api.step).

import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import type { Ask, Event, Item, Out, ToolShape, Step, Use, VendorApi } from "../../protocol/model.ts";
import { Api } from "./api.ts";
import type { Vendor } from "../../lib/pick.ts";
import * as config from "../config/config.ts";
import { json_as } from "../write/write.ts";
import type { Driver, Io, Launch } from "./driver.ts";
import { err_why } from "../../lib/err.ts";
import { parse, rec } from "../../lib/json.ts";
import { Limit } from "./limit.ts";
import { IMG, OUT, Wire } from "../../protocol/hold.ts";

// a native conversation's blocks for the vendors' APIs: its request's end marked,
// so each request caches all of it (Anthropic.body, OpenAI.body)
const GROWS = [{ text: "", mark: true }];

const ITEMS: z.ZodType<Item[]> = z.array(z.discriminatedUnion("$", [
  z.object({ $: z.literal("User"), parts: z.array(z.object({ text: z.string(), mark: z.boolean() })), imgs: z.array(IMG) }),
  z.object({ $: z.literal("Turn"), out: z.array(z.unknown()), open: z.boolean().optional(), container: z.string().optional() }),
  z.object({ $: z.literal("Back"), backs: z.array(z.object({ id: z.string(), out: OUT })) }),
]));

export namespace Loop {

  // the transcript of a native conversation (id sdk), in its holder's
  // folder dir, where a later holder resumes it from
  export function transcript(dir: string, sdk: string): string {
    return path.join(dir, "loop-" + sdk + ".jsonl");
  }

  export function asked(launch: Launch, vendor: Vendor): Ask {
    return {
      vendor,
      model    : launch.model,
      name     : launch.model,
      falls    : [],
      effort   : launch.effort || null,
      speed    : launch.speed,
      system   : launch.system,
      own      : launch.own,
      blocks   : GROWS,
      imgs     : [],
      searches : launch.web,
      server   : "",
      patient  : true,
      account  : launch.account.id,
    };
  }

  // what a wait tells the server: a usage limit's, a long one till the
  // reset it told (Limit.hit; a short one is the service being busy, one
  // with no reset told is tried again now and then), or the connection's
  export function waits(io: Io): (ev: Event) => void {
    return (ev) => {
      if (ev.$ === "Limit" && ev.limit !== null && ev.limit.known) {
        io.emit({ k: "limit", until: ev.limit.until, extra: ev.limit.extra });
      }
      if (ev.$ === "Offline") {
        io.emit({ k: "offline", on: ev.vendor !== null });
      }
    };
  }

  export function over<S, E>(api: VendorApi<S, E>, vendor: Vendor): Driver {
    return async (job, io) => {
      const ask = { ...asked(job, vendor), used: (tokens: number) => io.emit({ k: "used", tokens }) };
      const key = api.auth ? "" : config.section("keys")[api.key];
      if (!key && !api.auth) {
        return { ok: false, text: "no API key: set " + api.key.toUpperCase() + "_API_KEY" };
      }
      const abort = new AbortController();
      const on = waits(io);
      const run = { ask, on, abort, acted: false, limit: Limit.make(ask, on, abort.signal) };
      const c = job.context;
      const id = c.resume === "" ? crypto.randomUUID() : c.resume;
      const file = transcript(job.dir, id);
      const items: Item[] = c.resume === "" ? [] : read(file);
      const keep = (more: Item[]) => {
        items.push(...more);
        if (more.length > 0) {
          fs.appendFileSync(file, JSON.stringify(more) + "\n", { mode: 0o600 });
        }
      };
      if (c.resume === "") {
        io.emit({ k: "began", sdk: id });
      }
      const text = await io.inbox.next();
      if (text === null) {
        return { ok: true, text: "" };
      }
      keep([{ $: "User", parts: [...(items.length === 0 ? c.first : []), ...c.run, { text, mark: false }].filter((b) => b.text !== ""), imgs: [] }]);
      for (;;) {
        keep(await steered(io, items));
        const step = await Api.step(api, run, key, (max) => api.body(ask, items, job.tools, max), items);
        told(io, step);
        if (step.stop === "down" || step.stop === "lost" || step.stop === "fail") {
          return { ok: false, text: step.refusal?.say ?? Api.said(step.why) };
        }
        const turn: Item = { $: "Turn", out: step.out, open: step.open, container: step.container };
        if (step.stop === "again") {
          keep([turn]);
          continue;
        }
        const backs: Array<{ id: string; out: Out }> = [];
        for (const use of step.uses) {
          run.acted = true;
          const out = await called(io, job.tools, use);
          io.emit({ k: "result", id: use.id, text: Wire.clip(out.text), error: out.fail });
          backs.push({ id: use.id, out });
        }
        if (backs.length > 0) {
          keep([turn, { $: "Back", backs }]);
          continue;
        }
        keep([turn]);
        const text = step.entries.filter((e) => e.kind === "reply").map((e) => e.text).join("\n\n");
        io.emit({ k: "turn", ok: true, text });
        if (!io.inbox.pending()) {
          io.inbox.close();
          return { ok: true, text };
        }
      }
    };
  }

  // a transcript's items (a line a crash cut short left out; one this
  // version can't read ends the run, as the conversation would go on
  // without it)
  function read(file: string): Item[] {
    const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    return text.split("\n").flatMap((line, k) => (parse(line) === null ? [] : json_as("line " + (k + 1) + " of " + file, ITEMS, line)));
  }

  // the messages that came in, each once (an empty one dropped)
  async function taken(io: Io): Promise<string[]> {
    const texts: string[] = [];
    while (io.inbox.pending()) {
      const text = await io.inbox.next();
      if (text !== null && text !== "") {
        texts.push(text);
      }
    }
    return texts;
  }

  // the messages that came in, as one, unless a server tool call is open:
  // only its results may follow it (Api.steered)
  async function steered(io: Io, items: Item[]): Promise<Item[]> {
    const turn = items.findLast((item) => item.$ === "Turn");
    if (turn?.$ === "Turn" && turn.open === true) {
      return [];
    }
    const texts = await taken(io);
    return texts.length === 0 ? [] : [{ $: "User", parts: texts.map((text) => ({ text, mark: false })), imgs: [] }];
  }

  // what a step said and called, in order: a tool call of the model's as
  // it made it, a server tool's (a web search) with its result
  function told(io: Io, step: Step): void {
    const uses = new Map(step.uses.map((u) => [u.id, u]));
    for (const e of Api.paired(step.entries)) {
      const use = e.of === undefined ? undefined : uses.get(e.of);
      if (e.kind === "reply") {
        io.emit({ k: "text", text: e.text });
      } else if (e.kind === "tool" && use !== undefined) {
        io.emit({ k: "tool", id: use.id, name: use.name, input: Wire.clip(JSON.stringify(use.input)) });
      } else if (e.kind === "tool") {
        const [name, ...input] = e.text.split(" ");
        io.emit({ k: "tool", id: e.of ?? "", name, input: Wire.clip(input.join(" ")) });
      } else if (e.kind === "echo") {
        io.emit({ k: "result", id: e.of ?? "", text: Wire.clip(e.text), error: false });
      }
    }
  }

  // a tool call run by the holder (Api.use)
  async function called(io: Io, tools: ToolShape[], use: Use): Promise<Out> {
    if (!tools.some((t) => t.name === use.name)) {
      return { text: "No tool " + use.name + ".", fail: true };
    }
    if (!rec(use.input)) {
      return { text: "The input is not a JSON object.", fail: true };
    }
    try {
      const out = await io.call({ id: use.id, tool: use.name, input: use.input });
      return { ...out, text: out.text || "(no output)" };
    } catch (err) {
      return { text: err_why(err), fail: true };
    }
  }

}
