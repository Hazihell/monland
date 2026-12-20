import * as path from "node:path";
import ts from "typescript";

const HERE = import.meta.dir;

const LEGACY: Record<string, string[]> = {
};

const config = ts.getParsedCommandLineOfConfigFile(HERE + "/tsconfig.json", {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined });
if (config === undefined) {
  throw new Error("tsconfig.json can't be read");
}
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();
const files = program.getSourceFiles().filter((file) => !file.isDeclarationFile && !file.fileName.includes("/node_modules/") && !file.fileName.endsWith(".config.ts"));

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
    exports.set(own(sym), { name, rel: path.relative(HERE, file.fileName), line: file.getLineAndCharacterOfPosition(decl.getStart()).line + 1, file, used: false });
    names.add(sym.name);
    if (sym.flags & ts.SymbolFlags.Namespace) {
      gather(sym, file, name + ".");
    }
  }
}

for (const file of files) {
  const sym = checker.getSymbolAtLocation(file);
  if (sym !== undefined) {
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
// run time, `(await import(path.join(dir, "X.ts"))) as { X: { f: … } }`,
// what its cast names
function mark_loaded(call: ts.CallExpression, file: ts.SourceFile): void {
  const [spec] = call.arguments;
  let up: ts.Node = call.parent;
  if (ts.isStringLiteral(spec)) {
    const mod = checker.getSymbolAtLocation(spec);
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
  const named = literals(spec).find((text) => /\.tsx?$/.test(text));
  const source = named === undefined ? undefined : program.getSourceFile(path.resolve(path.dirname(file.fileName), named));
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

const unused = new Map([...exports.values()].filter((e) => !e.used).map((e) => [e.rel + " " + e.name, e]));
const legacy = new Set(Object.entries(LEGACY).flatMap(([rel, list]) => list.map((name) => rel + " " + name)));
const fresh = [...unused].filter(([key]) => !legacy.has(key)).map(([, e]) => e).sort((a, b) => a.rel.localeCompare(b.rel) || a.line - b.line);
const gone = [...legacy].filter((key) => !unused.has(key));
if (fresh.length > 0) {
  console.error("Exported, but no other file uses it: unexport it (a namespace's helper stays inside it, called by its bare name).\n" + fresh.map((e) => "  " + e.rel + ":" + e.line + " " + e.name).join("\n"));
}
if (gone.length > 0) {
  console.error("No longer an unused export: take it off LEGACY in Seams.ts.\n" + gone.map((key) => "  " + key).join("\n"));
}
process.exitCode = fresh.length + gone.length > 0 ? 1 : 0;
