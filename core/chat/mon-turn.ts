// MonTurn
// =======
// A mon's turn in a holder of its own (Hold, Holders), so a server
// restart or deploy doesn't cut it. Each call of the turn (TurnCalls) is one
// holder, which runs the server's own call on what the server gives it
// (AskAI.ask: its fallbacks, vendor APIs and limits, as in the server), its
// Monland tools run here once each. What the call tells comes back as the
// server's own events, which the chat logs as ever; an event is acked only
// once the memory has what it made, and a memory message made from one is
// known by a key, so a replay after a restart logs nothing twice. A
// message that comes in while the call works goes to the holder, and is
// logged when the call takes it. The chat keeps its holder in turn.json,
// so a server that starts while it runs takes the turn over; a holder
// gone before its end leaves the turn to be started again.

import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { type Ask, broke, type End, type Event, type Out, type Said, type ModelCall } from "../../protocol/model.ts";
import { AskAI, Limit, Models } from "../model/model.ts";
import { err_why } from "../../lib/err.ts";
import { Hold, START, HOLDER, Holders, type Holder } from "../holders/holders.ts";
import type { MonId } from "../../lib/ids.ts";
import { parse, rec, str } from "../../lib/json.ts";
import { type Asked, TURN_OVER, Tools } from "../tools/tools.ts";
import { Disk } from "../disk/disk.ts";
import { read_json } from "../write/write.ts";
import { type Calling, Wire, type Told, type ToHold } from "../../protocol/hold.ts";

// what a chat lends its held calls: its id, name and memory folder, its
// tools; count, its memory's messages now; begin: a call's memory messages
// from from on are known by their keys (end: no longer); queued, the
// messages waiting, each with its act (one given to a message with none);
// hear, the one with act logged, taken by the call; idle, whether the
// memory has all the chat took in; used, the tokens of a request of the
// model's; cut: what became of a command the turn didn't see the end of;
// unsaved: why part of a call that is now over isn't in the memory
export type Port = {
  id     : MonId;
  name   : string;
  dir    : string;
  tools  : Tools;
  count  : () => number;
  begin  : (from: number) => void;
  end    : () => void;
  queued : () => Array<{ act: string; said: Said }>;
  hear   : (act: string) => Promise<void>;
  idle   : () => boolean;
  used   : (model: string, tokens: number) => void;
  cut    : (text: string) => void;
  unsaved: (why: string) => void;
};

// a chat's held call as turn.json keeps it: its holder, the last event
// acked, the memory's count as it started, its model, and whether the user
// stopped it
const KEPT = z.looseObject({ holder: HOLDER, ack: z.number(), from: z.number(), model: z.string(), stopped: z.boolean() });

type Kept = z.infer<typeof KEPT>;

// a call of Monland's tools the holder sent. of: the model's use it is;
// out: its result (null: none yet); stop: ends it (null: over, or started
// by a server before); left: its command goes on without the turn
type Called = { asked: Asked; of: string | undefined; out: Out | null; stop: AbortController | null; left: boolean };

// a held call in this server: its chat, record and events' sink; done
// once ended; the last event taken in; the messages sent it and not yet
// heard, by act; the calls of Monland's tools it sent, till the model has
// their results; whether its holder ended with the server before; the
// chain its events are taken in on; the timer that halts it once stopped;
// when turn.json was last written; why the first of its events that failed
// to be taken in did; what counts its tools' notes told, once its holder
// gave them for a prefix (a server before this one counted them, or not)
type Doing = {
  port    : Port;
  rec     : Kept;
  on      : (ev: Event) => void;
  done    : (end: End) => void;
  ended   : boolean;
  last    : number;
  says    : Map<string, ToHold>;
  calls   : Map<string, Called>;
  restarted : boolean;
  chain   : Promise<void>;
  halt    : Timer | null;
  saved   : number;
  unsaved : string | null;
  count   : (prefix: string) => void;
};

const FILE = "turn.json";
const CALLS = "calls.jsonl";

// a held call's holder: its id names its chat
const ID = "turn-";

