import * as fs from "node:fs";
import * as path from "node:path";
import ts from "typescript";

const ROOT = path.dirname(import.meta.dir);

const config = ts.getParsedCommandLineOfConfigFile(ROOT + "/tsconfig.json", {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined });
if (config === undefined) {
  throw new Error("tsconfig.json can't be read");
}
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();
const files = program.getSourceFiles().filter((file) => !file.isDeclarationFile && !file.fileName.includes("/node_modules/") && !file.fileName.endsWith(".config.ts"));

const GENERATED = ROOT + "/ui/src/kit/ui/";
// what an addon draws in the app, whose exports the app takes by name
const PIECE = /\/(?:addons|testing)\/[^/]+\/app\.tsx$/;

type Export = { name: string; rel: string; line: number; file: ts.SourceFile; used: boolean };

const exports = new Map<ts.Symbol, Export>();
const names = new Set<string>();

function own(sym: ts.Symbol): ts.Symbol {
  return checker.getExportSymbolOfSymbol(sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym);
}

function gather(owner: ts.Symbol, file: ts.SourceFile, prefix = ""): void {
  for (const sym of checker.getExportsOfModule(owner)) {
    const decl = sym.declarations?.find((d) => d.getSourceFile() === file);
    // `export { x } from "./Y.ts"` is Y's export
    if (decl === undefined || (ts.isExportSpecifier(decl) && decl.parent.parent.moduleSpecifier !== undefined)) {
      continue;
    }
    const name = prefix + (sym.name === "default" ? ts.getNameOfDeclaration(decl)?.getText() ?? "default" : sym.name);
    exports.set(own(sym), { name, rel: path.relative(ROOT, file.fileName), line: file.getLineAndCharacterOfPosition(decl.getStart()).line + 1, file, used: false });
    names.add(sym.name);
    if (sym.flags & ts.SymbolFlags.Namespace) {
      gather(sym, file, name + ".");
    }
  }
}

for (const file of files) {
  const sym = checker.getSymbolAtLocation(file);
  if (sym !== undefined && !file.fileName.startsWith(GENERATED) && !PIECE.test(file.fileName)) {
    gather(sym, file);
  }
}

function resolved(id: ts.Identifier): ts.Symbol | undefined {
  const sym = ts.isShorthandPropertyAssignment(id.parent) ? checker.getShorthandAssignmentValueSymbol(id.parent) : checker.getSymbolAtLocation(id);
  return sym === undefined ? undefined : own(sym);
}

// what a file takes from a module it imports when it runs: `lazy(() =>
// import("./X.tsx"))` X's default, `lazyRouteComponent(() =>
// import("./X.tsx"), "Name")` its Name, and an import by a path built at
// run time from a checkout's root, `(await import(path.join(dir,
// "core/x/x.ts"))) as { X: { f: … } }`, what its cast names
function mark_loaded(call: ts.CallExpression, file: ts.SourceFile): void {
  const [given] = call.arguments;
  let up: ts.Node = call.parent;
  if (ts.isStringLiteral(given)) {
    const mod = checker.getSymbolAtLocation(given);
    while (ts.isArrowFunction(up) || ts.isParenthesizedExpression(up)) {
      up = up.parent;
    }
    if (mod !== undefined && ts.isCallExpression(up) && up.arguments.some((arg) => arg.pos <= call.pos && arg.end >= call.end)) {
      for (const name of ["default", ...up.arguments.filter(ts.isStringLiteral).map((arg) => arg.text)]) {
        mark_used(checker.tryGetMemberInModuleExports(name, mod), file);
      }
    }
    return;
  }
  const named = literals(given).find((text) => /\.tsx?$/.test(text));
  const source = named === undefined ? undefined : program.getSourceFile(path.resolve(ROOT, named));
  const mod = source === undefined ? undefined : checker.getSymbolAtLocation(source);
  while (ts.isAwaitExpression(up) || ts.isParenthesizedExpression(up)) {
    up = up.parent;
  }
  if (mod === undefined || !ts.isAsExpression(up)) {
    return;
  }
  for (const prop of checker.getTypeFromTypeNode(up.type).getProperties()) {
    const sym = checker.tryGetMemberInModuleExports(prop.name, mod);
    mark_used(sym, file);
    if (sym !== undefined && sym.flags & ts.SymbolFlags.Namespace) {
      for (const inner of checker.getTypeOfSymbol(prop).getProperties()) {
        mark_used(checker.tryGetMemberInModuleExports(inner.name, sym), file);
      }
    }
  }
}

function literals(node: ts.Node): string[] {
  return ts.isStringLiteral(node) ? [node.text] : node.getChildren().flatMap(literals);
}

function mark_used(sym: ts.Symbol | undefined, file: ts.SourceFile): void {
  const found = sym === undefined ? undefined : exports.get(own(sym));
  if (found !== undefined && found.file !== file) {
    found.used = true;
  }
}

for (const file of files) {
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && (names.has(node.text) || ts.isImportClause(node.parent))) {
      mark_used(resolved(node), file);
      if (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) {
        const type = checker.getTypeAtLocation(node.parent.expression);
        if (type.isUnion()) {
          for (const part of type.types) {
            mark_used(part.getProperty(node.text), file);
          }
        }
      }
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const key = node.propertyName ?? node.name;
      if (ts.isIdentifier(key)) {
        mark_used(checker.getTypeAtLocation(node.parent).getProperty(key.text), file);
      }
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0) {
      mark_loaded(node, file);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
}

const unused = [...exports.values()].filter((e) => !e.used).sort((a, b) => a.rel.localeCompare(b.rel) || a.line - b.line);
if (unused.length > 0) {
  console.error("Exported, but no other file uses it: unexport it (a namespace's helper stays inside it, called by its bare name).\n" + unused.map((e) => "  " + e.rel + ":" + e.line + " " + e.name).join("\n"));
}

// what an addon that ships with Monland does, the app knows only as what any
// addon does: another may take its place
const ADDONS_OWN = /(?<![mM]aps)[tT][oO][dD][oO]|(?<![A-Za-z])specs?(?![a-z])|Specs?(?![a-z])|SPEC/;
const APP = ["core", "features", "lib", "ops", "prompts", "protocol", "ui"];

const listed = Bun.spawnSync(["git", "ls-files", "-co", "--exclude-standard", "--", ...APP], { cwd: ROOT }).stdout.toString().split("\n");
const named = listed.filter((rel) => rel !== "ops/seams.ts" && fs.statSync(path.join(ROOT, rel), { throwIfNoEntry: false })?.isFile() === true).flatMap((rel) => {
  const lines = ADDONS_OWN.test(rel) ? [rel] : [];
  return [...lines, ...fs.readFileSync(path.join(ROOT, rel), "utf8").split("\n").flatMap((line, n) => (ADDONS_OWN.test(line) ? [rel + ":" + (n + 1) + " " + line.trim().slice(0, 120)] : []))];
});
if (named.length > 0) {
  console.error("The app names what is addons/todo's: a list, its items' states or a spec. Give the addon a door that is open to every addon.\n" + named.map((x) => "  " + x).join("\n"));
}
process.exitCode = unused.length + named.length > 0 ? 1 : 0;
