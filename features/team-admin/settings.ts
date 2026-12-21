import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import * as config from "../../core/config/config.ts";
import type { Api, KeyRow as Key, SettingFrom as From, SettingRow as Row, SettingsPage as Page } from "../../protocol/app.ts";
import { LABELS } from "../../lib/pick.ts";
import { write_whole } from "../../core/write/write.ts";
import { err_code, err_why } from "../../lib/err.ts";
import { rec } from "../../lib/json.ts";
import { VERSION } from "../../lib/version.ts";
import { body, type Route } from "../../core/http/http.ts";
import * as Chat from "../../core/chat/chat.ts";

type Out = { status: number; body: object; saved: string[]; wrote: boolean };

const BODY  = 2 ** 16;
const VALUE = 4096;
const KEY   = 16384;

const PROFILES = 50;
const RANKS    = 20;
const NAME     = 60;

const SETTLE = 200;

const TAIL = 4;
const MASK = 20;

// what the settings page saves: the version of them it read, the settings
// and keys it changed (null: back to the default) and the profiles
const SAVED = body(z.object({ version: z.string(), set: z.record(z.string(), z.unknown()).default({}), keys: z.record(z.string(), z.unknown()).default({}), profiles: z.unknown().optional() }));

export namespace Settings {

  export function page(): Page {
    let file: Record<string, unknown> = {};
    let keys: Record<string, string> = {};
    let error: string | null = null;
    let snap: config.Snapshot = { file: null, keys: null, version: "" };
    try {
      snap = config.config_snapshot();
      file = config.config_file_of(snap.file);
    } catch (err) {
      error = "config.json can't be read (" + err_why(err).replace(/^config: (config\.json )?/, "") + "): fix it on the server; nothing can be saved here till then.";
    }
    try {
      keys = config.keys_of(snap.keys);
    } catch {
      error ??= "keys.json can't be read: fix it on the server (or remove it); nothing can be saved here till then.";
    }
    const settings = config.SETTINGS.map((s): Row => {
      const env = "MONHIVE_" + s.key.toUpperCase();
      const from: From = process.env[env] !== undefined ? "env" : file[s.key] !== undefined && file[s.key] !== null ? "file" : "default";
      const value = config.config_value(file, s.key);
      const def = config.config_default(file, s.key);
      return { key: s.key, value, def: def.value, why: def.why, from, env, web: !s.server_only };
    });
    const shown = Object.entries(config.VARS).map(([name, env]): Key => {
      const from = config.config_key_from(name, keys);
      const key = from === "env" ? config.KEYS[name] : keys[name] ?? "";
      return { name, env, from, tail: tail(key) };
    });
    const profiles = process.env.MONHIVE_PROFILES !== undefined ? null : profiles_in(file.profiles) ?? {};
    return { version: snap.version, release: VERSION, settings, keys: shown, profiles, error, none: config.config_none() };
  }

  function tail(key: string): string {
    const plain = key.replace(/[^A-Za-z0-9]/g, "");
    return plain.length >= MASK ? plain.slice(-TAIL) : "";
  }

