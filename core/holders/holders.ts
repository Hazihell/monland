// Holders
// =======
// The server's side of holders (Hold): each runs as a transient unit of
// its own (Service), so a server restart or deploy leaves it running. The
// server links to it over its socket, takes in what it tells (Wire) and
// acks it, tries again while it runs, and once it's gone takes in what its
// log holds past the last ack. What a holder runs for (a submon, a
// mon's turn), and the calls of Monhive's tools it sends, are its
// runner's business, told through the hooks each runner gives at boot.

import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { z } from "zod";
import { Limit } from "../model/model.ts";
import { tool_def } from "../tools/tools.ts";
import { err_why } from "../../lib/err.ts";
import { Hold, START, type Begin, type Start } from "./hold.ts";
import { active, command, halt, transient } from "../service/service.ts";
import { Wire, type FromHold, type Told, type ToHold } from "../../protocol/hold.ts";
import { DATA_DIR, variables_set } from "../../lib/env.ts";
export { Hold, START } from "./hold.ts";

// a holder as its runner keeps it: the id it goes by, its folder (with its
// log), and the unit and socket of its latest launch ("": none yet)
export const HOLDER = z.looseObject({ id: z.string(), dir: z.string(), unit: z.string(), sock: z.string() });
export type Holder = z.infer<typeof HOLDER>;

// holder: the holder of id while it's to be linked to (its run live), with
// the last of its events taken in; null: none. told: an event, taken in
// once, returning what's left to do once it's acked. welcome: a link's
// first message. gone: the holder ended, its log taken in. call: one of
// Monhive's tools to run for it; took: it has the result of a call. mine:
// the holders this runner has, by id; acks: it acks what it took in itself
// (ack), else each event is acked once told; live: a mon turn's text as
// it comes
type Runner = {
  holder    : (id: string) => { holder: Holder; ack: number } | null;
  told    : (id: string, t: Told) => () => void;
  welcome : (id: string) => void;
  gone    : (id: string, holder: Holder) => void;
  call    : (id: string, call: string, tool: string, input: Record<string, unknown>) => void;
  took    : (id: string, call: string) => void;
  mine    : (id: string) => boolean;
  acks?   : boolean;
  live?   : (id: string, ev: Extract<FromHold, { $: "live" }>["ev"]) => void;
};

// a link to a holder: the socket (null: none now), the tries to connect
// since it last did, the next try's timer
type Link = { sock: net.Socket | null; tries: number; timer: Timer | null };

// how long, at most, between tries to reach a holder that runs
const RETRY = 5000;

const FAILED_RETRY = 1000;

// the variables a holder works with, from the server's
const PASSED = ["PATH", "LANG", "SHELL", "SSH_AUTH_SOCK", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "NODE_EXTRA_CA_CERTS"];

const LINKS = new Map<string, Link>();

const RUNNERS: Runner[] = [];

// what runs a holder no runner has
const NONE: Runner = { holder: () => null, told: () => () => {}, welcome: () => {}, gone: () => {}, call: () => {}, took: () => {}, mine: () => true };

export namespace Holders {

  // a runner of holders, at the server's start, before any of its holders
  // is adopted or launched
  export function boot(on: Runner): void {
    RUNNERS.push(on);
  }

  function runner(id: string): Runner {
    return RUNNERS.find((o) => o.mine(id)) ?? NONE;
  }

  // what a holder told is taken in as far as seq, by a runner that acks
  // itself
  export function ack(id: string, seq: number): void {
    Wire.send(LINKS.get(id)?.sock, { $: "ack", seq });
  }

  // every holder linked told the usage limits were reset; how many
  function poke(): number {
    const linked = [...LINKS.values()].filter((l) => l.sock !== null);
    linked.forEach((l) => Wire.send(l.sock, { $: "poke" }));
    return linked.length;
  }

  // the unit and socket of a holder's launch n
  export function named({ id, dir, n }: { id: string; dir: string; n: number }): Holder {
    return { id, dir, unit: "monhive-hold-" + id + "-" + n, sock: path.join(dir, "hold-" + n + ".sock") };
  }

  // a holder found at the server's start: linked to again if it runs,
  // else taken as gone
  export function adopt(id: string): void {
    try {
      const linked = runner(id).holder(id);
      if (linked !== null && alive(linked.holder)) {
        link(id);
      } else {
        gone(id);
      }
    } catch (err) {
      relink_later(id, err);
    }
  }

  // its unit started on start, and linked to. null: started; else why not
  export function launch(h: Holder, about: string, start: Begin): string | null {
    const begin: Start = { ...start, sock: h.sock };
    fs.writeFileSync(path.join(h.dir, START), JSON.stringify(begin, null, 1) + "\n", { mode: 0o600 });
    const env = { ...variables_set(PASSED), MONHIVE_DIR: DATA_DIR };
    const why = transient({ name: h.unit, dir: h.dir }, about, [...command(), "hold", h.dir], env);
    if (why === null) {
      unlink(h.id);
      link(h.id);
    }
    return why;
  }

