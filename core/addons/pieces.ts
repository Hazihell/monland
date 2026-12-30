import * as path from "node:path";
import { compile } from "tailwindcss";
import THEME from "tailwindcss/theme.css" with { type: "text" };
import TOKENS from "../../ui/dist/tokens.css" with { type: "text" };
import { err_why } from "../../lib/err.ts";
import { SHARED, type AddonId, type Place } from "../../protocol/addon.ts";
import { run, Store, type Code } from "./store.ts";

type Made = { js: string; hash: string };

const BUILD_MS = 30e3;

const EXPORT: Record<Place, string> = { menu: "Menu", page: "Page", head: "Head", lead: "Lead", foot: "Foot", beside: "beside", panel: "Panel", submon: "Submon", card: "Card", settings: "Settings", "settings-head": "SettingsHead", "settings-foot": "SettingsFoot" };

const MADE = new WeakMap<Code, Promise<Made | string>>();
const DONE = new WeakMap<Code, Made | string>();

export namespace Pieces {

  export async function build(code: Code, dir: string): Promise<string | null> {
    if (code.manifest.app === undefined) {
      return null;
    }
    const made = MADE.get(code) ?? make(code, dir, code.manifest.app.file, code.manifest.app.places).catch(err_why);
    MADE.set(code, made);
    const got = await made;
    DONE.set(code, got);
    return typeof got === "string" ? "its " + code.manifest.app.file + " can't be shown: " + got : null;
  }

  // lets one whose build failed be built again
  export function again(code: Code): void {
    if (typeof DONE.get(code) === "string") {
      MADE.delete(code);
      DONE.delete(code);
    }
  }

  export function of(code: Code): Made | string | undefined {
    return DONE.get(code);
  }

}

// bundling runs the macros in its code, so a process of its own does that
async function make(code: Code, dir: string, file: string, places: Place[]): Promise<Made | string> {
  const { cmd, env } = Store.bun(["build", "--target=browser", "--format=esm", ...SHARED.flatMap((name) => ["--external", name]), path.join(dir, file)]);
  const out = await run(cmd, { ...env, NODE_ENV: "production" }, dir, BUILD_MS);
  if (!out.ok) {
    return out.said.replaceAll(dir + path.sep, "");
  }
  const has = new Bun.Transpiler({ loader: "js" }).scan(out.said).exports;
  const lacks = places.map((place) => EXPORT[place]).filter((name) => !has.includes(name));
  if (lacks.length > 0) {
    return "it doesn't export " + lacks.join(" and ") + ", as its places say";
  }
  const js = await joined(out.said, code.manifest.id, places, await styles(out.said, code.manifest.id));
  return { js, hash: Bun.hash(js).toString(36) };
}

async function joined(piece: string, id: AddonId, places: Place[], css: string): Promise<string> {
  const used = new Set<string>();
  const all = new RegExp("^(" + SHARED.join("|") + ")$");
  const built = await Bun.build({ entrypoints: ["entry"], target: "browser", format: "esm", plugins: [{
    name: "monland-piece",
    setup(build) {
      build.onResolve({ filter: /^(entry|piece)$/ }, ({ path }) => ({ path, namespace: "made" }));
      build.onResolve({ filter: all }, ({ path }) => ({ path, namespace: "shared" }));
      build.onLoad({ filter: /./, namespace: "made" }, ({ path }) => ({ loader: "js", contents: path === "piece" ? piece : "export { " + places.map((place) => EXPORT[place]).join(", ") + " } from \"piece\"; export const css = " + JSON.stringify(css) + ";" }));
      build.onLoad({ filter: /./, namespace: "shared" }, ({ path }) => {
        used.add(path);
        return { loader: "js", contents: "module.exports = $shared[" + JSON.stringify(path) + "];" };
      });
    },
  }] });
  return "const $shared = await globalThis.$monland(" + JSON.stringify([...used].sort()) + ", " + JSON.stringify(id) + ");\n" + await built.outputs[0].text();
}

async function styles(js: string, id: AddonId): Promise<string> {
  const sheet = "@layer theme, base, components, utilities;\n@import \"theme\" layer(theme);\n@reference \"tokens\";\n@layer utilities { [data-addon=\"" + id + "\"] { @tailwind utilities; } }";
  const sheets = await compile(sheet, { loadStylesheet: (name) => Promise.resolve({ path: name, base: "", content: name === "theme" ? THEME : TOKENS }) });
  const text = js.replaceAll(/\\[nrt]/g, " ");
  const quoted = [/[\s"'`]+/, /[\s"`]+/, /[\s'`]+/].flatMap((ends) => text.split(ends));
  const keys = text.match(/\w+(?=:)/g) ?? [];
  return sheets.build([...new Set([...quoted, ...keys])]);
}
