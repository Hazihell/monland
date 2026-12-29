import type { Ask, End, Event, Parked, ModelCall } from "../../protocol/model.ts";
import { AskAI } from "../model/model.ts";
import type { Pick, Vendor } from "../../lib/pick.ts";
import type { Live } from "../../protocol/app.ts";
import { err_stack, err_why } from "../../lib/err.ts";

// answered: its result came; n: its place among the calls and what
// waits for them (Later)
type ToolCall = { text: string; tool: string; logged: boolean; started: boolean; answered: boolean; n: number };

// a message that waits for the calls before it (their ids) to be logged
// with their results; live: what the chat shows of it meanwhile
type Later = { before: string[]; step: () => void; live: Live; n: number };

export type Heard = Event | { $: "Ended" };

type Queued<Q> = { q: Q; done: (why: string | null) => void };

// a message logged, not yet answered (taken: into a running call's request)
type Sent<Q, M> = { q: Q; m: M; taken: boolean };

type Loop = {
  busy  : boolean;
  halt  : AbortController;
};

// logging: off the queue, its log not written yet
type Inbox<Q, M> = {
  queue   : Queued<Q>[];
  logging : Q[];
  wait    : M[];
  sent    : Sent<Q, M>[];
};

type Calling = {
  call  : ModelCall | null;
  live  : Live[];
  calls : Map<string, ToolCall>;
  later : Later[];
  limit : Parked | null;
  offline : Vendor | null;
  fell  : string | null;
};

export type TurnCalls<Q, M> = { name: string; kind: Kind<Q, M> } & Loop & Inbox<Q, M> & Calling;

type LoopHooks<Q, M> = {
  begin  : (run: TurnCalls<Q, M>) => void;
  failed : (run: TurnCalls<Q, M>, why: string) => void;
  ending : (run: TurnCalls<Q, M>) => void;
  finish : (run: TurnCalls<Q, M>) => void;
  parked : (run: TurnCalls<Q, M>) => boolean;
};

type InboxHooks<Q, M> = {
  log    : (run: TurnCalls<Q, M>, q: Q) => M | Promise<M>;
  save   : (run: TurnCalls<Q, M>) => void;
  queued : (run: TurnCalls<Q, M>) => void;
  again  : (q: Q) => boolean;
};

type CallHooks<Q, M> = {
  pick   : () => Pick;
  ask    : (run: TurnCalls<Q, M>, take: () => M[]) => Ask | null | Promise<Ask | null>;
  asker  : (run: TurnCalls<Q, M>) => (ask: Ask, on: (ev: Event) => void) => ModelCall;
  ended  : (run: TurnCalls<Q, M>, end: End) => boolean | Promise<boolean>;
  on     : (run: TurnCalls<Q, M>, ev: Heard) => void;
};

type Kind<Q, M> = LoopHooks<Q, M> & InboxHooks<Q, M> & CallHooks<Q, M> & { change: () => void };

export namespace TurnCalls {

  export function make<Q, M>(name: string, kind: Kind<Q, M>): TurnCalls<Q, M> {
    return { name, kind, busy: false, call: null, queue: [], logging: [], wait: [], sent: [], halt: new AbortController(), live: [], calls: new Map(), later: [], limit: null, offline: null, fell: null };
  }

  export function take<Q, M>(run: TurnCalls<Q, M>, q: Q): Promise<string | null> {
    const { promise, resolve } = Promise.withResolvers<string | null>();
    if (run.busy) {
      resolve(null);
    }
    add(run, [{ q, done: resolve }]);
    return promise;
  }

  // several messages at once, all in the queue before the run takes the
  // first, so no save of the queue in between leaves one out
  export function take_all<Q, M>(run: TurnCalls<Q, M>, qs: Q[]): void {
    if (qs.length > 0) {
      add(run, qs.map((q) => ({ q, done: () => {} })));
    }
  }

  function add<Q, M>(run: TurnCalls<Q, M>, all: Queued<Q>[]): void {
    run.queue.push(...all);
    if (!run.busy) {
      safe(run, () => run.kind.save(run));
      void loop(run);
      return;
    }
    safe(run, () => run.kind.queued(run));
    run.call?.wake();
  }

  // the messages taken whose log isn't written yet
  export function unlogged<Q, M>(run: TurnCalls<Q, M>): Q[] {
    return [...run.logging, ...run.queue.map((x) => x.q)];
  }

  // a run whose call a server before this one started, still running
  // (MonTurn): its loop goes on from that call, made by made
  export function adopt<Q, M>(run: TurnCalls<Q, M>, made: (on: (ev: Event) => void) => ModelCall): void {
    if (!run.busy) {
      void loop(run, made);
    }
  }

