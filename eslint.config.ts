import * as fs from "node:fs";
import * as path from "node:path";
import type { Linter, Rule, Scope } from "eslint";
import { defineConfig } from "eslint/config";
import hooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const UNTIL_MOVED: Record<string, string[]> = {
  "features/scripts/scripts.ts": ["features/submons/submons.ts"],
  "features/submons/brief.ts": ["features/pins/pins.ts"],
  "features/submons/cleanup.ts": ["features/todo/todo.ts"],
  "features/submons/runs.ts": ["features/todo/todo.ts"],
  "features/timers/timers.ts": ["features/submons/submons.ts"],
};

const gone = Object.keys(UNTIL_MOVED).filter((file) => !fs.existsSync(path.join(import.meta.dirname, file)));
if (gone.length > 0) {
  throw new Error("UNTIL_MOVED in eslint.config.ts names files that are gone: " + gone.join(", "));
}

function module_of(file: string): string | null {
  return /^(core|features)\/[^/]+(?=\/)/.exec(file)?.[0] ?? null;
}

const KEEPERS = ["core/commands/keeper.ts", "core/commands/within.ts"];

const KIT = "ui/src/kit/";

function why_not(file: string, target: string, type: boolean): string | null {
  const addon = /^addons\/[^/]+\//.exec(file)?.[0];
  if (addon !== undefined) {
    return target.startsWith(addon) || (type && target.startsWith("protocol/")) ? null : "An addon runs as a program of its own: it imports its own files, its own packages, and only types from protocol/.";
  }
  if (target.startsWith("addons/") && !file.startsWith("testing/")) {
    return "An addon runs as a program of its own: Monland starts it, and imports nothing from it.";
  }
  if (file.startsWith(KIT) && !target.startsWith(KIT)) {
    return "The kit knows nothing of the app: it imports only its own files in " + KIT + " and npm packages, such as Base UI and cva. What it needs from the app comes in as props or tokens.";
  }
  const [from, to] = [file, target].map((f) => (f.startsWith("ui/src/") ? "ui/src" : f.split("/")[0]));
  const home = module_of(target);
  const entry = home === null ? null : home + "/" + path.posix.basename(home) + ".ts";
  if ((from === "lib" || from === "protocol" || from === "ui/src") && !["lib", "protocol", from].includes(to)) {
    return (from === "ui/src" ? "From outside ui/, the app" : from + "/") + " imports code only from lib/ and protocol/.";
  }
  if (from === "core" && to === "features") {
    return "core/ imports no feature (" + (entry ?? target) + "): the feature registers with core/ instead.";
  }
  if (from === "features" && to === "features" && home !== module_of(file)) {
    return "A feature imports core/ entries, lib/ and protocol/, not another feature (" + (entry ?? target) + ").";
  }
  if (to === "ops" && from !== "ops") {
    return "Only ops/ imports ops/.";
  }
  if (target.startsWith("ui/") && !target.startsWith("ui/dist/") && ["core", "features", "ops"].includes(from)) {
    return "The server imports nothing from ui/ but its build: what both use goes in lib/ or protocol/.";
  }
  if (target.startsWith(KIT) && !file.startsWith(KIT) && target !== KIT + "kit.ts") {
    return "Import " + KIT + "kit.ts: from outside the kit, only its entry is imported. A piece it lacks is added there.";
  }
  if ((to === "core" || to === "features") && home === null) {
    return target + " sits in " + to + "/ itself: it goes in a module's folder, " + to + "/<module>/.";
  }
  if (home !== null && home !== module_of(file) && target !== entry && !(file === "ops/cli.ts" && KEEPERS.includes(target))) {
    return "Import " + entry + ": from outside " + home + "/, only its entry is imported.";
  }
  return null;
}

const folders: Rule.RuleModule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const file = path.relative(import.meta.dirname, context.filename).split(path.sep).join("/");
    const allowed = new Set(UNTIL_MOVED[file] ?? []);
    const seen = new Set<string>();
    const check = (node: Rule.Node, spec: unknown, type = false) => {
      if (typeof spec !== "string" || !/^(\.|@\/kit\/)/.test(spec)) {
        return;
      }
      const target = spec.startsWith("@/") ? path.posix.join("ui/src", spec.slice(2)) : path.posix.join(path.posix.dirname(file), spec);
      const why = why_not(file, target, type);
      if (why !== null && allowed.has(target)) {
        seen.add(target);
      } else if (why !== null) {
        context.report({ node, message: why });
      }
    };
    return {
      ImportDeclaration: (node) => check(node, node.source.value, "importKind" in node && node.importKind === "type"),
      ExportNamedDeclaration: (node) => check(node, node.source?.value),
      ExportAllDeclaration: (node) => check(node, node.source.value),
      ImportExpression: (node) => check(node, node.source.type === "Literal" ? node.source.value : node.source.type === "TemplateLiteral" && node.source.expressions.length === 0 ? node.source.quasis[0].value.cooked : null),
      "CallExpression[callee.name='require'] > Literal.arguments": (node: Rule.Node) => node.type === "Literal" && check(node, node.value),
      "TSExternalModuleReference > Literal": (node: Rule.Node) => node.type === "Literal" && check(node, node.value),
      "TSImportType > Literal": (node: Rule.Node) => node.type === "Literal" && check(node, node.value),
      "Program:exit": (node) => [...allowed].filter((target) => !seen.has(target)).forEach((target) => context.report({ node, message: "No longer imported: drop " + target + " from " + file + "'s UNTIL_MOVED in eslint.config.ts." })),
    };
  },
};

