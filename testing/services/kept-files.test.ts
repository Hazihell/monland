import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Client } from "../../core/devices/devices.ts";
import { ChatGPT } from "../../core/model/model.ts";

test("a ChatGPT sign-in file missing one of its tokens is refused by name, its tokens never quoted; a whole one, with keys of a later version, reads", () => {
  const file = path.join(DIR, "chatgpt.json");
  const tokens = { id_token: "id-secret", access_token: "access-secret", refresh_token: "refresh-secret", account_id: "acc-1" };
  fs.writeFileSync(file, JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { ...tokens, account_id: undefined }, last_refresh: "2026-12-01T00:00:00.000Z" }));
  expect(() => ChatGPT.load()).toThrow(new Error("this version can't read " + file + ": tokens.account_id: Invalid input: expected string, received undefined"));
  fs.writeFileSync(file, "{ \"tokens\": { \"access_token\": \"access-secret");
  expect(() => ChatGPT.load()).toThrow(new Error("this version can't read " + file + ": it isn't JSON"));
  fs.writeFileSync(file, JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, later: 1, tokens, last_refresh: "2026-12-01T00:00:00.000Z" }));
  expect(ChatGPT.load()).toEqual({ tokens, last_refresh: "2026-12-01T00:00:00.000Z" });
});

test("a device's file this version can't read is refused by name rather than taken for none, which a sign-in would write over", () => {
  const dir = path.join(os.homedir(), ".config", "monhive");
  const file = path.join(dir, "device.json");
  expect(Client.read()).toEqual({});
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ name: "box", token: 5 }));
  expect(() => Client.read()).toThrow(new Error("this version can't read " + file + ": token: Invalid input: expected string, received number"));
});
