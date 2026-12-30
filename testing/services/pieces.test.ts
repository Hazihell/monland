import { DIR } from "../home.ts";
import { afterAll, beforeAll, expect, setSystemTime, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Addons } from "../../core/addons/addons.ts";
import { Owner } from "../../core/auth/auth.ts";
import { Memory } from "../../core/memory/memory.ts";
import { Team } from "../../core/team/team.ts";
import { Tools } from "../../core/tools/tools.ts";
import type { Out } from "../../protocol/model.ts";
import { placed } from "../addons.ts";
import { mon_id } from "../ids.ts";
import { ROOT, until } from "../rig.ts";

const TOOLS = Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, [Addons.TOOL]);
const M = mon_id("m");
const PIECE = 'const lit = { italic: true };\nexport const Menu = () => <b className={"px-7 text-destructive md:grid " + Object.keys(lit).join(" ")}>Row</b>;\nexport const Page = () => <p>Page</p>;\n';

let COOKIE = "";

beforeAll(async () => {
  Team.open();
  const log = spyOn(console, "log").mockImplementation(() => {});
  Owner.cli();
  const code = /Sign-in code: (\d{6})/.exec(String(log.mock.calls[0][0]))?.[1] ?? "";
  log.mockRestore();
  const res = await Owner.http(new Request("http://127.0.0.1:8788/auth", { method: "POST", body: new URLSearchParams({ code, to: "/" }) }), { logins: () => new Set(), tell: () => {}, end: () => {} });
  COOKIE = /^monland=[^;]+/.exec(res?.headers.get("set-cookie") ?? "")?.[0] ?? "";
  const mem = Memory.load(DIR + "/mons/m", () => ({ system: "", own: "", searches: 0, server: "" }), () => {});
  TOOLS.mons.set(M, { mem, note: () => {}, report: () => {}, timed: () => {}, ran: () => {}, manages: () => true });
  await Addons.boot(TOOLS, 8788, { uses: () => Promise.resolve(null), says: () => Promise.resolve(null), file: () => null, leads: () => true, put: () => {}, whose: () => null, links: { owed: () => [], taken: () => {}, runs: () => [] } });
});

afterAll(async () => {
  await Promise.all(fs.readdirSync(path.join(DIR, "addons")).map((id) => addon("off", { id })));
});

function addon(action: string, more: Record<string, unknown> = {}): Promise<Out> {
  return Tools.call(TOOLS, M, { id: crypto.randomUUID(), name: "addon", args: { action, ...more } }, new AbortController().signal);
}