// how long a stopped call's holder has to end before it's halted
const STOPPING = 10e3;

// how often, at most, turn.json is written as the ack moves (a replay
// from an older ack logs nothing twice)
const SAVE = 1000;

const DOING = new Map<string, Doing>();

export namespace MonTurn {

  // at the server's start, before any chat opens
  export function boot(tools: Tools): void {
    Holders.boot({
      mine    : (id) => id.startsWith(ID),
      acks    : true,
      holder    : (id) => {
        const t = DOING.get(id);
        return t === undefined ? null : { holder: t.rec.holder, ack: t.rec.ack };
      },
      told    : (id, told) => {
        const t = DOING.get(id);
        if (t !== undefined) {
          t.chain = t.chain.then(() => take(t, told)).catch((err: unknown) => {
            console.error("monland: " + t.port.name + "'s held call: " + err_why(err));
            t.unsaved ??= err_why(err);
          });
        }
        return () => {};
      },
      welcome : (id) => {
        const t = DOING.get(id);
        if (t !== undefined) {
          t.restarted = false;
        }
        const stop: ToHold[] = t?.rec.stopped === true ? [{ $: "stop" }] : [];
        [...stop, ...(t?.says.values() ?? [])].forEach((msg) => Holders.send(id, msg));
      },
      gone    : (id) => {
        const t = DOING.get(id);
        if (t !== undefined) {
          t.chain = t.chain.then(() => gone(t));
        }
      },
      call    : (id, calling) => {
        const t = DOING.get(id);
        if (t !== undefined) {
          call(t, tools, calling);
        }
      },
      took    : (id, c) => {
        const t = DOING.get(id);
        const taken = t?.calls.get(c);
        if (taken?.of === undefined && taken?.out !== null) {
          t?.calls.delete(c);
        }
      },
      live    : (id, ev) => {
        const t = DOING.get(id);
        if (t !== undefined && !t.ended) {
          t.on(ev);
        }
      },
    });
  }

  export function holders(mon: MonId): Holder[] {
    return [...DOING.values()].filter((t) => t.port.id === mon).map((t) => t.rec.holder);
  }

  export function asker(port: Port): (ask: Ask, on: (ev: Event) => void) => ModelCall {
    return (ask, on) => {
      const n = Date.now();
      const holder = Holders.named({ id: ID + port.id + "-" + n, dir: path.join(port.dir, "turns", String(n)), n });
      const { t, call } = doing(port, { holder, ack: 0, from: port.count(), model: ask.model, stopped: false }, on, new Map(), false);
      void launch(t, ask).catch((err: unknown) => {
        finish(t, broke(err_why(err)));
        drop(t);
      });
      return call;
    };
  }

  // the call a server before this one left running for the chat, if any,
  // to take over (TurnCalls.adopt): made gives it its events' sink, links to its
  // holder (or, gone, takes in its log), and stops it if the user stopped
  // it. A holder of the chat's that no call owns is stopped
  export function adopt(port: Port): { made: (on: (ev: Event) => void) => ModelCall; stopped: boolean } | null {
    const [kept = null] = Disk.readable([path.join(port.dir, FILE)], (file) => read_json(file, KEPT));
    tidy(port, kept?.holder.dir ?? null);
    if (kept === null) {
      return null;
    }
    const made = (on: (ev: Event) => void): ModelCall => {
      const { t, call } = doing(port, kept, on, calls_of(kept.holder.dir), true);
      DOING.set(kept.holder.id, t);
      port.begin(kept.from);
      offline_told(kept).forEach(on);
      for (const c of t.calls.values()) {
        if (c.out === null && kept.stopped) {
          Tools.stop_kept(port.tools, port.id, c.asked);
        } else if (c.out === null) {
          void Tools.adopt(port.tools, port.id, c.asked, { as: "mon" })?.then((out) => answered(t, c, out));
        }
      }
      Holders.adopt(kept.holder.id);
      return call;
    };
    return { made, stopped: kept.stopped };
  }

