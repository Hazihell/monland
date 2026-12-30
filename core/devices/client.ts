import * as fs from "node:fs";
import { z } from "zod";
import { random_token } from "../../lib/ids.ts";
import { get, text_of } from "../../lib/json.ts";
import { RETRY } from "../../protocol/app.ts";
import { post } from "../../lib/post.ts";
import { read_json, write_whole } from "../write/write.ts";
import { CONFIG_HOME, ENV } from "../../lib/env.ts";

const DIR   = CONFIG_HOME + "/monland";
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
  return (given ?? ENV.MONLAND_URL ?? conf.url ?? LOCAL).replace(/\/$/, "");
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
  const key = random_token();
  const out = await post(url + "/api/login", { key, what });
  const ticket = get(out, "ticket");
  if (typeof ticket !== "string") {
    fail(text_of(get(out, "error"), "no sign-in from " + url));
  }
  const link = url + "/auth?t=" + ticket;
  const code = text_of(get(out, "code"));
  console.log("To let " + what + " in to " + url + ", open this link where you are signed in, and tap this computer's code there:\n\n  " + link + "\n\n  " + code.slice(0, 3) + " " + code.slice(3) + "\n");
  console.log("Or type the code there in Settings, Add a device. (No browser signed in? `monland serve login` on the server's computer gives a code that signs one in.)\n");
  const wait = { headers: auth(key), timeout: false } as RequestInit;
  while (true) {
    const done = await fetch(url + "/api/wait", wait).catch(() => null);
    const ans: unknown = (await done?.json().catch(() => ({}))) ?? {};
    if (done?.status === 410) {
      fail("it wasn't let in, or its code ran out: run monland again for a new one");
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
  console.error("monland: " + why);
  process.exit(1);
}
