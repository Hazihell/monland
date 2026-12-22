import * as fs from "node:fs";
import * as os from "node:os";
import { z } from "zod";
import { get, text_of } from "../../lib/json.ts";
import { RETRY } from "../../protocol/app.ts";
import { post } from "../../lib/post.ts";
import { read_json, write_whole } from "../write/write.ts";

const DIR   = (process.env.XDG_CONFIG_HOME || os.homedir() + "/.config") + "/monhive";
const FILE  = DIR + "/device.json";
const LOCAL = "http://127.0.0.1:8788";

export const Socket = WebSocket as unknown as new (url: string, options: Bun.WebSocketOptions) => WebSocket;

const CONF = z.looseObject({ url: z.string().optional(), token: z.string().optional(), name: z.string().optional(), work: z.string().optional() });

type Conf = z.infer<typeof CONF>;

export function read(): Conf {
  return read_json(FILE, CONF) ?? {};
}

export function write(conf: Conf): void {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  write_whole(FILE, JSON.stringify(conf, null, 2) + "\n");
}

export function server(given: string | undefined, conf: Conf): string {
  return (given ?? process.env.MONHIVE_URL ?? conf.url ?? LOCAL).replace(/\/$/, "");
}

export function auth(token: string | undefined): Record<string, string> {
  return token ? { authorization: "Bearer " + token } : {};
}

export async function signed(url: string, token: string | undefined): Promise<boolean> {
  if (!token) {
    return false;
  }
  const res = await fetch(url + "/api/me", { headers: auth(token) }).catch(() => null);
  return res === null || res.status !== 401;
}

export async function login(url: string, what: string): Promise<string> {
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const out = await post(url + "/api/login", { key, what });
  const ticket = get(out, "ticket");
  if (typeof ticket !== "string") {
    fail(text_of(get(out, "error"), "no sign-in from " + url));
  }
  const link = url + "/auth?t=" + ticket;
  console.log("To sign " + what + " in to " + url + ", open this link in a browser signed in there");
  console.log("(on the server's computer, `monhive serve login` gives a code that signs a browser in):\n\n  " + link + "\n");
  console.log("and type this code: " + String(get(out, "code")) + "\n");
  const wait = { headers: auth(key), timeout: false } as RequestInit;
  while (true) {
    const done = await fetch(url + "/api/wait", wait).catch(() => null);
    const ans: unknown = (await done?.json().catch(() => ({}))) ?? {};
    if (done?.status === 410) {
      fail("the sign-in link expired: run monhive again");
    }
    if (done?.ok && get(ans, "ok")) {
      console.log("Signed in.");
      return key;
    }
    if (done?.status !== 408) {
      await Bun.sleep(RETRY);
    }
  }
}

export function fail(why: string): never {
  console.error("monhive: " + why);
  process.exit(1);
}
