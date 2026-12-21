// Providers
// =========
// Which driver runs a launch: its provider's, for the kind of account it
// runs on. A plan runs on its provider's harness (Claude Code, Codex), an
// API key on the API, with Monhive's own loop (Loop) over the vendor's
// wire. A model or
// effort the provider doesn't offer is refused before any call; Claude
// Code takes names of its own for its models too (opus), as its default.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Anthropic } from "./anthropic.ts";
import { ClaudeSub } from "./claude-sub.ts";
import { Code } from "./code.ts";
import { Codex } from "./codex.ts";
import * as config from "../config/config.ts";
import type { Plan, Whose } from "../../protocol/model.ts";
import type { Driver, Launch } from "./driver.ts";
import { Loop } from "./loop.ts";
import { OpenAI } from "./openai.ts";
import { LABELS, Pick, type Vendor } from "../../lib/pick.ts";
export { Api } from "./api.ts";
export { AskAI } from "./ask-ai.ts";
export { ChatGPT } from "./chatgpt.ts";
export { CODE_MIN, ClaudeSub } from "./claude-sub.ts";
export { type End, type Inbox, type Io, type Launch } from "./driver.ts";
export { LIFTED, LIMIT, Limit } from "./limit.ts";
export { OpenAI } from "./openai.ts";

type Kind = Launch["account"]["kind"];

// each provider's accounts, as the vendors the rest of Monhive names, and
// the driver for a launch on each
const PROVIDERS: Record<string, Record<Kind, { vendor: Vendor; driver: () => Driver; sign_in?: Plan }>> = {
  claude: {
    plan : { vendor: "claude-sub", driver: () => Code.native, sign_in: ClaudeSub.sign_ins },
    key  : { vendor: "claude-api", driver: () => Loop.over(Anthropic.api, "claude-api") },
  },
  openai: {
    plan : { vendor: "openai-sub", driver: () => Codex.native },
    key  : { vendor: "openai-api", driver: () => Loop.over(OpenAI.api, "openai-api") },
  },
};

// a provider's session id, as a file's name holds it
const SDK = /^[\w-]{1,100}$/;

export namespace Providers {

  // what a provider keeps of a native session (id sdk) once nothing will
  // resume it, removed: Claude Code's and Codex's in the account's folder,
  // the API loop's in the holder's folder (dir)
  export function forget(account: Launch["account"], dir: string, sdk: string): void {
    if (!SDK.test(sdk)) {
      return;
    }
    const files = account.kind === "key" ? [Loop.transcript(dir, sdk)] : account.provider === "claude" ? Code.transcripts(account.dir, sdk) : Codex.transcripts(account.dir, sdk);
    files.forEach((f) => fs.rmSync(f, { recursive: true, force: true }));
  }

  // the driver for a launch, or why there's none: no such provider, or a
  // model or effort it doesn't offer (effort "": the model's default)
  export function driver(launch: Launch): Driver | string {
    const provider = launch.account.provider;
    if (!Object.hasOwn(PROVIDERS, provider)) {
      return "No provider " + provider + "; one of " + Object.keys(PROVIDERS).join(", ") + ".";
    }
    const { vendor, driver } = PROVIDERS[provider][launch.account.kind];
    const model = Pick.models([vendor], LABELS).find(([, m]) => m.id === launch.model)?.[1];
    if (model === undefined && vendor !== "claude-sub") {
      return "No model " + launch.model + " on " + vendor + ".";
    }
    if (model !== undefined && launch.effort !== "" && !Pick.offers(model, launch.effort)) {
      return Pick.no_effort(model, launch.effort) + ".";
    }
    return driver();
  }

  // an account a plan signs in, as the user is told of it
  export function label(whose: Whose): string {
    return (sign_ins().find(([name]) => name === whose.provider)?.[1].name ?? whose.provider) + " · " + whose.account;
  }

  export function sign_ins(): Array<[string, Plan]> {
    return Object.entries(PROVIDERS).flatMap(([name, { plan }]): Array<[string, Plan]> => (plan.sign_in === undefined || !config.OFFER.vendors.includes(plan.vendor) ? [] : [[name, plan.sign_in]]));
  }

  // the folders of the skills a provider's harness lists to its model by
  // itself, where they really are: Claude Code's in its account's folder
  // (the owner's own, linked there, while it has none), Codex's in the
  // owner's ~/.agents and its home; none on an API key
  export function skills(account: Launch["account"]): Set<string> {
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