  // the latest word on its connection, which its holder doesn't tell again
  // once acked
  function offline_told({ holder }: Kept): Event[] {
    return Hold.told(holder.dir).flatMap(({ ev }) => (ev.k === "event" && ev.ev.$ === "Offline" ? [ev.ev] : [])).slice(-1);
  }

  function doing(port: Port, rec: Kept, on: (ev: Event) => void, calls: Doing["calls"], restarted: boolean): { t: Doing; call: ModelCall } {
    const { promise, resolve } = Promise.withResolvers<End>();
    const t: Doing = { port, rec, on, done: resolve, ended: false, last: 0, says: new Map(), calls, restarted, chain: Promise.resolve(), halt: null, saved: 0, unsaved: null, count: () => {} };
    return { t, call: { wake: () => wake(t), stop: () => stop(t), done: promise } };
  }

  async function launch(t: Doing, ask: Ask): Promise<void> {
    const port = t.port;
    const { kit, notes } = await Tools.turn_kit(port.tools, port.id);
    t.count = (prefix) => notes[prefix]?.count();
    if (t.ended || t.rec.stopped) {
      finish(t, broke("stopped"));
      return;
    }
    const holder = t.rec.holder;
    fs.mkdirSync(holder.dir, { recursive: true, mode: 0o700 });
    DOING.set(holder.id, t);
    save(t);
    port.begin(t.rec.from);
    const { steer: _steer, used: _used, repick: _repick, server: _server, cached: _cached, ...plain } = ask;
    const why = Holders.launch(holder, "Monland turn of " + port.name, { tools: kit, turn: { ask: { ...plain, effort: plain.effort ?? "", falls: plain.falls.map((f) => ({ ...f, effort: f.effort ?? "" })) }, notes: Object.fromEntries(Object.entries(notes).map(([prefix, n]) => [prefix, n.notes])), shared: { ai: AskAI.shared(), limits: Limit.shared() } } });
    if (why !== null) {
      finish(t, broke("its holder didn't start: " + why));
      drop(t);
      return;
    }
    wake(t);
  }

  // an event of the holder's, taken in once, in order; acked as far as the
  // memory has all the chat took in
  async function take(t: Doing, told: Told): Promise<void> {
    if (told.seq <= t.last || t.ended) {
      return;
    }
    t.last = told.seq;
    const ev = told.ev;
    if (ev.k === "event") {
      const of = result_of(ev.ev);
      [...t.calls].filter(([, c]) => of !== undefined && c.of === of).forEach(([id]) => t.calls.delete(id));
      t.on(ev.ev.$ === "Entry" || ev.ev.$ === "Run" ? { ...ev.ev, key: "e" + told.seq } : ev.ev);
    } else if (ev.k === "heard") {
      t.says.delete(ev.id);
      await t.port.hear(ev.id);
    } else if (ev.k === "lifted") {
      Limit.lift(ev.key);
    } else if (ev.k === "used") {
      if (ev.line !== undefined) {
        console.error(ev.line);
      }
      t.port.used(t.rec.model, ev.tokens);
    } else if (ev.k === "window") {
      Models.learn(ev.vendor, ev.model, ev.tokens);
    } else if (ev.k === "shared") {
      AskAI.share(ev.ai, false);
      Limit.share(ev.limits, false);
    } else if (ev.k === "listed") {
      t.count(ev.prefix);
      t.count = () => {};
    } else if (ev.k === "end") {
      finish(t, Wire.end(ev));
      return;
    }
    if (t.port.idle() && told.seq > t.rec.ack) {
      t.rec.ack = told.seq;
      Holders.ack(t.rec.holder.id, told.seq);
      if (Date.now() - t.saved > SAVE) {
        // (the memory has all of the turn so far, and a later save its place)
        try {
          save(t);
        } catch (err) {
          console.error("monland: " + t.port.name + "'s held call: " + err_why(err));
        }
      }
    }
  }

  // the holder gone (its log taken in): a call it didn't end is to be
  // made again, by its chat
  function gone(t: Doing): void {
    finish(t, { ok: false, text: "its holder ended before the call did", failure: { $: "gone", restarted: t.restarted } });
    drop(t);
  }