  async function loop<Q, M>(run: TurnCalls<Q, M>, adopted: ((on: (ev: Event) => void) => ModelCall) | null = null): Promise<void> {
    const kind = run.kind;
    run.busy = true;
    run.halt = new AbortController();
    let again = false;
    try {
      if (adopted === null) {
        await logs(run);
      }
      kind.begin(run);
      for (let go = true; go && (adopted !== null || run.wait.length > 0); ) {
        let call: ModelCall;
        if (adopted !== null) {
          call = run.call = adopted((ev) => heard(run, ev));
          adopted = null;
        } else {
          const asked = kind.ask(run, () => run.wait.splice(0));
          const ask = asked instanceof Promise ? await asked : asked;
          if (ask === null || run.halt.signal.aborted) {
            break;
          }
          call = run.call = kind.asker(run)(ask, (ev) => heard(run, ev));
        }
        kind.change();
        const end = await call.done;
        run.call = null;
        kind.on(run, { $: "Ended" });
        go = await kind.ended(run, end);
        // messages a failed call took and didn't answer, of any kind, go into
        // the next call whole
        if (go && !kind.parked(run)) {
          const taken = run.sent.filter((s) => s.taken);
          taken.forEach((s) => (s.taken = false));
          run.wait.unshift(...taken.map((s) => s.m));
        }
        if (go) {
          await logs(run);
        }
      }
    } catch (err) {
      safe(run, () => kind.failed(run, err_why(err)));
    } finally {
      safe(run, () => kind.ending(run));
      run.call = null;
      // unanswered, so the next call carries them whole: messages taken into
      // a call (a new turn for them, as for messages still queued), and every
      // message of a run parked at a usage limit (its go-on carries them)
      const parked = kind.parked(run);
      const taken = run.sent.filter((s) => s.taken);
      const missed = run.sent.filter((s) => parked || s.taken);
      taken.forEach((s) => (s.taken = false));
      const left = await logs(run);
      again = [...(parked ? [] : taken.map((s) => s.q)), ...left].some(kind.again);
      run.wait = again || parked ? [...missed.map((s) => s.m), ...run.wait] : [];
      run.busy = false;
      if (!again && run.queue.length === 0 && !parked) {
        run.sent = [];
      }
      safe(run, () => kind.finish(run));
    }
    if ((again || run.queue.length > 0) && !run.busy) {
      void loop(run);
    }
  }

  async function logs<Q, M>(run: TurnCalls<Q, M>): Promise<Q[]> {
    const logged: Q[] = [];
    let changed = false;
    for (let x = run.queue.shift(); x !== undefined; x = run.queue.shift()) {
      const msg = await log(run, x, false);
      if (msg !== null) {
        run.wait.push(msg);
        logged.push(x.q);
      }
      changed = true;
    }
    if (changed) {
      safe(run, () => run.kind.queued(run));
    }
    return logged;
  }

  // the first message queued that match picks, logged as taken by the
  // running call: a holder's call took it (MonTurn); whether one was
  export async function hear<Q, M>(run: TurnCalls<Q, M>, match: (q: Q) => boolean): Promise<boolean> {
    const k = run.queue.findIndex((x) => match(x.q));
    if (k < 0) {
      return false;
    }
    const [x] = run.queue.splice(k, 1);
    const msg = await log(run, x, true);
    safe(run, () => run.kind.queued(run));
    return msg !== null;
  }

  async function log<Q, M>(run: TurnCalls<Q, M>, { q, done }: Queued<Q>, taken: boolean): Promise<M | null> {
    run.logging.push(q);
    try {
      const got = run.kind.log(run, q);
      const msg = got instanceof Promise ? await got : got;
      run.sent.push({ q, m: msg, taken });
      done(null);
      return msg;
    } catch (err) {
      const why = "a message couldn't be logged: " + err_why(err);
      done(why);
      safe(run, () => run.kind.failed(run, why));
      return null;
    } finally {
      run.logging.splice(run.logging.indexOf(q), 1);
    }
  }

  function heard<Q, M>(run: TurnCalls<Q, M>, ev: Event): void {
    if (run.sent.length > 0 && AskAI.answers(ev)) {
      run.sent = [];
      safe(run, run.kind.change);
    }
    run.kind.on(run, ev);
  }

  // whether each call heard so far is logged, with nothing waiting for one
  export function settled<Q, M>(run: TurnCalls<Q, M>): boolean {
    return run.later.length === 0 && [...run.calls.values()].every((c) => c.logged);
  }

  // anything it hasn't answered yet: queued, or logged and sent to a model
  // that hasn't started answering
  export function waiting<Q, M>(run: TurnCalls<Q, M>): boolean {
    return run.queue.length + run.sent.length > 0;
  }

  function safe<Q, M>(run: TurnCalls<Q, M>, step: () => void): void {
    try {
      step();
    } catch (err) {
      console.error("monland: " + run.name + ": " + err_stack(err));
    }
  }

  // a run's messages that nothing will answer now (Stop while parked, a
  // sign-in refused)
  export function drop<Q, M>(run: TurnCalls<Q, M>): void {
    run.wait = [];
    run.sent = [];
  }

  export function stop<Q, M>(run: TurnCalls<Q, M>, why: string | null): void {
    run.halt.abort(why);
    run.call?.stop();
  }

}
