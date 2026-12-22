import * as fs from "node:fs";
import * as path from "node:path";
import type { Rule } from "eslint";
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

const KIT = "ui/src/kit/";

function why_not(file: string, target: string): string | null {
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
  if (home !== null && home !== module_of(file) && target !== entry) {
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
    const check = (node: Rule.Node, spec: unknown) => {
      if (typeof spec !== "string" || !/^(\.|@\/kit\/)/.test(spec)) {
        return;
      }
      const target = spec.startsWith("@/") ? path.posix.join("ui/src", spec.slice(2)) : path.posix.join(path.posix.dirname(file), spec);
      const why = why_not(file, target);
      if (why !== null && allowed.has(target)) {
        seen.add(target);
      } else if (why !== null) {
        context.report({ node, message: why });
      }
    };
    return {
      ImportDeclaration: (node) => check(node, node.source.value),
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
      "no-restricted-syntax": ["error", ...[
        ":matches(TSAsExpression, TSTypeAssertion)[typeAnnotation.type!='TSUnknownKeyword']:has(CallExpression[callee.object.name='JSON'][callee.property.name='parse'])",
        ":matches(TSAsExpression, TSTypeAssertion)[typeAnnotation.type!='TSUnknownKeyword']:has(CallExpression[callee.property.name='json'])",
        ":matches(TSAsExpression, TSTypeAssertion)[typeAnnotation.type!='TSUnknownKeyword']:has(CallExpression[callee.property.name=/^(get|all)$/][callee.object.callee.property.name=/^(query|prepare)$/])",
        ":matches(TSAsExpression, TSTypeAssertion)[expression.type=/^(TSAsExpression|TSTypeAssertion)$/][expression.typeAnnotation.type='TSUnknownKeyword']",
      ].map((selector) => ({ selector, message: "Outside data is parsed, not cast: a zod schema, the type inferred from it, and one parse function returning T | null (or T | string, the error), as protocol/hold.ts reads the holder wire (Wire.from_hold)." }))],
    },
  },
  { files: ["ui/{src,gallery}/**/*.{ts,tsx}"], extends: [hooks.configs.flat.recommended] },
  { plugins: { local: { rules: { folders } } }, rules: { "local/folders": "error" } },
  {
    files: ["{core,features,lib,ops,protocol,ui}/**/*.{ts,tsx}"],
    ignores: ["lib/env.ts", "ops/cli.ts"],
    rules: { "no-restricted-properties": ["error", { object: "process", property: "env", message: "The environment is read in lib/env.ts." }] },
  },
  { files: ["**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
);