  // a call over, its holder ended or halted: forgotten, its folder removed
  function drop(t: Doing): void {
    const holder = t.rec.holder;
    DOING.delete(holder.id);
    Holders.forget(holder);
    fs.rmSync(holder.dir, { recursive: true, force: true });
  }

  // the call's end: its calls here stopped, but a command, which goes on as
  // a job unless the user stopped the turn; all it told acked, its record
  // dropped
  function finish(t: Doing, end: End): void {
    if (t.ended) {
      return;
    }
    t.ended = true;
    clearTimeout(t.halt ?? undefined);
    for (const c of t.rec.stopped ? [] : t.calls.values()) {
      if (c.out === null) {
        leave(t, c);
      } else if (c.of !== undefined) {
        unheard(t, c, c.out);
      }
    }
    t.calls.forEach((c) => c.stop?.abort(TURN_OVER));
    Holders.ack(t.rec.holder.id, t.last);
    fs.rmSync(path.join(t.port.dir, FILE), { force: true });
    t.port.end();
    if (t.unsaved !== null) {
      t.port.unsaved(t.unsaved);
    }
    t.done(end);
  }

  function leave(t: Doing, c: Called): void {
    const { tools, id: who } = t.port;
    const device = Tools.command_on(tools, who, c.asked);
    const job = device === null ? null : Tools.leave(tools, device, c.asked.id);
    if (job !== null) {
      c.left = true;
      t.port.cut("Your command on " + device + " goes on as job " + job + ", which reports back when it ends: don't start it again.");
    }
  }

  // a result the model didn't get before its turn was over
  function unheard(t: Doing, c: Called, out: Out): void {
    const device = Tools.command_on(t.port.tools, t.port.id, c.asked);
    if (device !== null) {
      t.port.cut("Your command on " + device + " answered as your turn was cut:\n" + out.text);
    }
  }

  // the messages waiting sent to the holder, each once (again after each
  // link, till heard), and its wait for a busy service woken
  function wake(t: Doing): void {
    if (t.ended) {
      return;
    }
    for (const { act, said } of t.port.queued()) {
      if (!t.says.has(act)) {
        const msg: ToHold = { $: "say", id: act, text: said.text, from: said.from, imgs: said.imgs };
        t.says.set(act, msg);
        Holders.send(t.rec.holder.id, msg);
      }
    }
    Holders.send(t.rec.holder.id, { $: "wake" });
  }

  // the user's stop: the holder stops the call, which tells what it had
  // said so far cut off, and ends; one that doesn't end in time is halted
  function stop(t: Doing): void {
    if (t.ended || t.halt !== null) {
      return;
    }
    t.rec.stopped = true;
    // one not launched yet ends as it would have launched (launch)
    if (!DOING.has(t.rec.holder.id)) {
      return;
    }
    save(t);
    for (const c of t.calls.values()) {
      // now, as a call that waits for its device only stops in a moment
      if (c.out === null) {
        Tools.stop_kept(t.port.tools, t.port.id, c.asked);
      }
      c.stop?.abort();
    }
    Holders.send(t.rec.holder.id, { $: "stop" });
    const halted = () => {
      Holders.stop(t.rec.holder);
      finish(t, broke("stopped"));
      drop(t);
    };
    t.halt = setTimeout(() => {
      t.chain = t.chain.then(halted);
    }, STOPPING);
    if (!Holders.alive(t.rec.holder)) {
      t.chain = t.chain.then(halted);
    }
  }