const CASTS = [
  ":matches(TSAsExpression, TSTypeAssertion)[typeAnnotation.type!='TSUnknownKeyword']:has(CallExpression[callee.object.name='JSON'][callee.property.name='parse'])",
  ":matches(TSAsExpression, TSTypeAssertion)[typeAnnotation.type!='TSUnknownKeyword']:has(CallExpression[callee.property.name='json'])",
  ":matches(TSAsExpression, TSTypeAssertion)[typeAnnotation.type!='TSUnknownKeyword']:has(CallExpression[callee.property.name=/^(get|all)$/][callee.object.callee.property.name=/^(query|prepare)$/])",
  ":matches(TSAsExpression, TSTypeAssertion)[expression.type=/^(TSAsExpression|TSTypeAssertion)$/][expression.typeAnnotation.type='TSUnknownKeyword']",
].map((selector) => ({ selector, message: "Outside data is parsed, not cast: a zod schema, the type inferred from it, and one parse function returning T | null (or T | string, the error), as protocol/hold.ts reads the holder wire (Wire.from_hold)." }));

const DIALOG = "Dialog or Drawer, and Ask (ui/src/Ask.tsx) for a yes or no question";
const LIST = "DropdownMenu or NativeSelect";

const TAGS: Record<string, string> = {
  button: "Button, or hand the raw one to the render of the kit piece that draws it", input: "Input, InputGroupInput, Checkbox, Switch or Slider",
  select: "NativeSelect", textarea: "Textarea or InputGroupTextarea", dialog: DIALOG,
  details: "Collapsible", progress: "Progress", meter: "Progress", table: "Table", hr: "Separator",
};

const ROLES: Record<string, string> = {
  "menu|menubar|menuitem|menuitemradio|menuitemcheckbox": "DropdownMenu", "listbox|option|combobox": LIST, "dialog|alertdialog": DIALOG,
  "radio|radiogroup": "ToggleGroup", "tab|tablist": "Tabs", button: "Button", checkbox: "Checkbox", switch: "Switch", slider: "Slider", tooltip: "Hint (ui/src/Hint.tsx)",
};

const by_hand = (what: string, piece: string) => what + " made by hand: use the kit's " + piece + ". ui/src/kit/kit.ts lists its pieces.";

const HAND_MADE = [
  ...Object.entries(TAGS).flatMap(([tag, piece]) => [
    `JSXOpeningElement[name.name='${tag}']:not(JSXAttribute[name.name='render'] JSXOpeningElement)` + (tag === "input" ? ":not(:has(> JSXAttribute[name.name='type'][value.value=/^(hidden|file)$/]))" : ""),
    `CallExpression[callee.property.name='createElement'][arguments.0.value='${tag}']`, `CallExpression[callee.name='createElement'][arguments.0.value='${tag}']`,
  ].map((selector) => ({ selector, message: by_hand("A <" + tag + ">", piece) }))),
  ...Object.entries(ROLES).map(([roles, piece]) => ({ selector: `JSXOpeningElement[name.name=/^[a-z]/] > JSXAttribute[name.name='role']:matches([value.value=/^(${roles})$/], [value.expression.value=/^(${roles})$/], :has(JSXExpressionContainer > :matches(ConditionalExpression, LogicalExpression) > Literal[value=/^(${roles})$/]))`, message: by_hand("A " + roles.replaceAll("|", ", "), piece) })),
  { selector: "JSXOpeningElement[name.name=/^(div|span)$/]:has(> JSXAttribute[name.name='onClick']):has(> JSXAttribute[name.name='tabIndex'])", message: by_hand("A clickable <div> or <span>", "Button") },
  ...["> Literal.value", "> ConditionalExpression.value > Literal"].map((value) => ({
    selector: "JSXAttribute[name.name='style'] Property:matches([key.name='fontSize'], [key.name=/^border.*Radius$/], [key.name=/([cC]olor|^background|^fill|^stroke)$/]) " + value + ":not([value=/^(none|transparent|currentcolor|inherit|initial|unset|var.*)$/i])",
    message: "A size, corner or color set on the element: use a class of the kit's theme, as text-sm, rounded-lg or text-destructive.",
  })),
  { selector: "JSXOpeningElement[name.name=/^(?!iframe$)[a-z]/] > JSXAttribute[name.name='title']", message: by_hand("A title= hint", "Tooltip, through Hint (ui/src/Hint.tsx)") },
  { selector: ":matches(CallExpression[callee.name=/^(alert|confirm|prompt)$/], CallExpression[callee.object.name=/^(window|globalThis)$/][callee.property.name=/^(alert|confirm|prompt)$/])", message: by_hand("A question or a note", "AlertDialog, through Ask (ui/src/Ask.tsx), or toast") },
];

