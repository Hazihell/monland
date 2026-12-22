import { DIR } from "../home.ts";
import { beforeEach, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Vault } from "../../core/vault/vault.ts";
import { err_why } from "../../lib/err.ts";

const FILE = path.join(DIR, "vault.json");

type Ring = NonNullable<Parameters<typeof Vault.on>[0]>;

function ring(): { has: Map<string, string>; ring: Ring } {
  const has = new Map<string, string>();
  return { has, ring: {
    get: ({ service, name }) => Promise.resolve(has.get(service + " " + name) ?? null),
    set: ({ service, name, value }) => Promise.resolve(void has.set(service + " " + name, value)),
  } };
}

const NONE: Ring = { get: () => Promise.reject(new Error("no keyring here")), set: () => Promise.reject(new Error("no keyring here")) };

function why(opening: Promise<string>): Promise<string> {
  return opening.then(() => "", err_why);
}

beforeEach(() => fs.rmSync(FILE, { force: true }));

test("a sealed text opens for its owner and name only, and neither it nor a second sealing of it shows the text or repeats", async () => {
  const vault = Vault.on(NONE);
  const sealed = await Vault.seal(vault, "browser", "example.com", "hunter2");

  expect(await Vault.open(vault, "browser", "example.com", sealed)).toBe("hunter2");
  expect(await why(Vault.open(vault, "other", "example.com", sealed))).toContain("doesn't open");
  expect(await why(Vault.open(vault, "browser", "example.org", sealed))).toContain("doesn't open");
  expect(Buffer.from(sealed, "base64").toString("latin1")).not.toContain("hunter2");
  expect(await Vault.seal(vault, "browser", "example.com", "hunter2")).not.toBe(sealed);
});

test("with no keyring the key is in a file only its owner reads, and a later start opens with it", async () => {
  const sealed = await Vault.seal(Vault.on(NONE), "a", "b", "text");

  expect(fs.statSync(FILE).mode & 0o777).toBe(0o600);
  expect(await Vault.open(Vault.on(NONE), "a", "b", sealed)).toBe("text");
});

test("with a keyring the key is there and not in the file, and two first uses at once make one key", async () => {
  const { has, ring: here } = ring();
  const vault = Vault.on(here);
  const [one, two] = await Promise.all([Vault.seal(vault, "a", "1", "one"), Vault.seal(vault, "a", "2", "two")]);

  expect(has.size).toBe(1);
  expect(fs.readFileSync(FILE, "utf8")).not.toContain([...has.values()][0]);
  const later = Vault.on(here);
  expect([await Vault.open(later, "a", "1", one), await Vault.open(later, "a", "2", two)]).toEqual(["one", "two"]);
});

test("a keyring that no longer answers fails the opening, makes no new key, and opens once it answers again", async () => {
  const { ring: here } = ring();
  const sealed = await Vault.seal(Vault.on(here), "a", "b", "text");
  const file = fs.readFileSync(FILE, "utf8");
  let locked = true;
  const vault = Vault.on({ get: (entry) => (locked ? Promise.reject(new Error("locked")) : here.get(entry)), set: (entry) => here.set(entry) });

  expect(await why(Vault.open(vault, "a", "b", sealed))).toContain("keyring, which has the vault's key, doesn't answer: locked");
  expect(await why(Vault.seal(vault, "a", "c", "more"))).toContain("doesn't answer");
  expect(fs.readFileSync(FILE, "utf8")).toBe(file);
  locked = false;
  expect(await Vault.open(vault, "a", "b", sealed)).toBe("text");
});

test("a key file that can't be read is left as it is", async () => {
  fs.writeFileSync(FILE, "{ half");

  expect(await why(Vault.seal(Vault.on(NONE), "a", "b", "text"))).toContain("can't be read");
  expect(fs.readFileSync(FILE, "utf8")).toBe("{ half");
});
