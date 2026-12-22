import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import * as config from "../../core/config/config.ts";
import type { Api, KeyRow as Key, SettingRow as Row, SettingsPage as Page } from "../../protocol/app.ts";
import { Models } from "../../core/model/model.ts";
import { Pick } from "../../lib/pick.ts";
import { BadSetting, DATA_DIR } from "../../lib/env.ts";
import { err_code, err_why } from "../../lib/err.ts";
import { VERSION } from "../../lib/version.ts";
import { body, type Route } from "../../core/http/http.ts";
import * as Chat from "../../core/chat/chat.ts";

type Out = { status: number; body: object; saved: string[]; wrote: boolean };

const BODY  = 2 ** 16;
const VALUE = 4096;
const KEY   = 16384;

const SETTLE = 200;

const TAIL = 4;
const MASK = 20;

const SAVED = body(z.object({ version: z.string(), set: z.record(z.string(), z.unknown()).default({}), keys: z.record(z.string(), z.unknown()).default({}), profiles: z.unknown().optional() }));

export namespace Settings {

  export function page(): Page {
    let file: config.File = config.file_of(null);
    let keys: Record<string, string> = {};
    let error: string | null = null;
    let snap: config.Snapshot = { file: null, keys: null, version: "" };
    try {
      snap = config.config_snapshot();
      file = config.file_of(snap.file);
    } catch (err) {
      error = "config.json can't be read (" + err_why(err).replace(/^config\.json('s)? /, "") + "): fix it on the server; nothing can be saved here till then.";
    }
    try {
      keys = config.keys_of(snap.keys);
    } catch {
      error ??= "keys.json can't be read: fix it on the server (or remove it); nothing can be saved here till then.";
    }
    const settings = config.SETTINGS.map(({ key, server_only }): Row => ({ key, value: config.config_value(file, key), def: config.config_default(file, key), from: config.config_from(file, key), web: !server_only }));
    const shown = Object.keys(config.VARS).map((name): Key => {
      const from = config.config_key_from(name, keys);
      return { name, from, tail: tail(from === "env" ? config.section("keys")[name] : keys[name] ?? "") };
    });
    const profiles = config.config_set_by("profiles") !== null ? null : file.profiles ?? {};
    return { version: snap.version, release: VERSION, settings, keys: shown, profiles, models: Models.page(), error, none: config.config_none() };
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
    const profiles = given === undefined ? undefined : given === null ? null : config.profiles_of(given);
    let snap: config.Snapshot;
    try {
      snap = config.config_snapshot();
    } catch (err) {
      return refuse(409, err_why(err) + ": fix it on the server first.");
    }
    if (sent.version !== snap.version) {
      return refuse(409, "The settings changed since this page read them (another tab, or config.json edited by hand). Reload to see them, then save again.");
    }
    let file: config.File;
    let kept: Record<string, string>;
    try {
      file = config.file_of(snap.file);
    } catch {
      return refuse(409, "config.json can't be read: fix it on the server first.");
    }
    try {
      kept = config.keys_of(snap.keys);
    } catch {
      return refuse(409, "keys.json can't be read: fix it on the server (or remove it) first.");
    }
    const changes: Partial<config.File> = {};
    for (const [key, value] of Object.entries(set)) {
      const s = config.SETTINGS.find((s) => s.key === key);
      if (s === undefined) {
        return refuse(400, "No setting " + JSON.stringify(key) + ".");
      }
      if (s.server_only) {
        return refuse(403, key + " is changed in config.json on the server only.", key);
      }
      const env = config.config_set_by(s.key);
      if (env !== null) {
        return refuse(409, env + " sets " + key + ": unset it on the server to change it here.", key);
      }
      if (value === null) {
        changes[s.key] = null;
        continue;
      }
      if (typeof value !== "string" || value.length > VALUE || /[\x00-\x1f\x7f]/.test(value)) {
        return refuse(400, "That " + key + " isn't one line of text.", key);
      }
      changes[s.key] = value.trim();
    }
    if (profiles !== undefined) {
      const env = config.config_set_by("profiles");
      if (env !== null) {
        return refuse(409, env + " sets the profiles: unset it on the server to change them here.", "profiles");
      }
      if (given !== null && profiles === null) {
        return refuse(400, "Each profile needs " + config.PROFILE_NEEDS + ".", "profiles");
      }
      changes.profiles = profiles === null || Object.keys(profiles).length === 0 ? null : profiles;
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
    const why = check({ ...file, ...changes }, changes);
    if (why !== null) {
      return refuse(400, why.error, why.key);
    }
    try {
      if (Object.keys(keys).length > 0) {
        config.keys_save(kept);
      }
      if (Object.keys(changes).length > 0) {
        config.config_save(changes);
      }
      config.config_reload();
    } catch (err) {
      const out = refuse(500, "The settings couldn't be saved (" + (err_code(err) ?? err_why(err)) + "). Reload to see what is saved.");
      return { ...out, wrote: true };
    }
    const saved = [...Object.keys(set), ...(profiles === undefined ? [] : ["profiles"]), ...Object.keys(keys).map((name) => "key." + name)];
    return { status: 200, body: { ...page(), saved }, saved, wrote: saved.length > 0 };
  }

  function check(file: config.File, changes: Partial<config.File>): { error: string; key?: string } | null {
    if ("vendors" in changes && config.config_value(file, "vendors").trim() === "") {
      return { error: "Offer at least one vendor.", key: "vendors" };
    }
    try {
      return unoffered(config.config_make(file).models, changes);
    } catch (err) {
      const text = err_why(err);
      const key = err instanceof BadSetting ? err.key : undefined;
      const pick = key === "default_model" || key === "summary_model";
      const error = pick && text.startsWith(key + " is no ") ? config.config_value(file, key) + " isn't offered by the vendors and models checked: pick another." : key === "vendors" ? "There is no vendor " + text.replace(/^vendors can't offer /, "") + "." : text + ".";
      return { error, key };
    }
  }

  function unoffered({ offer: allowed, default_model, summary_model }: ReturnType<typeof config.config_make>["models"], changes: Partial<config.File>): { error: string; key: string } | null {
    const offer = { ...Models.offer_all(), ...allowed };
    const was = config.section("models");
    const saved = [was.default_model, was.summary_model, ...Object.values(was.offer.profiles).flat()].map(Pick.vendor_model);
    const refused = (pick: Parameters<typeof Pick.refused>[0]) => Pick.refused(pick, offer, saved.includes(Pick.vendor_model(pick)));
    for (const [key, pick] of Object.entries({ default_model, summary_model })) {
      const why = key in changes && pick.profile === undefined ? refused(pick) : null;
      if (why !== null) {
        return { error: why + ".", key };
      }
    }
    for (const [name, falls] of "profiles" in changes ? Object.entries(offer.profiles) : []) {
      const why = falls.map(refused).find((no) => no !== null);
      if (why !== undefined) {
        return { error: "profile " + JSON.stringify(name) + ": " + why + ".", key: "profiles" };
      }
    }
    return null;
  }

  export const MODELS: Route = { path: /^\/api\/models$/, run: async (req) => {
    if (req.method === "POST") {
      await Models.refresh();
    }
    return Response.json(Models.page() satisfies Api["/api/models"], { headers: { "cache-control": "no-store" } });
  } };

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
    const names = config.FILES.map((f) => path.basename(f));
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
      fs.watch(DATA_DIR, (_, name) => {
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
