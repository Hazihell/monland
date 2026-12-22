import * as fs from "node:fs";

// Claude Code at to, its aliases on made-up models of a version, as each of
// its releases moves them. (Asked for its list, which names no model, it
// would list an opus it doesn't know with a 1M window as a model apart)
export function claude_code(real: string, to: string, version: string): void {
  const slots = ["OPUS", "SONNET", "HAIKU", "FABLE"].map((family) => "export ANTHROPIC_DEFAULT_" + family + "_MODEL=\"${ANTHROPIC_DEFAULT_" + family + "_MODEL:-claude-" + family.toLowerCase() + "-" + version + "}\"\n");
  fs.writeFileSync(to + ".new", "#!/bin/sh\n" + slots.join("") + "case \" $*\" in *\" --model\"*) ;; *) export CLAUDE_CODE_DISABLE_1M_CONTEXT=1 ;; esac\nexec \"" + real + "\" \"$@\"\n", { mode: 0o755 });
  fs.renameSync(to + ".new", to);
}

if (import.meta.main) {
  const [real, to, version] = process.argv.slice(2);
  claude_code(real, to, version);
}
