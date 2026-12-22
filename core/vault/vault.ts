// Vault
// =====
// FILE says for good where the key is: a keyring that doesn't answer later is
// an error, as a new key would lose what the old one sealed.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { z } from "zod";
import { write_whole } from "../write/write.ts";
import { DATA_DIR } from "../../lib/env.ts";
import { err_code, err_why } from "../../lib/err.ts";

type Ring = {
  get(entry: { service: string; name: string }): Promise<string | null>;
  set(entry: { service: string; name: string; value: string }): Promise<void>;
};

const FILE = DATA_DIR + "/vault.json";
const KEPT = z.union([z.strictObject({ key: z.base64() }), z.strictObject({ ring: z.string() })]);

const SERVICE = "monhive";
const CIPHER = "aes-256-gcm";
const [KEY, NONCE, TAG] = [32, 12, 16];
const RING_MS = 10e3;

export type Vault = { ring: Ring; key: Promise<Buffer> | null };

export namespace Vault {

  export function on(ring: Ring = Bun.secrets): Vault {
    return { ring, key: null };
  }

  export function reset(): Vault {
    fs.rmSync(FILE, { force: true });
    return on();
  }

  export async function seal(vault: Vault, owner: string, name: string, text: string): Promise<string> {
    const nonce = crypto.randomBytes(NONCE);
    const cipher = crypto.createCipheriv(CIPHER, await key(vault), nonce).setAAD(bound(owner, name));
    const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64");
  }

  export async function open(vault: Vault, owner: string, name: string, sealed: string): Promise<string> {
    const box = Buffer.from(sealed, "base64");
    const cipher = crypto.createDecipheriv(CIPHER, await key(vault), box.subarray(0, NONCE)).setAAD(bound(owner, name)).setAuthTag(box.subarray(NONCE, NONCE + TAG));
    try {
      return Buffer.concat([cipher.update(box.subarray(NONCE + TAG)), cipher.final()]).toString("utf8");
    } catch {
      throw new Error("the secret " + JSON.stringify(name) + " doesn't open with this vault's key");
    }
  }

}

function bound(owner: string, name: string): Buffer {
  return Buffer.from(JSON.stringify([owner, name]));
}

function key(vault: Vault): Promise<Buffer> {
  vault.key ??= find(vault.ring).catch((err: unknown) => {
    vault.key = null;
    throw err;
  });
  return vault.key;
}

async function find(ring: Ring): Promise<Buffer> {
  const kept = read();
  if (kept === null) {
    return await make(ring);
  }
  const text = "key" in kept ? kept.key : await in_time(ring.get({ service: SERVICE, name: kept.ring })).catch((err: unknown) => {
    throw new Error("the system's keyring, which has the vault's key, doesn't answer: " + err_why(err));
  });
  if (text === null) {
    throw new Error("the system's keyring no longer has the vault's key");
  }
  return Buffer.from(text, "base64");
}

function read(): z.infer<typeof KEPT> | null {
  let text: string;
  try {
    text = fs.readFileSync(FILE, "utf8");
  } catch (err) {
    if (err_code(err) === "ENOENT") {
      return null;
    }
    throw err;
  }
  try {
    return KEPT.parse(JSON.parse(text));
  } catch {
    throw new Error(FILE + " can't be read: put it back from a backup, or reset the vault, which loses the secrets it keeps");
  }
}

async function make(ring: Ring): Promise<Buffer> {
  const made = crypto.randomBytes(KEY);
  const value = made.toString("base64");
  const name = "vault-" + crypto.randomUUID();
  const kept = await in_time(ring.set({ service: SERVICE, name, value }).then(() => ring.get({ service: SERVICE, name }))).catch(() => null);
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  write_whole(FILE, JSON.stringify(kept === value ? { ring: name } : { key: value }) + "\n");
  return made;
}

async function in_time<T>(asked: Promise<T>): Promise<T> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error("no answer in " + RING_MS / 1e3 + " s")), RING_MS);
  try {
    return await Promise.race([asked, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}
