// Providers
// =========
// Which driver runs a job: its provider's, for the kind of account it
// runs on. A plan runs on its provider's harness (Claude Code, Codex), an
// API key on the API, with Montroop's own loop (Loop) over the vendor's
// wire. A model or
// effort the provider doesn't offer is refused before any call; Claude
// Code takes names of its own for its models too (opus), as its default.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Vendor } from "./AskAI.ts";
import { Anthropic } from "./Anthropic.ts";
import { ClaudeSub } from "./ClaudeSub.ts";
import { Code } from "./Code.ts";
import { Codex } from "./Codex.ts";
import * as config from "./Config.ts";
import type { Driver, Job } from "./Driver.ts";
import { Loop } from "./Loop.ts";
import { OpenAI } from "./OpenAI.ts";
import { LABELS, Pick } from "./Pick.ts";
import type { Plan } from "./SignIns.ts";

type Kind = Job["account"]["kind"];

// each provider's accounts, as the vendors the rest of Montroop names, and
// the driver for a job on each; sign_in: a plan the app signs in again
const PROVIDERS: Record<string, Record<Kind, { vendor: Vendor; driver: () => Driver; sign_in?: Plan }>> = {
  claude: {
    plan : { vendor: "claude-sub", driver: () => Code.native, sign_in: ClaudeSub.sign_ins },
    key  : { vendor: "claude-api", driver: () => Loop.over(Anthropic.wire, "claude-api") },
  },
  openai: {
    plan : { vendor: "openai-sub", driver: () => Codex.native },
    key  : { vendor: "openai-api", driver: () => Loop.over(OpenAI.wire, "openai-api") },
  },
};

// a provider's session id, as a file's name holds it
const SDK = /^[\w-]{1,100}$/;

export namespace Providers {

  // what a provider keeps of a native session (id sdk) once nothing will
  // resume it, removed: Claude Code's and Codex's in the account's folder,
  // the API loop's in the holder's folder (dir)
  export function forget(account: Job["account"], dir: string, sdk: string): void {
    if (!SDK.test(sdk)) {
      return;
    }
    const files = account.kind === "key" ? [Loop.transcript(dir, sdk)] : account.provider === "claude" ? Code.transcripts(account.dir, sdk) : Codex.transcripts(account.dir, sdk);
    files.forEach((f) => fs.rmSync(f, { recursive: true, force: true }));
  }

  // the driver for a job, or why there's none: no such provider, or a
  // model or effort it doesn't offer (effort "": the model's default)
  export function driver(job: Job): Driver | string {
    const provider = job.account.provider;
    if (!Object.hasOwn(PROVIDERS, provider)) {
      return "No provider " + provider + "; one of " + Object.keys(PROVIDERS).join(", ") + ".";
    }
    const { vendor, driver } = PROVIDERS[provider][job.account.kind];
    const model = Pick.models([vendor], LABELS).find(([, m]) => m.id === job.model)?.[1];
    if (model === undefined && vendor !== "claude-sub") {
      return "No model " + job.model + " on " + vendor + ".";
    }
    if (model !== undefined && job.effort !== "" && !Pick.offers(model, job.effort)) {
      return Pick.no_effort(model, job.effort) + ".";
    }
    return driver();
  }

  export function sign_ins(): Array<[string, Plan]> {
    return Object.entries(PROVIDERS).flatMap(([name, kinds]): Array<[string, Plan]> => (kinds.plan.sign_in === undefined ? [] : [[name, kinds.plan.sign_in]]));
  }

  // the folders of the skills a provider's harness lists to its model by
  // itself, where they really are: Claude Code's in its account's folder
  // (the owner's own, linked there, while it has none), Codex's in the
  // owner's ~/.agents and its home; none on an API key
  export function skills(account: Job["account"]): Set<string> {
    if (account.kind === "key") {
      return new Set();
    }
    const own = path.join(account.dir, "skills");
    const roots = account.provider === "claude" ? [fs.existsSync(own) ? own : path.join(config.CLAUDE_HOME, "skills")] : [path.join(os.homedir(), ".agents", "skills"), own];
    return new Set(roots.flatMap((root) => {
      try {
        return fs.readdirSync(root).map((name) => path.join(root, name)).filter((dir) => fs.existsSync(path.join(dir, "SKILL.md"))).map((dir) => fs.realpathSync(dir));
      } catch {
        return [];
      }
    }));
  }

}