const HEX = "#(?:[\\da-f]{8}|[\\da-f]{6}|[\\da-f]{3,4})(?![\\w-])";
const MADE = "(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\\((?!\\s*from\\b)";
const COLOR = new RegExp("(?<![\\w&/]|url\\([\"']?)" + HEX + "|(?<![\\w-])" + MADE, "gi");
const WHOLE = new RegExp("^\\s*(?:" + HEX + "|" + MADE + "[^)]*\\)*)\\s*$", "i");
const HUES = "white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)";
const NAMES = HUES + "|grey|silver|gold|navy|maroon|olive|aqua|magenta|brown|crimson|coral|tomato|salmon|beige|rebeccapurple";
const PALETTE = new RegExp("(?<![\\w-])(?:bg|text|(?:border|divide)(?:-[a-z]{1,2})?|(?:inset-)?ring(?:-offset)?|(?:inset-|drop-|text-)?shadow|fill|stroke|from|via|to|outline|decoration|accent|caret|placeholder)-(?:(?:" + HUES + ")(?:-\\d+)?(?![\\w-])|\\[(?:" + NAMES + ")\\])", "g");
const LENGTH = /(?<![\w-])(?:-?[a-z][a-z-]*-\[-?[\d.]+(?:px|rem|pt)\](?!:)|\[(?:font-size|border-radius):[^\]]*\d(?:px|rem|pt)[^\]]*\])/g;
const CSS_SIZE = /(?<![\w-])(?:(?:font|font-size|border(?:-[a-z]+)*-radius):[^;{}]*?(?<![\w.])[\d.]+(?:px|rem|pt)|font-size:\s*(?:x{0,3}-?(?:small|large)|medium)(?![\w-]))/g;
const CSS_HUE = new RegExp("(?<![\\w-])(?:[a-z-]*color|background|border|outline|fill|stroke|[a-z]+-shadow)(?:-[a-z]+)*:(?:url\\([^)]*\\)|[^;{}])*?(?<![\\w-])(?:" + NAMES + ")(?![\\w.-])", "g");
const VALUE = /(?<=(?:^|[{;}])\s*[\w-]+\s*:)[^;{}]*(?=[;}])/g;
const TOKEN = /(?<=[{;]\s*)--[\w-]+:[^;}]*/g;