async function request(at: string, body?: unknown, cookie = COOKIE): Promise<{ status: number; type: string; text: string; said: Record<string, unknown> }> {
  const req = new Request("http://127.0.0.1:8788" + at, { method: body === undefined ? "GET" : "POST", headers: { cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const p = new URL(req.url).pathname;
  const res = await Addons.ROUTES.find((r) => r.path.test(p))?.run(req, p, TOOLS) ?? new Response("no route", { status: 404 });
  const [text, type] = [await res.text(), res.headers.get("content-type") ?? ""];
  const said: unknown = type.startsWith("application/json") ? JSON.parse(text) : {};
  return { status: res.status, type, text, said: said as Record<string, unknown> };
}

function src(id: string): string {
  return Addons.pieces().find((piece) => piece.addon === id)?.src ?? "";
}

async function installed(id: string, code = PIECE, places?: string[]): Promise<Out> {
  return await addon("install", { url: placed(id, code, places) });
}

test("a piece is served to a signed-in browser by what is in it, and to no one once its addon is off, until it is on again", async () => {
  expect((await installed("served")).text).toContain(", in the app in the mon menu and a page: ");
  const at = src("served");
  expect(await request(at)).toMatchObject({ status: 200, type: "text/javascript;charset=utf-8" });
  expect(await request(at, undefined, "")).toMatchObject({ status: 403 });
  expect(await request(at.replace(/\w+\.js$/, "other.js"))).toMatchObject({ status: 404 });

  await addon("off", { id: "served" });
  expect(src("served")).toBe("");
  expect(await request(at)).toMatchObject({ status: 404 });
  await addon("on", { id: "served" });
  expect(src("served")).toBe(at);
});

test("a piece brings the look of the classes it uses, for itself alone, and takes React from the page", async () => {
  await installed("styled");
  const { text } = await request(src("styled"));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "piece-")), "piece.js");
  fs.writeFileSync(file, text);
  Object.assign(globalThis, { $monland: () => Promise.resolve({ "react/jsx-runtime": {} }) });
  const { css } = await import(file) as { css: string };

  expect(text.split("\n")[0]).toBe('const $shared = await globalThis.$monland(["react/jsx-runtime"], "styled");');
  expect(css).toContain('[data-addon="styled"] .text-destructive {');
  expect(css).toContain('[data-addon="styled"] .md\\:grid {');
  expect(css).toContain('[data-addon="styled"] .italic {');
  expect(css.split("\n").filter((line) => /\.[a-z].*\{$/.test(line) && !line.includes('[data-addon="styled"]'))).toEqual([]);
});

test("an install of a piece that can't be shown is refused, with why, and leaves the one before", async () => {
  for (const [id, code, why] of [
    ["unbuilt", "export const Menu = <;", "Expected JSX element name"],
    ["lacking", "export const Menu = () => null;", "it doesn't export Page, as its places say"],
    ["missing", 'import "left-pad";\n' + PIECE, 'Could not resolve: "left-pad"'],
    ["sheeted", 'import "./monland.css";\n' + PIECE, "Could not resolve"],
  ]) {
    const got = await installed(id, code);
    expect([id, got.fail, got.text.startsWith("its app.tsx can't be shown: "), got.text.includes(why)]).toEqual([id, true, true, true]);
    expect(fs.existsSync(path.join(DIR, "addons", id))).toBe(false);
  }
  expect(await installed("menu-only", "export const Menu = () => null;", ["menu"])).toMatchObject({ fail: false });
});

test("a piece's call runs in its addon's process, only when addon.json has it, with the input it says, while the addon is on", async () => {
  await installed("asked");
  const ask = (more: object, id = "asked") => request("/api/addons/" + id + "/call", { mon: "m", name: "says", input: { text: "hi" }, ...more });

  expect(JSON.parse(String((await ask({})).said.text))).toMatchObject(["hi", null, "m", expect.any(Number)]);
  expect(await ask({ name: "fails" })).toMatchObject({ status: 400, said: { error: "no lamps left" } });
  expect(await ask({ name: "echo" })).toMatchObject({ status: 400, said: { error: "asked's addon.json has no app call echo." } });
  expect(await ask({ input: { text: 1 } })).toMatchObject({ status: 400 });
  expect(await ask({ mon: "nobody" })).toMatchObject({ status: 400, said: { error: "There is no mon nobody." } });
  expect(await request("/api/addons/asked/call", { mon: "m", name: "says", input: {} }, "")).toMatchObject({ status: 403 });
  await addon("off", { id: "asked" });
  expect(await ask({})).toMatchObject({ status: 400, said: { error: "The addon asked is off." } });
});

test("new with app makes a row and a page that work and pass their check, a save is live by itself, and one that doesn't build leaves the last good piece", async () => {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "author-")), "drawn");
  await addon("new", { folder, app: true });
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(folder, "node_modules"));
  await addon("dev", { folder });
  expect(await addon("check", { folder })).toMatchObject({ fail: false, text: expect.stringContaining("Its cards in your chat, its places in the app and its settings") as string });
  expect((await request("/api/addons/drawn/call", { mon: "m", name: "greeting", input: {} })).said).toEqual({ text: "Hello" });

  const first = src("drawn");
  expect((await request(first)).text).toContain('name: "Drawn"');
  const code = fs.readFileSync(path.join(folder, "app.tsx"), "utf8");
  fs.writeFileSync(path.join(folder, "app.tsx"), code.replace("It greets with", "It says"));
  const second = await until("the save live", () => src("drawn") !== first && src("drawn"));
  expect((await request(second)).text).toContain("It says");
  fs.writeFileSync(path.join(folder, "app.tsx"), "export const Menu = <;");
  const check = await addon("check", { folder });
  expect(check).toMatchObject({ fail: true });
  expect(check.text).toContain("so the last version that did goes on: its app.tsx can't be shown: ");
  expect(src("drawn")).toBe(second);
});

test("a preview, with no sign-in, serves its own piece and answers only its calls that read, for an hour, with no secret", async () => {
  await installed("not-seen");
  const folder = placed("seen", PIECE);
  await addon("dev", { folder });
  await request("/api/addons/seen/settings", { set: { token: "tok-of-mine" } });
  const at = "/api/previews/" + (/preview\/(\S+)/.exec((await addon("check", { folder })).text)?.[1] ?? "");
  const ask = (name: string, input: object = { text: "is it tok-of-mine?" }, to = at) => request(to + "/call", { mon: "", name, input }, "");

  const { piece } = (await request(at, undefined, "")).said as { piece: { src: string } };
  expect(piece).toMatchObject({ addon: "seen", places: ["menu", "page"], src: expect.stringContaining(at + "/piece/") as string });
  expect(await request(piece.src, undefined, "")).toMatchObject({ status: 200, type: "text/javascript;charset=utf-8" });
  expect(JSON.parse(String((await ask("says")).said.text))).toMatchObject(["is it ***?", null, "m", expect.any(Number)]);
  expect((await ask("fails")).status).toBe(403);
  expect((await ask("post")).status).toBe(403);
  expect((await ask("says", {}, "/api/previews/" + crypto.randomUUID())).status).toBe(404);
  expect((await request(src("not-seen").replace("/api/addons/not-seen", at), undefined, "")).status).toBe(404);
  expect((await request("/api/addons/not-seen/call", { mon: "m", name: "says", input: {} }, "")).status).toBe(403);

  setSystemTime(Date.now() + 3601e3);
  const late = [await request(at, undefined, ""), await request(piece.src, undefined, ""), await ask("says")];
  setSystemTime();
  expect(late.map((res) => res.status)).toEqual([404, 404, 404]);
});
