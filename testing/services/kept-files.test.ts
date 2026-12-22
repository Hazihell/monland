import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { ChatGPT } from "../../core/model/model.ts";

const ROOT = path.resolve(import.meta.dir, "../..");

test("a ChatGPT sign-in file missing one of its tokens is refused by name, its tokens never quoted; a whole one, with keys of a later version, reads", () => {
  const file = path.join(DIR, "chatgpt.json");
  const tokens = { id_token: "id-secret", access_token: "access-secret", refresh_token: "refresh-secret", account_id: "acc-1" };
  fs.writeFileSync(file, JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { ...tokens, account_id: undefined }, last_refresh: "2026-12-01T00:00:00.000Z" }));
  expect(() => ChatGPT.load()).toThrow(new Error("this version can't read " + file + ": tokens.account_id: Invalid input: expected string, received undefined"));
  fs.writeFileSync(file, "{ \"tokens\": { \"access_token\": \"access-secret");
  expect(() => ChatGPT.load()).toThrow(new Error("this version can't read " + file + ": it isn't JSON"));
  fs.writeFileSync(file, JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, later: 1, tokens, last_refresh: "2026-12-01T00:00:00.000Z" }));
  expect(ChatGPT.load()).toEqual({ tokens, last_refresh: "2026-12-01T00:00:00.000Z" });
  fs.writeFileSync(file, JSON.stringify({ tokens: { ...tokens, account_id: null }, last_refresh: null }));
  expect(ChatGPT.load()).toEqual({ tokens: { ...tokens, account_id: "" }, last_refresh: "" });
});

test("a device's file this version can't read is refused by name rather than taken for none, which a sign-in would write over", () => {
  const conf = fs.mkdtempSync(path.join(DIR, "conf-"));
  const file = path.join(conf, "monhive", "device.json");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify({ name: "box", token: 5 }));
  const run = Bun.spawnSync([process.execPath, path.join(ROOT, "ops/cli.ts"), "device"], { env: { ...process.env, XDG_CONFIG_HOME: conf } });
  expect([run.exitCode, run.stderr.toString()]).toEqual([1, "monhive: this version can't read " + file + ": token: Invalid input: expected string, received number\n"]);
  expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ name: "box", token: 5 });
});