  export async function save(req: Request): Promise<Out> {
    const refuse = (status: number, error: string, key?: string): Out => ({ status, body: { error, key }, saved: [], wrote: false });
    if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) {
      return refuse(415, "Settings are saved as JSON.");
    }
    if (Number(req.headers.get("content-length") ?? 0) > BODY) {
      return refuse(413, "Too large.");
    }
    const text = await req.text();
    if (text.length > BODY) {
      return refuse(413, "Too large.");
    }
    let x: unknown;
    try {
      x = JSON.parse(text);
    } catch {
      return refuse(400, "Not JSON.");
    }
    const sent = SAVED(x);
    if (typeof sent === "string") {
      return refuse(400, sent);
    }
    const { set, keys, profiles: given } = sent;
    const profiles = given === undefined ? undefined : given === null ? null : profiles_in(given);
    let snap: config.Snapshot;
    try {
      snap = config.config_snapshot();
    } catch (err) {
      return refuse(409, err_why(err).replace(/^config: /, "") + ": fix it on the server first.");
    }
    if (sent.version !== snap.version) {
      return refuse(409, "The settings changed since this page read them (another tab, or config.json edited by hand). Reload to see them, then save again.");
    }
    let file: Record<string, unknown>;
    let kept: Record<string, string>;
    try {
      file = config.config_file_of(snap.file);
    } catch {
      return refuse(409, "config.json can't be read: fix it on the server first.");
    }
    try {
      kept = config.keys_of(snap.keys);
    } catch {
      return refuse(409, "keys.json can't be read: fix it on the server (or remove it) first.");
    }
    const next = { ...file };
    for (const [key, value] of Object.entries(set)) {
      const s = config.SETTINGS.find((s) => s.key === key);
      const env = "MONHIVE_" + key.toUpperCase();
      if (s === undefined) {
        return refuse(400, "No setting " + JSON.stringify(key) + ".");
      }
      if (s.server_only) {
        return refuse(403, key + " is changed in config.json on the server only.", key);
      }
      if (process.env[env] !== undefined) {
        return refuse(409, env + " sets " + key + ": unset it on the server to change it here.", key);
      }
      if (value === null) {
        delete next[key];
        continue;
      }
      if (typeof value !== "string" || value.length > VALUE || /[\x00-\x1f\x7f]/.test(value)) {
        return refuse(400, "That " + key + " isn't one line of text.", key);
      }
      next[key] = value.trim();
    }
    if (profiles !== undefined) {
      if (process.env.MONHIVE_PROFILES !== undefined) {
        return refuse(409, "MONHIVE_PROFILES sets the profiles: unset it on the server to change them here.", "profiles");
      }
      if (given !== null && profiles === null) {
        return refuse(400, "Each profile needs a name (up to " + NAME + " characters, no \":\") and one to " + RANKS + " models.", "profiles");
      }
      if (profiles === null || Object.keys(profiles).length === 0) {
        delete next.profiles;
      } else {
        next.profiles = profiles;
      }
    }
    for (const [name, value] of Object.entries(keys)) {
      if (!Object.hasOwn(config.VARS, name)) {
        return refuse(400, "No key " + JSON.stringify(name) + ".");
      }
      const env = config.VARS[name];
      if (config.config_key_from(name, kept) === "env") {
        return refuse(409, env + " sets the " + name + " key: unset it on the server to change it here.", "key." + name);
      }
      if (value === null) {
        delete kept[name];
        continue;
      }
      const key = typeof value === "string" ? value.trim() : "";
      if (key.length === 0 || key.length > KEY || !/^[\x21-\x7e]+$/.test(key)) {
        return refuse(400, "That doesn't look like a " + name + " key (one word, no spaces).", "key." + name);
      }
      kept[name] = key;
    }
    const why = check(next, new Set([...Object.keys(set), ...(profiles === undefined ? [] : ["profiles"])]));
    if (why !== null) {
      return refuse(400, why.error, why.key);
    }
    try {
      if (Object.keys(keys).length > 0) {
        write_whole(config.KEYS_PATH, config.keys_text(kept), 0o600);
      }
      if (Object.keys(set).length > 0 || profiles !== undefined) {
        const mode = snap.file === null ? 0o600 : fs.statSync(config.FILE_PATH).mode & 0o777;
        write_whole(config.FILE_PATH, JSON.stringify(next, null, 2) + "\n", mode);
      }
      config.config_reload();
    } catch (err) {
      const out = refuse(500, "The settings couldn't be saved (" + (err_code(err) ?? err_why(err).replace(/^config: /, "")) + "). Reload to see what is saved.");
      return { ...out, wrote: true };
    }
    const saved = [...Object.keys(set), ...(profiles === undefined ? [] : ["profiles"]), ...Object.keys(keys).map((name) => "key." + name)];
    return { status: 200, body: { ...page(), saved }, saved, wrote: saved.length > 0 };
  }

  function profiles_in(x: unknown): Record<string, string[]> | null {
    const all = Object.entries(record(x));
    if (x === null || typeof x !== "object" || Array.isArray(x) || all.length > PROFILES) {
      return null;
    }
    const line = (t: unknown): t is string => typeof t === "string" && t.trim() !== "" && t.length <= VALUE && !/[\x00-\x1f\x7f]/.test(t);
    const out: Array<[string, string[]]> = [];
    for (const [name, list] of all) {
      const key = name.trim();
      if (!line(key) || key.length > NAME || key.includes(":") || key === "__proto__" || out.some(([k]) => k === key) || !Array.isArray(list) || list.length === 0 || list.length > RANKS || !list.every(line)) {
        return null;
      }
      out.push([key, list.map((m) => m.trim())]);
    }
    return Object.fromEntries(out);
  }

  function record(x: unknown): Record<string, unknown> {
    return rec(x) ? x : {};
  }

  function check(file: Record<string, unknown>, changed: Set<string>): { error: string; key?: string } | null {
    if (changed.has("vendors") && config.config_value(file, "vendors").trim() === "") {
      return { error: "Offer at least one vendor.", key: "vendors" };
    }
    const models = config.config_value(file, "models").split(",").map((m) => m.trim());
    const unknown = models.find((m) => !LABELS.includes(m));
    if (changed.has("models") && unknown !== undefined) {
      return { error: unknown === "" ? "Offer at least one model." : "There is no model " + unknown + ".", key: "models" };
    }
    try {
      config.config_make(file);
    } catch (err) {
      const text = err_why(err).replace(/^config: /, "");
      const key = text.startsWith("profile") ? "profiles" : config.SETTINGS.find((s) => text.startsWith(s.key + " "))?.key;
      const pick = key === "default_model" || key === "summary_model";
      const error = pick ? config.config_value(file, key) + " isn't offered by the vendors and models checked: pick another." : key === "vendors" ? "There is no vendor " + text.replace(/^vendors can't offer /, "") + "." : text + ".";
      return { error, key };
    }
    return null;
  }

  export const ROUTE: Route = { path: /^\/api\/settings$/, run: settings };

  async function settings(req: Request): Promise<Response> {
    const fresh = { "cache-control": "no-store" };
    if (req.method === "GET") {
      Chat.follow();
      return Response.json(page() satisfies Api["/api/settings"], { headers: fresh });
    }
    if (req.method !== "POST") {
      return new Response("settings are read or saved", { status: 405 });
    }
    const out = await save(req);
    if (out.saved.length > 0) {
      console.log("monhive: settings saved: " + out.saved.join(", "));
    }
    if (out.wrote) {
      Chat.offer_all();
      Chat.change_all();
    }
    return Response.json(out.body, { status: out.status, headers: fresh });
  }

  // an editor or Settings saves by moving a new file over the old one,
  // which a watch on the file itself stops seeing
  export function watch(): void {
    const names = [config.FILE_PATH, config.KEYS_PATH].map((f) => path.basename(f));
    const off = (err: unknown) => console.error("monhive: settings saved by hand apply after a restart: " + err_why(err));
    let settle: Timer | undefined;
    const reload = () => {
      try {
        config.config_reload();
        Chat.offer_all();
      } catch (err) {
        console.error("monhive: the settings changed on disk, but " + err_why(err) + "; the ones before stay");
      }
    };
    try {
      fs.watch(config.DIR, (_, name) => {
        if (name === null || names.includes(path.basename(name))) {
          clearTimeout(settle);
          settle = setTimeout(reload, SETTLE);
        }
      }).on("error", off);
    } catch (err) {
      off(err);
    }
  }

}
