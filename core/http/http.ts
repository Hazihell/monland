import type { ServerWebSocket } from "bun";
import { Owner } from "../auth/auth.ts";
import type { Tools } from "../tools/tools.ts";
import { FRAME, PING, QUIT, TICK, WIRE } from "../../protocol/app.ts";
import { err_why } from "../../lib/err.ts";
import { BUILD, file } from "./files.ts";
export { BUILD, FULL, full, media, room } from "./files.ts";

// mon: the chat a browser shows, by its mon's id; joined: when it linked
export type Sock = ServerWebSocket<{ who: string; tab: string; wire: string | null; host: string | null; work: string; scratch: string | null; shell: string | null; device: string | null; seen: Set<string>; active: number; mon: string; joined: number }>;

// a path the server answers, by the module that owns it; token: signed
// with a script's token, not the owner's sign-in
export type Route = { path: RegExp; token?: true; run: (req: Request, p: string, tools: Tools) => Promise<Response> | Response };

// what the app does with its links: page, the first messages of a page
// opened on a mon's chat (null: the first's); close: quit, it left for
// good; tick: after each tick has closed the links signed out
export type Links = {
  page    : (mon: string | null) => string;
  open    : (ws: Sock) => void;
  message : (ws: Sock, text: string) => void;
  close   : (ws: Sock, quit: boolean) => void;
  tick    : (kept: Set<string>) => void;
};

// what a socket may hold unsent (Bun's default, 16 MiB, drops the rest)
const BUFFER = 2 ** 31 - 1;

export const socks = new Set<Sock>();

export function serve(port: number, tools: Tools, routes: Route[], links: Links): void {
  Bun.serve<Sock["data"]>({
    port,
    hostname           : "127.0.0.1",
    idleTimeout        : 0,
    maxRequestBodySize : Infinity,
    fetch              : async (req, server) => {
      const res = await http(req, server, tools, routes, links);
      return res === undefined ? res : Owner.renamed(req, res);
    },
    websocket          : {
      maxPayloadLength         : FRAME,
      backpressureLimit        : BUFFER,
      closeOnBackpressureLimit : true,
      perMessageDeflate        : { compress: "dedicated", decompress: false },
      idleTimeout              : PING / 1000,
      open(ws: Sock) {
        if (ws.data.wire !== String(WIRE)) {
          ws.send(JSON.stringify({ $: "error", text: "This page or Monhive is older than the server: reload or reopen it (its installer gives the latest).", build: BUILD, wire: WIRE }));
          return;
        }
        socks.add(ws);
        links.open(ws);
      },
      message(ws: Sock, data) {
        links.message(ws, String(data));
      },
      close(ws: Sock, code) {
        socks.delete(ws);
        links.close(ws, code === QUIT);
      },
    },
  });
  setInterval(() => {
    const kept = Owner.kept();
    socks.forEach((sock) => {
      if (kept.has(sock.data.who)) {
        sock.send(TICK);
        return;
      }
      socks.delete(sock);
      links.close(sock, true);
      sock.close(QUIT, "signed out");
    });
    links.tick(kept);
  }, PING / 2);
}

async function http(req: Request, server: Bun.Server<Sock["data"]>, tools: Tools, routes: Route[], links: Links): Promise<Response | undefined> {
  const p = new URL(req.url).pathname;
  const away = /^(cross|same)-site$/.test(req.headers.get("sec-fetch-site") ?? "");
  if (away && (req.method !== "GET" || p.startsWith("/api/") || p === "/ws")) {
    return new Response("not from another site", { status: 403 });
  }
  try {
    const own = await Owner.http(req);
    if (own !== null) {
      return own;
    }
    if (p !== "/ws" && !p.startsWith("/image/") && !p.startsWith("/media/") && !p.startsWith("/api/")) {
      return file(p, req, links.page);
    }
    const route = routes.find((r) => r.path.test(p));
    if (route?.token === true) {
      return await route.run(req, p, tools);
    }
    if (!Owner.is(req)) {
      return new Response("sign in first", { status: 401 });
    }
    if (p === "/ws") {
      const q    = new URL(req.url).searchParams;
      const who  = Owner.hash(Owner.token(req));
      const data = { who, tab: q.get("tab") ?? "", wire: q.get("wire"), host: q.get("device"), work: q.get("work") ?? "~/.monhive/work", scratch: q.get("scratch"), shell: q.get("shell") === "PowerShell" ? "PowerShell" : null, device: null, seen: new Set<string>(), active: 0, mon: q.get("mon") ?? "", joined: Date.now() };
      return server.upgrade(req, { data }) ? undefined : new Response("upgrade failed", { status: 400 });
    }
    return route === undefined ? new Response("not found", { status: 404 }) : await route.run(req, p, tools);
  } catch (err) {
    return Response.json({ error: err_why(err) }, { status: 500 });
  }
}
