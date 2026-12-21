import { defineConfig } from "eslint/config";
import hooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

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
      ].map((selector) => ({ selector, message: "Outside data is parsed, not cast: a zod schema, the type inferred from it, and one parse function returning T | null (or T | string, the error), as protocol/Wire.ts reads the holder wire (Wire.from_hold)." }))],
    },
  },
  { files: ["ui/src/*.tsx"], extends: [hooks.configs.flat.recommended] },
  {
    files: ["ui/src/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", { patterns: [{ regex: String.raw`^\.\./(?!\.\./(lib|protocol)/[a-z0-9-]+\.ts$)`, allowTypeImports: true, message: "From outside ui/, the app imports code only from lib/ and protocol/." }] }],
    },
  },
  { files: ["**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
);
