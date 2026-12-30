import * as fs from "node:fs";
import * as zlib from "node:zlib";
import babel from "@rolldown/plugin-babel";
import tailwind from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { build, defineConfig, type InlineConfig, type Plugin, type ProxyOptions } from "vite";

// the page talks to a Monland server: MONLAND_SERVER names the one a dev or preview
// run passes its calls to
const to = process.env.MONLAND_SERVER;
const paths = ["/api", "/auth", "/media", "/image"];
const proxy: Record<string, ProxyOptions> = to === undefined ? {} : { ...Object.fromEntries(paths.map((path) => [path, { target: to }])), "/ws": { target: to, ws: true } };

const DIST = "ui/dist";

// the server builds the classes of an addon's piece from these (core/addons/pieces.ts)
const TOKENS = ["node_modules/tw-animate-css/dist/tw-animate.css", "node_modules/shadcn/dist/tailwind.css", "ui/src/kit/theme.css", "ui/src/tokens.css"];

// a build of its own, so it shares no file with the app: the service worker
// keeps the app's. Its script is loaded as a classic one, not a module
const DOOR: InlineConfig = {
  configFile : false,
  root       : "ui",
  base       : "/auth/",
  publicDir  : false,
  logLevel   : "warn",
  plugins    : [tailwind()],
  build      : { outDir: "dist/auth", assetsDir: "", assetsInlineLimit: 0, cssCodeSplit: true, rollupOptions: { input: ["ui/src/door.ts", "ui/src/door.css"], output: { format: "es", entryFileNames: "[name]-[hash].js" } } },
};

// the build's files as core/http/files.ts imports them, each a file Bun compiles
// into the program: dist/files.ts, a map from the path a browser asks to
// the file. Each script and style also comes brotli'd at its best (NAME.br),
// too slow to do as the server starts
function files(): Plugin {
  return {
    name: "monland-files",
    apply: "build",
    async closeBundle() {
      await build(DOOR);
      for (const file of ["/assets/", "/auth/"].flatMap((folder) => fs.readdirSync(DIST + folder).map((name) => DIST + folder + name)).filter((file) => /\.(js|css)$/.test(file))) {
        fs.writeFileSync(file + ".br", zlib.brotliCompressSync(fs.readFileSync(file), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }));
      }
      const names = fs.readdirSync(DIST, { recursive: true, encoding: "utf8" }).filter((name) => !["files.ts", "tokens.css"].includes(name) && fs.statSync(DIST + "/" + name).isFile()).map((name) => name.replaceAll("\\", "/")).sort();
      fs.writeFileSync(DIST + "/tokens.css", TOKENS.map((file) => fs.readFileSync(file, "utf8").replace(/^@import .*\n/gm, "")).join("\n"));
      const imports = names.map((name, k) => `import f${k} from "./${name}" with { type: "file" };`);
      const map = names.map((name, k) => `  ${JSON.stringify("/" + name)}: f${k},`);
      fs.writeFileSync(DIST + "/files.ts", ["// @ts-nocheck", ...imports, "", "export default {", ...map, "};", ""].join("\n"));
    },
  };
}

// the first screen's text is in this font: the page asks for it with the
// style, not once the style is read
const FIRST_FONT = "HankenGrotesk";

function preload(): Plugin {
  return {
    name: "monland-preload",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: (_html, { bundle }) => Object.keys(bundle ?? {}).filter((name) => name.includes(FIRST_FONT) && name.endsWith(".woff2")).map((name) => ({
        tag: "link", attrs: { rel: "preload", href: "/" + name, as: "font", type: "font/woff2", crossorigin: "" }, injectTo: "head",
      })),
    },
  };
}

// a Phosphor icon brings its six weights, each its own drawing: the app
// draws these three, and the others stay out of the build
const DRAWN = ["regular", "bold", "fill"];
const WEIGHT = /  \[\n    "([a-z]+)",\n[\s\S]*?\n  \],?\n/g;

function weights(): Plugin {
  return {
    name: "monland-weights",
    transform(code, id) {
      return id.includes("@phosphor-icons/react/dist/defs/") ? code.replace(WEIGHT, (entry, weight: string) => (DRAWN.includes(weight) ? entry : "")) : null;
    },
  };
}

export default defineConfig({
  root    : "ui",
  plugins : [react(), babel({ presets: [reactCompilerPreset()] }), tailwind(), weights(), preload(), files()],
  resolve : { tsconfigPaths: true },
  server  : { proxy },
  preview : { proxy },
});
