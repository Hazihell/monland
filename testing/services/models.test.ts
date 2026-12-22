import { DIR } from "../home.ts";
import { beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as config from "../../core/config/config.ts";
import { Models } from "../../core/model/model.ts";
import { Pick, type Vendor } from "../../lib/pick.ts";
import { fake, signed, tag, until } from "../rig.ts";

const pick = (vendor: Vendor, model: string): Pick => Pick.of({ vendor, model, effort: "", speed: "slow" });

const listed = (vendor: Vendor) => Models.page().lists.find((l) => l.vendor === vendor)?.models.map((m) => m.label) ?? [];

const save = (file: string, x: object) => fs.writeFileSync(path.join(DIR, file), JSON.stringify(x));

const own = () => config.section("keys").anthropic.slice("sk-ant-api03-test-".length);

beforeAll(() => {
  signed(DIR);
  save("config.json", { vendors: "claude-sub,claude-api,openai-sub,openai-api" });
  config.config_reload();
});

test("before any list, a family runs as its vendor's own alias where it takes one, an exact model by its id", () => {
  expect(Models.run(pick("claude-sub", "latest-opus"))).toEqual({ vendor: "claude-sub", model: "opus", name: "latest-opus", effort: null, speed: "slow", falls: [] });
  expect(Models.run(pick("claude-sub", "opus")).model).toBe("opus");
  expect(Models.run(pick("claude-sub", "opus-6.3")).model).toBe("claude-opus-6-3");
  expect(Pick.label(config.section("models").summary_model)).toBe("claude-sub:latest-default::slow");
});

const key = (of: string) => {
  save("keys.json", { anthropic: config.section("keys").anthropic, openai: "sk-proj-test-" + of });
  config.config_reload();
};

test("a mon's first submons wait for the first list of the account it runs on, not for another vendor's", async () => {
  const slow = tag();
  key(slow);
  await fake.list("openai-api", slow, ["gpt-9-lyra"], 4000);
  await fake.list("openai-sub", own(), null);
  Models.start(() => {});
  await Models.first(["claude-api"]);
  expect([listed("claude-api"), listed("openai-api")]).toEqual([["opus-7.1", "sonnet-7.1", "haiku-7.1", "sonnet-7"], []]);
  await Models.first(["openai-api"]);
  expect(listed("openai-api")).toEqual(["gpt-9-lyra"]);
  key(tag());
});

test("a refusal of the model asked for says why its vendor's models couldn't be listed, when they never were, and no other failure does", async () => {
  const refused = "HTTP 400: The 'gpt-9-vega' model is not supported when using Codex with a ChatGPT account.";
  const ranks = [{ vendor: "openai-sub" as const, model: "gpt-9-vega", name: "gpt-9-vega" }];
  await until("its list failed", () => Models.page().lists.some((l) => l.vendor === "openai-sub" && l.error !== null));
  expect(Models.why(refused, ranks)).toBe(refused.slice(0, -1) + ". openai-sub's models couldn't be listed: OpenAI gave Codex no list.");
  expect(Models.why("The model gpt-9-vega is overloaded.", ranks)).toBe("The model gpt-9-vega is overloaded.");
  await fake.list("openai-sub", own(), ["gpt-9-vega", "gpt-9-lyra"]);
  await Models.refresh();
});

test("each vendor's models are listed, those that don't chat left out, and again once its key changes, with no refresh asked for", async () => {
  await until("the first lists", () => Models.page().lists.every((l) => l.at !== null && !l.reading));
  expect(Object.fromEntries(Models.page().lists.map((l) => [l.vendor, [l.latest.default, l.models.map((m) => m.label)]]))).toEqual({
    "claude-api" : ["sonnet-7.1", ["opus-7.1", "sonnet-7.1", "haiku-7.1", "sonnet-7"]],
    "claude-sub" : ["opus-7.1", ["opus-7.1", "fable-7.1", "sonnet-7.1", "haiku-7.1", "sonnet-7"]],
    "openai-api" : ["gpt-9-vega", ["gpt-9-vega", "gpt-9-lyra"]],
    "openai-sub" : ["gpt-9-vega", ["gpt-9-vega", "gpt-9-lyra"]],
  });

  const [slow, own] = [tag(), tag()];
  await fake.list("openai-api", slow, ["gpt-9-lyra"], 3000);
  await fake.list("openai-api", own, ["gpt-10-nano", "gpt-10-rigel"]);
  key(slow);
  key(own);
  const at = Date.now();
  await until("the new key's list", () => listed("openai-api").join() === "gpt-10-nano,gpt-10-rigel");
  expect(Date.now() - at).toBeLessThan(2000);
  await Bun.sleep(3500);
  expect(listed("openai-api")).toEqual(["gpt-10-nano", "gpt-10-rigel"]);
  expect(Models.run(pick("openai-api", "latest-default")).model).toBe("gpt-10-rigel");
  expect(Models.run(pick("claude-sub", "opus")).model).toBe("claude-opus-7-1");
});

test("a window neither its vendor nor a run told is guessed at 200k, and is the one its latest run told from then on", () => {
  const vega = pick("openai-api", "gpt-9-vega");
  expect(Models.window(vega)).toEqual({ tokens: 200000, guessed: true });
  Models.learn("openai-api", "gpt-9-vega", 258400);
  expect(Models.window(vega)).toEqual({ tokens: 258400, guessed: false });
  expect(Models.window(pick("openai-sub", "gpt-9-vega"))).toEqual({ tokens: 258400, guessed: false });
  expect(Models.window(pick("claude-api", "opus-7.1"))).toEqual({ tokens: 1000000, guessed: false });
});

test("an API tells no model's speeds, so none is offered but slow, and a pick saved on fast is still asked for at fast; a plan's model told to have no fast runs slow", () => {
  const speeds = (vendor: Vendor) => Models.page().lists.find((l) => l.vendor === vendor)?.models[0].speeds;
  expect((["claude-api", "openai-api", "openai-sub"] as const).map(speeds)).toEqual([null, null, ["slow"]]);
  const fast = (vendor: Vendor, model: string) => Models.run({ ...pick(vendor, model), speed: "fast" }).speed;
  expect([fast("claude-api", "opus-7.1"), fast("openai-api", "gpt-10-rigel"), fast("openai-sub", "gpt-9-vega")]).toEqual(["fast", "fast", "slow"]);
});

test("a refusal of the model asked for says what its vendor lists now, and no other failure does", () => {
  const ranks = (vendor: Vendor, model: string, name = model) => [{ vendor, model, name }];
  const refusals: Array<[Vendor, string, string, string, string]> = [
    ["claude-api", "claude-lute-6-3", "lute-6.3", "HTTP 404: model: claude-lute-6-3", "latest-default, latest-opus, latest-sonnet, latest-haiku, opus-7.1, sonnet-7.1, haiku-7.1, sonnet-7"],
    ["claude-sub", "claude-lute-6-3", "lute-6.3", "There's an issue with the selected model (claude-lute-6-3). It may not exist or you may not have access to it.", "latest-default, latest-opus, latest-fable, latest-sonnet, latest-haiku, opus-7.1, fable-7.1, sonnet-7.1, haiku-7.1, sonnet-7"],
    ["openai-api", "gpt-8-altair", "gpt-8-altair", "HTTP 404: The model `gpt-8-altair` does not exist or you do not have access to it.", "latest-default, gpt-10-nano, gpt-10-rigel"],
    ["openai-sub", "gpt-8-altair", "gpt-8-altair", "HTTP 400: The 'gpt-8-altair' model is not supported when using Codex with a ChatGPT account.", "latest-default, gpt-9-vega, gpt-9-lyra"],
  ];
  for (const [vendor, model, name, text, now] of refusals) {
    expect(Models.why(text, ranks(vendor, model, name))).toBe(text.replace(/\.$/, "") + ". " + vendor + " doesn't list " + name + " now: pick one of " + now + ".");
    expect(Models.why("Overloaded while running " + model + ".", ranks(vendor, model, name))).toBe("Overloaded while running " + model + ".");
  }
});

test("summaries never set to a model run on their vendor's light family once its account lists one, else on its default; one set stays", async () => {
  const summaries = (set: object) => {
    save("config.json", set);
    config.config_reload();
    return Pick.label(config.section("models").summary_model);
  };
  expect(summaries({ vendors: "claude-sub,openai-sub" })).toBe("claude-sub:latest-haiku::slow");
  expect(summaries({ vendors: "claude-api" })).toBe("claude-api:latest-haiku::slow");
  expect(summaries({ vendors: "openai-sub" })).toBe("openai-sub:latest-default::slow");
  expect(summaries({ vendors: "claude-sub", summary_model: "claude-sub:latest-default:low:slow" })).toBe("claude-sub:latest-default:low:slow");

  expect(summaries({ vendors: "claude-api" })).toBe("claude-api:latest-haiku::slow");
  await fake.list("claude-api", own(), ["claude-opus-7-1", "claude-sonnet-7-1"]);
  await Models.refresh();
  expect(Pick.label(config.section("models").summary_model)).toBe("claude-api:latest-default::slow");
  expect(Pick.label(config.section("models").default_model)).toBe("claude-api:latest-default::slow");
});