  export function alive(h: Holder): boolean {
    return h.unit !== "" && active({ name: h.unit, dir: h.dir });
  }

  // a message for it, if linked (if not, the next link's welcome has its
  // runner send what it still needs)
  export function send(id: string, msg: ToHold): void {
    Wire.send(LINKS.get(id)?.sock, msg);
  }

  // unlinked, and its unit and everything it started ended
  export function stop(h: Holder): void {
    unlink(h.id);
    if (h.unit !== "") {
      halt({ name: h.unit, dir: h.dir });
    }
  }

  // no longer kept in mind
  export function forget(h: Holder): void {
    unlink(h.id);
    LINKS.delete(h.id);
    Hold.forget(h.dir);
  }

  function link_of(id: string): Link {
    const l = LINKS.get(id) ?? { sock: null, tries: 0, timer: null };
    LINKS.set(id, l);
    return l;
  }

  function link(id: string): void {
    const linked = runner(id).holder(id);
    const l = link_of(id);
    if (linked === null || l.sock !== null) {
      return;
    }
    const sock = net.createConnection(linked.holder.sock);
    l.sock = sock;
    sock.setEncoding("utf8");
    sock.on("connect", () => {
      l.tries = 0;
      Wire.send(sock, { $: "hello", ack: runner(id).holder(id)?.ack ?? 0 });
    });
    sock.on("data", Wire.lines(Wire.from_hold, (msg) => {
      if (l.sock !== sock) {
        return;
      }
      try {
        got(id, sock, msg);
      } catch (err) {
        relink_later(id, err);
      }
    }));
    sock.on("error", () => {});
    sock.on("close", () => {
      if (l.sock === sock) {
        l.sock = null;
        lost(id);
      }
    });
  }

  function unlink(id: string): void {
    const l = LINKS.get(id);
    if (l === undefined) {
      return;
    }
    clearTimeout(l.timer ?? undefined);
    const sock = l.sock;
    l.sock = null;
    sock?.destroy();
  }

  // the link fell or never came: tried again while the holder runs, else
  // it's gone
  function lost(id: string): void {
    const l = LINKS.get(id);
    if (l === undefined || runner(id).holder(id) === null) {
      return;
    }
    l.tries += 1;
    adopt_in(id, Math.min(RETRY, 100 * l.tries));
  }

  function relink_later(id: string, err: unknown): void {
    console.error("monhive: holder " + id + ": " + err_why(err));
    unlink(id);
    adopt_in(id, FAILED_RETRY);
  }

  function adopt_in(id: string, wait: number): void {
    const l = link_of(id);
    clearTimeout(l.timer ?? undefined);
    l.timer = setTimeout(() => {
      l.timer = null;
      if (l.sock === null) {
        adopt(id);
      }
    }, wait);
  }

  // what its log holds past the last ack taken in, then its runner told
  function gone(id: string): void {
    const on = runner(id);
    const linked = on.holder(id);
    if (linked === null) {
      return;
    }
    if (linked.holder.sock !== "") {
      fs.rmSync(linked.holder.sock, { force: true });
    }
    Hold.told(linked.holder.dir).filter((t) => t.seq > linked.ack).forEach((t) => on.told(id, t)());
    on.gone(id, linked.holder);
  }

  function got(id: string, sock: net.Socket, msg: FromHold): void {
    const on = runner(id);
    if (msg.$ === "welcome") {
      on.welcome(id);
    } else if (msg.$ === "ev") {
      const { seq, at, ev } = msg;
      const then = ev === null ? () => {} : on.told(id, { seq, at, ev });
      if (on.acks !== true) {
        Wire.send(sock, { $: "ack", seq });
      }
      then();
    } else if (msg.$ === "call") {
      on.call(id, msg.id, msg.tool, msg.input);
    } else if (msg.$ === "took") {
      on.took(id, msg.id);
    } else if (msg.$ === "live") {
      on.live?.(id, msg.ev);
    }
  }

  export const LIMITS = tool_def({
    name : "limits_reset",
    info : "Wake every call on this server waiting for an AI service's usage limit (other turns, summaries), when the user says a limit was reset early. Each asks again once; one still limited waits again.",
    input: z.object({}),
    who  : ["mon"],
    run  : () => {
      const n = Limit.resume();
      const held = poke();
      const woke = "Woke " + n + " call" + (n === 1 ? "" : "s") + " waiting for a usage limit" + (held === 0 ? "" : ", and told " + held + " running submon" + (held === 1 ? " or held turn" : "s or held turns") + " to ask again if one waits") + "; any still limited waits again.";
      return { text: n + held === 0 ? "No call was waiting for a usage limit." : woke, fail: false };
    },
  });

}
