import type { Plan } from "../../protocol/model.ts";
import type { Vendor } from "../../lib/pick.ts";
import { Anthropic } from "./anthropic.ts";
import { ClaudeSub } from "./claude-sub.ts";
import { Code } from "./code.ts";
import { Codex } from "./codex.ts";
import type { Driver, Launch } from "./driver.ts";
import type { Listing } from "./listing.ts";
import { Loop } from "./loop.ts";
import { OpenAI } from "./openai.ts";

type Provider = { vendor: Vendor; driver: () => Driver; listing: Listing; sign_in?: Plan };

// each provider's accounts, as the vendors the rest of Monhive names, the
// driver for a launch on each and what lists its models
export const PROVIDERS: Record<string, Record<Launch["account"]["kind"], Provider>> = {
  claude: {
    plan : { vendor: "claude-sub", driver: () => Code.native, listing: ClaudeSub.listing, sign_in: ClaudeSub.sign_ins },
    key  : { vendor: "claude-api", driver: () => Loop.over(Anthropic.api, "claude-api"), listing: Anthropic.listing },
  },
  openai: {
    plan : { vendor: "openai-sub", driver: () => Codex.native, listing: Codex.listing },
    key  : { vendor: "openai-api", driver: () => Loop.over(OpenAI.api, "openai-api"), listing: OpenAI.listing },
  },
};
