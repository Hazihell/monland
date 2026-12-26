import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { environment } from "../../lib/env.ts";
import { err_why } from "../../lib/err.ts";
import { manifest_read } from "../../protocol/addon.ts";
import { Pieces } from "./pieces.ts";
import { program, run, Store, type Code } from "./store.ts";

const TEMPLATE = path.join(import.meta.dir, "template");
const PACK = /^template-[a-z0-9]+\.tgz$/;
const LIBRARY = "monland.ts";
const MODULES = "node_modules";

const GIT_MS   = 10e3;
const BUILD_MS = 30e3;
const TYPES_MS = 120e3;
const TYPES_MOST = 6000;

// files the same for this long are saved whole
const SETTLE_MS = 200;
const TRIES     = 20;

type Seen = { files: string[]; mark: string };

export type Copied = { dir: string; mark: string; program: Code | string };

// the folder an author writes an addon in: theirs, so only made() writes to it
export namespace Folder {

  export function at(given: string): string | null {
    const dir = given.trim().replace(/^~(?=\/)/, os.homedir());
    return path.isAbsolute(dir) && !/^[\\/]{2}/.test(dir) ? path.resolve(dir) : null;
  }

  export async function made(dir: string, app: boolean): Promise<{ said: string } | string> {
    const files = await template(app);
    const has = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name !== ".git") : [];
    if (has.includes("addon.json")) {
      fs.writeFileSync(path.join(dir, LIBRARY), files.get(LIBRARY) ?? "");
      return { said: dir + " has an addon already: its " + LIBRARY + " is now this Monland's, and the rest is as it was." };
    }
    if (has.length > 0) {
      return dir + " has other files in it: name a new folder.";
    }
    const id = path.basename(dir);
    const name = id.charAt(0).toUpperCase() + id.slice(1).replaceAll("-", " ");
    const manifest = (files.get("addon.json") ?? "").replace('"template"', JSON.stringify(id)).replace('"Template"', JSON.stringify(name));
    const why = manifest_read(manifest);
    if (typeof why === "string") {
      return "The folder's name is the addon's id: " + why;
    }
    fs.mkdirSync(dir, { recursive: true });
    files.set("addon.json", manifest).forEach((text, file) => fs.writeFileSync(path.join(dir, file), text));
    const git = await run(["git", "init", "--quiet", dir], environment(), dir, GIT_MS);
    return git.ok ? { said: dir + " has a working addon, " + id + ": " + [...files.keys()].sort().join(", ") + "." } : "git couldn't make a repo of " + dir + ": " + git.said;
  }

  export async function seen(dir: string): Promise<Seen | string> {
    const got = await run(["git", "-C", dir, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"], environment(), "/", GIT_MS);
    if (!got.ok) {
      return "git can't list the files of " + dir + ": " + got.said;
    }
    const hash = new Bun.CryptoHasher("sha1");
    const files = [...got.said.split("\0"), MODULES].filter((file) => {
      const at = file === "" ? undefined : fs.lstatSync(path.join(dir, file), { throwIfNoEntry: false });
      at !== undefined && hash.update([file, at.size, at.ctimeMs].join("\0") + "\0");
      return at !== undefined && file !== MODULES && !at.isDirectory();
    });
    return { files, mark: hash.digest("hex") };
  }

  export async function copied(dir: string, id?: string): Promise<Copied | string> {
    let why = "its files keep changing";
    for (let left = TRIES; left > 0; left--) {
      const first = await seen(dir);
      if (typeof first === "string") {
        return first;
      }
      await Bun.sleep(SETTLE_MS);
      if (!await same(dir, first)) {
        continue;
      }
      const to = Store.fresh();
      const code = path.join(to, "code");
      try {
        for (const file of first.files) {
          await fs.promises.cp(path.join(dir, file), path.join(code, file), { verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
        }
        if (await same(dir, first)) {
          const modules = path.join(dir, MODULES);
          fs.mkdirSync(code, { recursive: true });
          fs.existsSync(modules) && fs.symlinkSync(modules, path.join(code, MODULES), "junction");
          return { dir: to, mark: first.mark, program: await built(code, id) };
        }
      } catch (err) {
        why = err_why(err);
      }
      Store.drop(to);
    }
    return "The files of " + dir + " can't be copied: " + why;
  }

  // what tsc finds wrong; null: nothing
  export async function types(dir: string): Promise<string | null> {
    if (!fs.existsSync(path.join(dir, MODULES, "typescript"))) {
      return null;
    }
    const { cmd, env } = Store.bun(["run", "--silent", "--bun", "tsc", "--noEmit", "-p", "."]);
    const got = await run(cmd, env, dir, TYPES_MS, TYPES_MOST);
    return got.ok ? null : got.said;
  }

  export async function old_library(dir: string): Promise<boolean> {
    const own = path.join(dir, LIBRARY);
    return fs.existsSync(own) && fs.readFileSync(own, "utf8") !== (await template(false)).get(LIBRARY);
  }

  export async function uncommitted(dir: string): Promise<string> {
    return (await run(["git", "-C", dir, "status", "--porcelain", "--", "."], environment(), "/", GIT_MS)).said;
  }

}

async function same(dir: string, was: Seen): Promise<boolean> {
  const now = await Folder.seen(dir);
  return typeof now !== "string" && now.mark === was.mark;
}

// what can be told without running it, so the version that runs goes on
async function built(code: string, id?: string): Promise<Code | string> {
  const got = program(code, id);
  if (typeof got === "string") {
    return got;
  }
  return await Pieces.build(got, code) ?? (got.manifest.main === undefined ? got : await main_built(got, code, got.manifest.main));
}

async function main_built(got: Code, code: string, main: string): Promise<Code | string> {
  const { cmd, env } = Store.bun(["build", "--target=bun", "--packages=external", "--outdir", path.join(code, "..", "built"), path.join(code, main)]);
  const out = await run(cmd, env, code, BUILD_MS);
  return out.ok ? got : "it doesn't build: " + out.said.replaceAll(code + path.sep, "");
}

async function template(app: boolean): Promise<Map<string, string>> {
  const files = await packed();
  if (!app) {
    files.delete("app.tsx");
    files.set("addon.json", (files.get("addon.json") ?? "").replace(/,\n {2}"app": [^]*\n {2}\}(?=\n\}\n$)/, ""));
    files.set("main.ts", (files.get("main.ts") ?? "").replace(/^ +greeting: .*\n/m, ""));
  }
  return files;
}

async function packed(): Promise<Map<string, string>> {
  const pack = Bun.embeddedFiles.find((file) => "name" in file && PACK.test(String(file.name)));
  if (pack === undefined) {
    return new Map(fs.readdirSync(TEMPLATE).map((name) => [name, fs.readFileSync(path.join(TEMPLATE, name), "utf8")]));
  }
  const files = await new Bun.Archive(await pack.bytes()).files();
  return new Map(await Promise.all([...files].map(async ([name, file]): Promise<[string, string]> => [path.basename(name), await file.text()])));
}
