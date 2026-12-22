import { expect, test } from "bun:test";
import { Pick, type Offer } from "../../lib/pick.ts";

const OFFER: Offer = { vendors: ["claude-api", "openai-api"], models: ["sonnet-5.6", "gpt-6-luna"] };

test("a pick's text reads as its vendor, exact model, effort and speed, and is written back the same", () => {
  const pick = Pick.parse("default_model", "openai-api:gpt-6-luna:none:fast", OFFER);
  expect(pick).toEqual({ vendor: "openai-api", model: { $: "exact", label: "gpt-6-luna" }, effort: "none", speed: "fast" });
  expect(typeof pick === "string" ? pick : Pick.label(pick)).toBe("openai-api:gpt-6-luna:none:fast");
});

test("a pick's text that names no offered vendor, model or speed, or has a field too few or too many, is refused with the text; one at an effort its model lacks, with those it has", () => {
  for (const text of ["claude-sub:sonnet-5.6:medium:slow", "claude-api:opus-5.6:medium:slow", "claude-api:sonnet-5.6:medium:fast", "claude-api:sonnet-5.6:medium", "claude-api:sonnet-5.6:medium:slow:", "nope", ""]) {
    expect(Pick.parse("default_model", text, OFFER)).toBe("default_model is no vendor:model:effort:speed or profile offered here: " + text);
  }
  expect(Pick.parse("default_model", "claude-api:sonnet-5.6:turbo:slow", OFFER)).toBe("default_model: sonnet-5.6 has no effort turbo; one of low, medium, high, xhigh, max");
});

test("a pick whose field changed to one its other fields don't go with moves those to what its vendor and model have", () => {
  const mend = (vendor: string, model: string, effort: string, speed: string) => Pick.mend({ vendor, model, effort, speed }, OFFER.models, ["duo"]);
  expect(mend("claude-api", "gpt-6-luna", "none", "fast")).toBe("claude-api:sonnet-5.6:medium:slow");
  expect(mend("openai-api", "gpt-6-luna", "high", "fast")).toBe("openai-api:gpt-6-luna:high:fast");
  expect(mend("duo", "gpt-6-luna", "high", "fast")).toBe("duo");
  expect(mend("gone", "gpt-6-luna", "high", "fast")).toBe("gone:gpt-6-luna:high:fast");
});
