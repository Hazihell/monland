import * as fs from "node:fs";
import * as path from "node:path";
import type { Page } from "playwright-core";
import { chat, fake, type Monland, procs } from "./rig.ts";

const end_of = (text: string, most: number) => (text.length > most ? "…" : "") + text.slice(-most);

// call it before the page opens the chat: Playwright reports a websocket only as it opens
export function replies(k: Monland, page: Page): (match: string, reply: string) => Promise<void> {
  const frames: Array<{ at: number; text: string }> = [];
  const note = (text: string) => frames.push({ at: Date.now(), text });
  page.on("websocket", (ws) => {
    note("OPENED");
    ws.on("framereceived", (f) => note(String(f.payload)));
    ws.on("close", () => note("CLOSED"));
  });
  page.on("pageerror", (err) => note("PAGE ERROR " + (err.stack ?? err.message)));

  return async (match, reply) => {
    const from = Date.now();
    const shown = page.getByText(reply).first();
    try {
      await shown.waitFor();
    } catch (err) {
      const after = Date.now() - from;
      const tried = async <T>(what: Promise<T>) => await Promise.race([what.catch(String), Bun.sleep(5000).then(() => "no answer in 5 s")]);
      const [asked, had, state, drawn] = await Promise.all([
        tried(fake.seen(match)), tried(chat(k)), tried(k.state()), tried(page.locator(".talk").innerText()),
      ]);
      const holders = procs().filter((p) => p.cmd.includes(" hold ") && p.cmd.includes(k.dir));
      const got = frames.filter((f) => f.at >= from);
      const sent = typeof had === "string" ? -1 : had.findLastIndex((m) => m.kind === "user" && m.text.includes(match));
      // the chat list's frames show a mon's last message too
      const stopped = frames.some((f) => f.text.includes(reply) && !f.text.startsWith('{"$":"team"')) ? "the page got it and didn't show it"
        : typeof had === "string" ? "the server didn't say what its chat has"
        : had.some((m) => m.text.includes(reply)) ? "the server had it and the page's socket didn't bring it"
        : sent >= 0 && had.slice(sent).some((m) => m.kind === "reply") ? "the mon replied something else"
        : typeof asked === "string" ? "the server has no reply and the fake model didn't say what it was asked"
        : asked.length > 0 ? "the model was asked and the server has no reply"
        : "no model call ended with the message";
      const later = await shown.waitFor({ timeout: 10000 }).then(() => "it came " + (Date.now() - from) + " ms after the wait began", () => "it didn't come in 10 s more");
      throw new Error([
        "no reply on the page in " + after + " ms: " + stopped + "; " + later,
        "model: " + (typeof asked === "string" ? asked : JSON.stringify(asked.map((a) => ({ at: a.at, model: a.model, answer: a.answer })))),
        "server: " + (typeof state === "string" ? state : JSON.stringify({ busy: state.busy, wait: state.wait, sums: state.sums, again: state.again, limit: state.limit, queue: state.queue.length })),
        "holders: " + JSON.stringify(holders),
        "chat: " + (typeof had === "string" ? had : JSON.stringify(had.slice(-4).map((m) => m.kind + ": " + end_of(m.text, 120)))),
        "socket: " + got.slice(-25).map((f) => "\n  " + (f.at - from) + " ms " + f.text.slice(0, 160)).join(""),
        "page: " + JSON.stringify(end_of(drawn, 400)),
        "serve.log: " + end_of(fs.readFileSync(path.join(k.home, "serve.log"), "utf8"), 2000),
      ].join("\n"), { cause: err });
    }
  };
}