  // a call of Monland's tools the holder sent, run once: its result sent
  // as soon as it's in, and again each time the holder tells the call again
  // till it took it; one a server before this one started runs again as
  // Tools.held_call says
  function call(t: Doing, tools: Tools, { id, tool, input, of }: Calling): void {
    const kept = t.calls.get(id);
    if (kept?.out !== null && kept !== undefined) {
      Holders.send(t.rec.holder.id, { $: "result", id, out: kept.out });
      return;
    }
    if (kept?.stop !== null && kept !== undefined) {
      return;
    }
    // a stopped call's holder runs no more of them (TurnCalls.stop in the server)
    if (t.rec.stopped) {
      Holders.send(t.rec.holder.id, { $: "result", id, out: { text: "Stopped.", fail: true } });
      return;
    }
    // a call that can't be noted isn't run, so a restart can't run it twice
    if (kept === undefined) {
      try {
        fs.appendFileSync(path.join(t.rec.holder.dir, CALLS), JSON.stringify({ id, tool, input, of, noted: true }) + "\n");
      } catch (err) {
        Holders.send(t.rec.holder.id, { $: "result", id, out: { text: "Not run: the call couldn't be noted (" + err_why(err) + ").", fail: true } });
        return;
      }
    }
    const stop = new AbortController();
    const c = kept ?? { asked: { id, name: tool, args: input, noted: true }, of, out: null, stop, left: false };
    c.stop = stop;
    t.calls.set(id, c);
    void Tools.held_call(tools, t.port.id, c.asked, kept !== undefined, stop.signal, { as: "mon" }).catch((err: unknown) => ({ text: err_why(err), fail: true })).then((out) => answered(t, c, out));
  }

  function answered(t: Doing, c: Called, out: Out): void {
    if (c.out !== null) {
      return;
    }
    const { id } = c.asked;
    [c.out, c.stop] = [out, null];
    if (t.ended) {
      if (!t.rec.stopped && !c.left) {
        unheard(t, c, out);
      }
      return;
    }
    Holders.send(t.rec.holder.id, { $: "result", id, out });
    try {
      fs.appendFileSync(path.join(t.rec.holder.dir, CALLS), JSON.stringify({ id, out }) + "\n");
    } catch (err) {
      console.error("monland: held call " + id + ": its result wasn't noted: " + err_why(err));
    }
  }

  // which use of the model's an event has the result of
  function result_of(ev: Event): string | undefined {
    return ev.$ === "Entry" && ev.kind === "echo" ? ev.of : undefined;
  }

  // the calls a server before this one was sent and the model hasn't the
  // results of: each with its result, or none (started there, cut by its end)
  function calls_of(dir: string): Doing["calls"] {
    const heard = new Set(Hold.told(dir).map(({ ev }) => (ev.k === "event" ? result_of(ev.ev) : undefined)));
    const calls: Doing["calls"] = new Map();
    for (const { id, tool, input, of, noted, out } of lines(dir)) {
      const c = typeof id === "string" ? calls.get(id) : undefined;
      if (c !== undefined) {
        c.out = Wire.out(out);
      } else if (typeof id === "string" && typeof tool === "string") {
        calls.set(id, { asked: { id, name: tool, args: rec(input) ? input : {}, noted: noted === true }, of: str(of), out: null, stop: null, left: false });
      }
    }
    return new Map([...calls].filter(([, c]) => c.of === undefined || !heard.has(c.of)));
  }

  function lines(dir: string): Array<Record<string, unknown>> {
    let text = "";
    try {
      text = fs.readFileSync(path.join(dir, CALLS), "utf8");
    } catch {}
    return text.split("\n").flatMap((line) => {
      const x = parse(line);
      return rec(x) ? [x] : [];
    });
  }

  function save(t: Doing): void {
    t.saved = Date.now();
    const file = path.join(t.port.dir, FILE);
    fs.writeFileSync(file + ".new", JSON.stringify(t.rec) + "\n");
    fs.renameSync(file + ".new", file);
  }

  // the chat's holders' folders but keep's: a holder still running in one
  // is stopped (no call owns it), and the folder removed once it has ended
  function tidy(port: Port, keep: string | null): void {
    const top = path.join(port.dir, "turns");
    for (const n of fs.existsSync(top) ? fs.readdirSync(top) : []) {
      const dir = path.join(top, n);
      if (dir === keep || !fs.existsSync(path.join(dir, START))) {
        continue;
      }
      const holder = Holders.named({ id: ID + port.id + "-" + n, dir, n: Number(n) });
      if (Holders.alive(holder)) {
        Holders.stop(holder);
      } else {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }

}
