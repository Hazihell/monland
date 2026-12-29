import type { ServerWebSocket } from "bun";
import { z } from "zod";
import { Owner, type Open } from "../auth/auth.ts";
import { Locale } from "../locale/locale.ts";
import type { Tools } from "../tools/tools.ts";
import { FRAME, PING, QUIT, TICK, WIRE, type Server } from "../../protocol/app.ts";
import { err_why } from "../../lib/err.ts";
import type { DeviceName, LoginHash } from "../../lib/ids.ts";
import { BUILD, file } from "./files.ts";
export { BUILD, FULL, full, media, room } from "./files.ts";

type Link = { login: LoginHash; wire: string | null };

type Page = Link & { $: "page"; mon: string; seen: Set<string>; active: number };

export type Device = Link & { $: "device"; tab: string; host: string; device: DeviceName | null; work: string; scratch: string | null; shell: "PowerShell" | null; joined: number };

export type Sock = ServerWebSocket<Page | Device>;

export type PageSock = ServerWebSocket<Page>;

export function page(ws: Sock): ws is PageSock {
  return ws.data.$ === "page";
}

type Run = (req: Request, p: string, tools: Tools) => Promise<Response> | Response;

export type Route = { path: RegExp; script?: true; run: Run };

export function posted<B>(path: RegExp, parse: (x: unknown) => B | string, post: (body: B, req: Request, p: string, tools: Tools) => Promise<Response> | Response, run: Run): Route {
  return {
    path,
    run: async (req, p, tools) => {
      if (req.method !== "POST") {
        return run(req, p, tools);
      }
      const body = parse(await req.json().catch(() => undefined));
      return typeof body === "string" ? Response.json({ error: body }, { status: 400 }) : post(body, req, p, tools);
    },
  };
}

export function body<B>(schema: z.ZodType<B>): (x: unknown) => B | string {
  return (x) => {
    const got = schema.safeParse(x);
    return got.success ? got.data : z.prettifyError(got.error);
  };
}

export type Links = {
  opening : (mon: string | null) => string;
  open    : (ws: Sock) => void;
  message : (ws: Sock, text: string) => void;
  close   : (ws: Sock, quit: boolean) => void;
  tick    : (kept: Set<LoginHash>) => void;
};

// what a socket may hold unsent (Bun's default, 16 MiB, drops the rest)
const BUFFER = 2 ** 31 - 1;

export const socks = new Set<Sock>();

function opened(links: Links): Open {
  return {
    logins : () => new Set([...socks].map((sock) => sock.data.login)),
    tell   : (text, but) => socks.forEach((sock) => page(sock) && sock.data.login !== but && sock.send(JSON.stringify({ $: "note", text } satisfies Server))),
    end    : () => {
      const kept = Owner.kept();
      [...socks].filter((sock) => !kept.has(sock.data.login)).forEach((sock) => {
        socks.delete(sock);
        links.close(sock, true);
        sock.close(QUIT, "signed out");
      });
    },
  };
}

export function serve(port: number, tools: Tools, routes: Route[], links: Links): void {
  const open = opened(links);
  Bun.serve<Sock["data"]>({
    port,
    hostname           : "127.0.0.1",
    idleTimeout        : 0,
    maxRequestBodySize : Infinity,
    fetch              : async (req, server) => {
      const res = await http(req, server, tools, routes, links, open);
      return res === undefined ? res : Owner.cookie_renamed(req, res);
    },
    websocket          : {
      maxPayloadLength         : FRAME,
      backpressureLimit        : BUFFER,
      closeOnBackpressureLimit : true,
      perMessageDeflate        : { compress: "dedicated", decompress: false },
      idleTimeout              : PING / 1000,
      open(ws: Sock) {
        if (ws.data.wire !== String(WIRE)) {
          ws.send(JSON.stringify({ $: "error", text: "This page or Monland is older than the server: reload or reopen it (its installer gives the latest).", build: BUILD, wire: WIRE }));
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
    Owner.use_open(open.logins());
    open.end();
    socks.forEach((sock) => sock.send(TICK));
    links.tick(Owner.kept());
  }, PING / 2);
}

// a site as SameSite=Lax sees it, or wider: an address, or a name's last two parts
function site(name: string): string {
  return /^[\d.]+$|\]$/.test(name) ? name : name.split(".").slice(-2).join(".");
}

// a browser sends the cookie from every port of a host and every name of its
// site too, and may not say sec-fetch-site: some don't as they open a socket,
// none to a plain http address; a page that hides its origin says "null"
function other_page(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (origin === null || req.headers.has("sec-fetch-site")) {
    return false;
  }
  const from = URL.parse(origin);
  const own = from === null ? null : URL.parse(from.protocol + "//" + (req.headers.get("host") ?? ""));
  return origin === "null" || (from !== null && own !== null && from.host !== own.host && site(from.hostname) === site(own.hostname));
}

// a body still on its way as its browser is signed out never ends
function lasting(req: Request, owner: boolean): Request {
  if (req.body === null || !owner) {
    return req;
  }
  const body = req.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ flush: () => {
    if (!Owner.is(req)) {
      throw new Error("signed out");
    }
  } }));
  return new Request(req, { body });
}

async function http(asked: Request, server: Bun.Server<Sock["data"]>, tools: Tools, routes: Route[], links: Links, open: Open): Promise<Response | undefined> {
  const owner = Owner.is(asked);
  const req = lasting(asked, owner);
  const p = new URL(req.url).pathname;
  const signed_out = () => new Response("sign in first", { status: 401 });
  const away = /^(cross|same)-site$/.test(req.headers.get("sec-fetch-site") ?? "");
  if (away && (req.method !== "GET" || p.startsWith("/api/") || p === "/ws")) {
    return new Response("not from another site", { status: 403 });
  }
  if ((req.method !== "GET" || p === "/ws") && other_page(req)) {
    return new Response("not from another page", { status: 403 });
  }
  // another's could answer pages with headers of its choice, and so hold a window of /auth
  if (req.headers.has("service-worker") && p !== "/sw.js") {
    return new Response("not a service worker", { status: 403 });
  }
  try {
    const own = await Owner.http(req, open);
    if (own !== null) {
      return own;
    }
    const route = routes.find((r) => r.path.test(p));
    if (route === undefined && p !== "/ws" && !p.startsWith("/api/")) {
      return file(p, req, links.opening);
    }
    if (route?.script === true) {
      return await route.run(req, p, tools);
    }
    if (!Owner.is(req)) {
      return signed_out();
    }
    if (p === "/ws") {
      const q    = new URL(req.url).searchParams;
      const link = { login: Owner.login_of(req), wire: q.get("wire") };
      const host = q.get("device");
      const data: Sock["data"] = host === null
        ? { ...link, $: "page", mon: q.get("mon") ?? "", seen: new Set(), active: 0 }
        : { ...link, $: "device", tab: q.get("tab") ?? "", host, device: null, work: q.get("work") ?? "~/.monland/work", scratch: q.get("scratch"), shell: q.get("shell") === "PowerShell" ? "PowerShell" : null, joined: Date.now() };
      if (!server.upgrade(asked, { data })) {
        return new Response("upgrade failed", { status: 400 });
      }
      host === null && Locale.told(q.get("languages"), q.get("zone"));
      return undefined;
    }
    const res = route === undefined ? new Response("not found", { status: 404 }) : await route.run(req, p, tools);
    return Owner.is(req) ? res : signed_out();
  } catch (err) {
    return owner && !Owner.is(req) ? signed_out() : Response.json({ error: err_why(err) }, { status: 500 });
  }
}
