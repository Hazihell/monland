// The links of a program to the processes it started that outlive it
// (holders, a command's keeper): each over the process' own socket, made
// again while the process runs, by whichever program started it or came
// after. What they say is the side's own business.

import * as net from "node:net";
import { err_why } from "../../lib/err.ts";
import { by_line } from "../../lib/json.ts";

// what: their name in the log. sock: the socket of the one of id while it's
// to be linked to; null: it isn't. hello: a link's first message. read: a
// line of theirs, null for one not known. wait: how long before try n
type Side<In, Out> = {
  what  : string;
  sock  : (id: string) => string | null;
  hello : (id: string) => Out;
  read  : (line: string) => In | null;
  got   : (id: string, msg: In) => void;
  alive : (id: string) => boolean;
  gone  : (id: string) => void;
  wait  : (n: number) => number;
};

// a link: the socket (null: none now), the tries to connect since it last
// did, the next try's timer
type Link = { sock: net.Socket | null; tries: number; timer: Timer | null };

type Links<Out> = {
  adopt  : (id: string) => void;
  link   : (id: string) => void;
  unlink : (id: string) => void;
  forget : (id: string) => void;
  send   : (id: string, msg: Out) => void;
  linked : () => string[];
};

const FAILED_RETRY = 1000;

export function links<In, Out extends object>(side: Side<In, Out>): Links<Out> {
  const all = new Map<string, Link>();

  function link_of(id: string): Link {
    const l = all.get(id) ?? { sock: null, tries: 0, timer: null };
    all.set(id, l);
    return l;
  }

  // one found at the program's start, or whose link fell: linked to again if
  // it runs, else taken as gone
  function adopt(id: string): void {
    try {
      if (side.sock(id) !== null && side.alive(id)) {
        link(id);
      } else {
        side.gone(id);
      }
    } catch (err) {
      later(id, err);
    }
  }

  function link(id: string): void {
    const to = side.sock(id);
    const l = link_of(id);
    if (to === null || l.sock !== null) {
      return;
    }
    const sock = net.createConnection(to);
    l.sock = sock;
    sock.setEncoding("utf8");
    sock.on("connect", () => {
      l.tries = 0;
      send(id, side.hello(id));
    });
    sock.on("data", by_line((line) => {
      const msg = side.read(line);
      if (msg === null || l.sock !== sock) {
        return;
      }
      try {
        side.got(id, msg);
      } catch (err) {
        later(id, err);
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
    const l = all.get(id);
    if (l === undefined) {
      return;
    }
    clearTimeout(l.timer ?? undefined);
    const sock = l.sock;
    l.sock = null;
    sock?.destroy();
  }

  function forget(id: string): void {
    unlink(id);
    all.delete(id);
  }

  function lost(id: string): void {
    const l = all.get(id);
    if (l === undefined || side.sock(id) === null) {
      return;
    }
    l.tries += 1;
    adopt_in(id, side.wait(l.tries));
  }

  function later(id: string, err: unknown): void {
    console.error("monland: " + side.what + " " + id + ": " + err_why(err));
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

  // dropped while it isn't linked: what it still needs goes with the next
  // link's first messages
  function send(id: string, msg: Out): void {
    const sock = all.get(id)?.sock;
    if (sock !== null && sock !== undefined && !sock.destroyed) {
      sock.write(JSON.stringify(msg) + "\n");
    }
  }

  return { adopt, link, unlink, forget, send, linked: () => [...all].filter(([, l]) => l.sock !== null).map(([id]) => id) };
}