const tokens: Rule.RuleModule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { filename, sourceCode } = context;
    const flag = (start: number, text: string, found: RegExp, what: string, instead: string) => {
      for (const { 0: match, index } of text.matchAll(found)) {
        context.report({ loc: sourceCode.getLocFromIndex(start + index), message: what + ", " + match + ": " + instead });
      }
    };
    const colors = (start: number, text: string) => flag(start, text, COLOR, "A loose color", "use a token of the kit's theme, as bg-muted, text-destructive or var(--muted). A new one is named in ui/src/app.css.");
    const from = (node: Pick<Rule.Node, "range">) => node.range?.[0] ?? 0;
    const words = (node: Rule.Node) => {
      const [start, text] = [from(node), sourceCode.getText(node)];
      colors(start, text);
      flag(start, text, PALETTE, "A color of Tailwind's own", "use a token of the kit's theme, as bg-muted, text-foreground or text-destructive.");
      flag(start, text, LENGTH, "A raw size", "use the kit's scales, as text-sm, rounded-lg, or w-22 for 5.5rem.");
    };
    if (filename.endsWith(".css")) {
      const blank = (text: string) => text.replace(/[^\n]/g, " ");
      const bare = sourceCode.text.replace(/\/\*[^]*?\*\//g, blank);
      return {
        Program: () => {
          for (const { 0: value, index } of (path.basename(filename) === "app.css" ? bare.replace(TOKEN, blank) : bare).matchAll(VALUE)) {
            colors(index, value);
          }
          flag(0, bare, CSS_HUE, "A loose color", "use a token of the kit's theme, as var(--muted).");
          flag(0, bare, CSS_SIZE, "A raw size", "use the kit's scales, as var(--text-sm) or var(--radius-lg).");
        },
      };
    }
    const [strings, names, styles] = [new Set<Rule.Node>(), new Set<Rule.Node>(), new Set<Pick<Rule.Node, "range">>()];
    const inside = (all: Set<Rule.Node>, outer: Pick<Rule.Node, "range">) => [...all].filter((node) => from(node) >= from(outer) && from(node) < (outer.range?.[1] ?? 0));
    const made = (name: Rule.Node) => {
      for (let scope: Scope.Scope | null = sourceCode.getScope(name); scope !== null && name.type === "Identifier"; scope = scope.upper) {
        const def = scope.set.get(name.name)?.defs.at(0);
        if (def !== undefined) {
          return def.type === "Variable" ? def.node.init : null;
        }
      }
      return null;
    };
    return {
      ":matches(Literal[value=/./], TemplateElement):not(JSXAttribute[name.name='href'] *)": (node: Rule.Node) => strings.add(node),
      Identifier: (node) => names.add(node),
      ":matches(JSXAttribute[name.name=/^(className|style)$/], CallExpression[callee.name=/^(cn|cva)$/], Property[key.name='className'])": (node: Rule.Node) => styles.add(node),
      "Program:exit": () => {
        for (const style of styles) {
          inside(strings, style).forEach((node) => strings.delete(node) && words(node));
          inside(names, style).flatMap((name) => made(name) ?? []).forEach((init) => styles.add(init));
        }
        [...strings].filter((node) => WHOLE.test(sourceCode.getText(node).slice(1, -1))).forEach((node) => colors(from(node), sourceCode.getText(node)));
      },
    };
  },
};

const css_text: Linter.Parser = {
  parse: (text) => ({
    type: "Program", sourceType: "module", body: [], tokens: [], comments: [], range: [0, text.length],
    loc: { start: { line: 1, column: 0 }, end: { line: text.split("\n").length, column: 0 } },
  }),
};

export default defineConfig(
  { ignores: ["ui/dist", ".impeccable"] },
  tseslint.configs.strictTypeChecked,
  { languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } } },
  {
    rules: {
      // the code builds strings from numbers with + and ${} on purpose
      "@typescript-eslint/restrict-plus-operands": ["error", { allowNumberAndString: true }],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      // it flags correct code: `(x) => f(x)`, `return f()` where nothing is returned, `await sleep()` in a for loop's update
      "@typescript-eslint/no-confusing-void-expression": "off",
      // `a && f()` and `c ? f() : g()` as statements are correct
      "@typescript-eslint/no-unused-expressions": ["error", { allowShortCircuit: true, allowTernary: true }],
      // `const { $, ...rest } = x` drops a key; `_x` marks a parameter a signature needs
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", ignoreRestSiblings: true }],
      // each module's functions are grouped in a namespace on purpose
      "@typescript-eslint/no-namespace": "off",
      // process.env and the JSON-backed records lose keys with delete
      "@typescript-eslint/no-dynamic-delete": "off",
      // without noUncheckedIndexedAccess it calls every `xs[k] !== undefined` unnecessary, and it keeps signal.aborted narrowed to false across awaits
      "@typescript-eslint/no-unnecessary-condition": "off",
      "no-restricted-syntax": ["error", ...CASTS],
    },
  },
  { files: ["ui/{src,gallery}/**/*.{ts,tsx}"], extends: [hooks.configs.flat.recommended] },
  { plugins: { local: { rules: { folders, tokens } } }, rules: { "local/folders": "error" } },
  {
    files: ["{core,features,lib,ops,protocol,ui}/**/*.{ts,tsx}"],
    ignores: ["lib/env.ts", "ops/cli.ts", "core/commands/within.ts"],
    rules: { "no-restricted-properties": ["error", { object: "process", property: "env", message: "The environment is read in lib/env.ts." }] },
  },
  {
    files: ["testing/**/*.ts"],
    ignores: ["testing/rig.ts"],
    rules: { "no-restricted-properties": ["error", { property: "newContext", message: "The rig's context() opens it, and closes it as the test ends." }] },
  },
  { files: ["**/*.js", "ui/src/*.css"], extends: [tseslint.configs.disableTypeChecked] },
  { files: ["ui/src/*.css"], languageOptions: { parser: css_text } },
  { files: ["ui/src/*.{ts,tsx,css}"], rules: { "no-restricted-syntax": ["error", ...CASTS, ...HAND_MADE], "local/tokens": "error" } },
);
