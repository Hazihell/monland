import { expect, test } from "bun:test";
import { Pick, type Model, type Offer } from "../../lib/pick.ts";

const levels = ["low", "medium", "high"];

const claude = (label: string, more: Partial<Model> = {}): Model => ({ label, name: label.charAt(0).toUpperCase() + label.slice(1).replace("-", " "), id: "claude-" + label.replaceAll(".", "-"), speeds: ["slow"], efforts: levels, effort: null, window: null, ...more });

const OFFER: Offer = {
  vendors: ["claude-sub", "claude-api", "openai-api"], hidden: ["sonnet-7"], profiles: {},
  listed: {
    "claude-sub": { models: [claude("opus-7.1"), claude("sonnet-7.1"), claude("sonnet-7"), claude("haiku-7", { efforts: [] })], latest: { default: "opus-7.1", opus: "opus-7.1", sonnet: "sonnet-7.1" } },
    "openai-api": { models: [{ label: "gpt-9-vega", name: "GPT-9-Vega", id: "gpt-9-vega", speeds: ["slow", "fast"], efforts: null, effort: null, window: null }], latest: { default: "gpt-9-vega" } },
  },
};

const pick = (text: string): Pick => {
  const got = Pick.parse("pick", text, OFFER);
  if (typeof got === "string") {
    throw new Error(got);
  }
  return got;
};

const moved = (from: string, move: "model" | "effort", to: string) => {
  const got = Pick.moved(pick(from), move, OFFER, to);
  return typeof got === "string" ? got : Pick.label(got);
};

test("a pick's text reads as its vendor, exact model or a family's latest, effort (none: the vendor's default) and speed, and is written back the same", () => {
  expect(pick("openai-api:gpt-9-vega:none:fast")).toEqual({ vendor: "openai-api", model: { $: "exact", label: "gpt-9-vega" }, effort: "none", speed: "fast" });
  expect(pick("claude-sub:latest-opus::slow")).toEqual({ vendor: "claude-sub", model: { $: "latest", family: "opus" }, effort: null, speed: "slow" });
  for (const text of ["openai-api:gpt-9-vega:none:fast", "claude-sub:latest-opus::slow"]) {
    expect(Pick.label(pick(text))).toBe(text);
  }
});

test("a pick's text that names no offered vendor or no speed, or has a field too few or too many, is refused with the text", () => {
  for (const text of ["openai-sub:gpt-9-vega:medium:slow", "claude-api:sonnet-7.1:medium:warp", "claude-api:sonnet-7.1:medium", "claude-api:sonnet-7.1:medium:slow:", "nope", ""]) {
    expect(Pick.parse("default_model", text, OFFER)).toBe("default_model is no vendor:model:effort:speed or profile offered here: " + text);
  }
});

test("a model is picked exactly or by its family, which stays its latest; one hidden or not listed is refused with those offered", () => {
  expect(moved("claude-sub:sonnet-7.1:low:slow", "model", "opus")).toBe("claude-sub:latest-opus:low:slow");
  expect(moved("claude-sub:sonnet-7.1:low:slow", "model", "latest-opus")).toBe("claude-sub:latest-opus:low:slow");
  expect(moved("claude-sub:sonnet-7.1:low:slow", "model", "opus-7.1")).toBe("claude-sub:opus-7.1:low:slow");
  expect(moved("claude-sub:sonnet-7.1:low:slow", "model", "openai-api:gpt-9-vega")).toBe("openai-api:gpt-9-vega:low:slow");
  for (const gone of ["sonnet-7", "opus-6"]) {
    expect(moved("claude-sub:haiku-7::slow", "model", "claude-sub:" + gone)).toBe("No model claude-sub:" + gone + "; one of: latest-default, latest-opus, latest-sonnet, opus-7.1, sonnet-7.1, haiku-7, gpt-9-vega.");
  }
});

test("a model of a vendor that hasn't listed any yet is taken as given, and stays on the pick's own vendor though its provider's other one lists it, unless that one is named", () => {
  expect(moved("claude-sub:sonnet-7.1:low:slow", "model", "claude-api:sonnet-8")).toBe("claude-api:sonnet-8:low:slow");
  for (const [to, on] of [["opus-7.1", "claude-api:opus-7.1:low:slow"], ["claude-sub:opus-7.1", "claude-sub:opus-7.1:low:slow"], ["claude-sub:opus", "claude-sub:latest-opus:low:slow"]]) {
    expect(moved("claude-api:sonnet-8:low:slow", "model", to)).toBe(on);
    expect(Pick.label(Pick.to_model(pick("claude-api:sonnet-8:low:slow"), to, OFFER) ?? pick("claude-sub:haiku-7::slow"))).toBe(on);
  }
});

test("a model of another provider's, a part of a name or a profile is found though the pick's own vendor hasn't listed any yet", () => {
  const offer: Offer = { ...OFFER, profiles: { "Deep work": [{ vendor: "claude-sub", model: { $: "latest", family: "opus" } }] }, listed: { "claude-sub": OFFER.listed["claude-sub"] } };
  const to = (from: string, name: string) => {
    const got = Pick.moved(pick(from), "model", offer, name);
    return typeof got === "string" ? got : got.profile ?? Pick.label(got);
  };
  expect(to("openai-api:gpt-9-vega:low:slow", "opus-7.1")).toBe("claude-sub:opus-7.1:low:slow");
  expect(to("openai-api:gpt-9-vega:low:slow", "deep")).toBe("Deep work");
  expect(to("claude-api:sonnet-8:low:slow", "haiku")).toBe("claude-api:haiku-7::slow");
  expect(Pick.label(Pick.to_model(pick("openai-api:gpt-9-vega:low:slow"), "opus", offer) ?? pick("claude-sub:haiku-7::slow"))).toBe("claude-sub:latest-opus:low:slow");
});

test("a profile named as a family or a model is what its name picks; the model it's named as is picked with its vendor", () => {
  const named = ["opus", "default", "latest-sonnet", "opus-7.1"];
  const offer: Offer = { ...OFFER, profiles: Object.fromEntries(named.map((name) => [name, [{ vendor: "claude-sub", model: { $: "exact", label: "haiku-7" } }]])) };
  const to = (from: string, name: string) => {
    const got = Pick.moved(pick(from), "model", offer, name);
    return typeof got === "string" ? got : [got.profile, Pick.name(got)];
  };
  for (const from of ["claude-sub:sonnet-7.1:low:slow", "openai-api:gpt-9-vega:low:slow", "claude-api:sonnet-8:low:slow"]) {
    expect(named.map((name) => to(from, name))).toEqual(named.map((name) => [name, "haiku-7"]));
    expect(["claude-sub:opus", "claude-sub:latest-sonnet", "claude-sub:opus-7.1", "sonnet"].map((name) => to(from, name))).toEqual([[undefined, "latest-opus"], [undefined, "latest-sonnet"], [undefined, "opus-7.1"], [undefined, "latest-sonnet"]]);
  }
});

test("a pick moved to another model leaves its fast speed behind", () => {
  expect(moved("openai-api:gpt-9-vega:low:fast", "model", "gpt-9-vega")).toBe("openai-api:gpt-9-vega:low:fast");
  expect(moved("openai-api:gpt-9-lyra:low:fast", "model", "gpt-9-vega")).toBe("openai-api:gpt-9-vega:low:slow");
});

test("an effort is one its model has, or any where its vendor tells none, and default leaves it to the vendor", () => {
  expect(moved("claude-sub:latest-opus:low:slow", "effort", "high")).toBe("claude-sub:latest-opus:high:slow");
  for (const typed of ["default", "Default", "DEFAULT"]) {
    expect(["claude-sub:latest-opus", "openai-api:gpt-9-vega"].map((on) => moved(on + ":low:slow", "effort", typed))).toEqual(["claude-sub:latest-opus::slow", "openai-api:gpt-9-vega::slow"]);
    expect(Pick.label(pick("openai-api:gpt-9-vega:" + typed + ":slow"))).toBe("openai-api:gpt-9-vega::slow");
  }
  expect(moved("claude-sub:latest-opus:low:slow", "effort", "turbo")).toBe("No effort turbo on latest-opus; one of: default, low, medium, high.");
  expect(moved("claude-sub:haiku-7::slow", "effort", "low")).toBe("haiku-7 has no effort to set.");
  expect(moved("openai-api:gpt-9-vega:low:slow", "effort", "turbo")).toBe("openai-api:gpt-9-vega:turbo:slow");
  expect(moved("openai-api:gpt-9-vega:xhigh:slow", "effort", "high")).toBe("openai-api:gpt-9-vega:high:slow");
});

test("a profile's model with no effort takes the chat's, and with default its vendor's", () => {
  const at = (entry: string) => {
    const fall = Pick.parse_fall("best", entry, ["claude-sub"]);
    const to = typeof fall === "string" ? fall : Pick.moved(pick("claude-sub:opus-7.1:high:slow"), "model", { ...OFFER, profiles: { best: [fall] } }, "best");
    return typeof to === "string" ? to : to.effort;
  };
  expect(["claude-sub:latest-opus", "claude-sub:latest-opus::slow", "claude-sub:latest-opus:low", "claude-sub:latest-opus:Default"].map(at)).toEqual(["high", "high", "low", null]);
});

test("a saved pick of a model no longer listed, or hidden since, stays as it was, and is told from one that is listed", () => {
  const def = pick("claude-sub:latest-default::slow");
  const saved = (model: string) => Pick.load({ vendor: "claude-sub", model, effort: "medium", speed: "slow" }, OFFER, def);
  expect(["opus-6", "sonnet-7", "opus-7.1"].map((model) => [Pick.label(saved(model)), Pick.unlisted(saved(model), OFFER)])).toEqual([
    ["claude-sub:opus-6:medium:slow", true], ["claude-sub:sonnet-7:medium:slow", false], ["claude-sub:opus-7.1:medium:slow", false],
  ]);
  expect(Pick.label(Pick.load({ vendor: "gone", model: "opus-7.1", effort: "", speed: "slow" }, OFFER, def))).toBe("claude-sub:latest-default::slow");
});

test("a family reads as what it stands for now, in its vendor's own words, and an exact model by its label", () => {
  const read = (text: string) => Pick.title(pick(text), OFFER);
  expect(["claude-sub:latest-opus::slow", "claude-sub:latest-default::slow", "openai-api:latest-default::slow", "claude-api:latest-opus::slow", "claude-sub:opus-7.1::slow"].map(read)).toEqual(["Opus, latest: 7.1", "Default: Opus 7.1", "Default: GPT-9-Vega", "Opus, latest", "opus-7.1"]);
});

test("a pick that isn't among those offered says why, unless its vendor has no list to tell", () => {
  const why = (text: string) => Pick.note(pick(text), OFFER);
  expect(["claude-sub:opus-7.1::slow", "claude-sub:opus-6::slow", "claude-sub:latest-lute::slow", "claude-sub:sonnet-7::slow", "claude-api:opus-6::slow"].map(why)).toEqual([null, "not listed now", "not listed now", "hidden", null]);
});

test("where a vendor tells no efforts, those its provider's other vendor tells for the same model are offered, with the pick's own", () => {
  const luna = { label: "gpt-9-vega", name: "GPT-9-Vega", id: "gpt-9-vega", speeds: ["slow"], efforts: ["low", "high"], effort: "low", window: null };
  const offer: Offer = { ...OFFER, listed: { ...OFFER.listed, "openai-sub": { models: [luna], latest: { default: "gpt-9-lyra" } } } };
  expect(Pick.parts(pick("openai-api:latest-default::slow"), "effort", offer)).toEqual(["default", "low", "high"]);
  expect(Pick.parts(pick("openai-api:gpt-9-vega:turbo:slow"), "effort", offer)).toEqual(["default", "low", "high", "turbo"]);
  expect(Pick.parts(pick("openai-api:gpt-9-vega:turbo:slow"), "effort", OFFER)).toEqual(["default", "turbo"]);
});

test("a pick whose field changed to one its other fields don't go with moves those to what its vendor and model have", () => {
  const mend = (vendor: string, model: string, effort: string, speed: string) => Pick.mend({ vendor, model, effort, speed }, OFFER, ["duo"]);
  expect(mend("claude-sub", "gpt-9-vega", "none", "fast")).toBe("claude-sub:latest-default::slow");
  expect(mend("claude-sub", "haiku-7", "high", "slow")).toBe("claude-sub:haiku-7::slow");
  expect(mend("openai-api", "gpt-9-vega", "high", "fast")).toBe("openai-api:gpt-9-vega:high:fast");
  expect(mend("duo", "gpt-9-vega", "high", "fast")).toBe("duo");
  expect(mend("gone", "gpt-9-vega", "high", "fast")).toBe("gone:gpt-9-vega:high:fast");
  expect(mend("claude-api", "gpt-9-vega", "high", "fast")).toBe("claude-api:latest-default::slow");
});

const TOLD_NO_SPEED: Offer = { ...OFFER, listed: { ...OFFER.listed, "claude-api": { models: [claude("opus-7.1", { speeds: null })], latest: { opus: "opus-7.1" } } } };

test("where a vendor tells no speeds only slow is offered, and a pick saved on another runs on it till it's moved", () => {
  const [slow, fast] = ["claude-api:opus-7.1:low:slow", "claude-api:opus-7.1:low:fast"].map(pick);
  expect(Pick.parts(slow, "speed", TOLD_NO_SPEED)).toEqual(["slow"]);
  expect(Pick.moved(slow, "speed", TOLD_NO_SPEED, "fast")).toBe("opus-7.1 has no fast.");
  expect(Pick.read(Pick.sent(fast), TOLD_NO_SPEED, slow)).toBe("opus-7.1 has no speed fast; one of slow");

  expect(Pick.fit(Pick.found(fast, TOLD_NO_SPEED), fast)).toEqual({ effort: "low", speed: "fast" });
  expect(Pick.parts(fast, "speed", TOLD_NO_SPEED)).toEqual(["slow", "fast"]);
  expect(Pick.read(Pick.sent({ ...fast, effort: "high" }), TOLD_NO_SPEED, fast)).toEqual({ ...fast, effort: "high" });
  expect(Pick.moved(fast, "speed", TOLD_NO_SPEED, "slow")).toEqual(slow);
  expect(Pick.mend({ vendor: "claude-api", model: "latest-opus", effort: "low", speed: "fast" }, TOLD_NO_SPEED, [])).toBe("claude-api:latest-opus:low:slow");
});

const lute = (date: string) => claude("lute-4.5-" + date);

const dated = (...models: Model[]): Offer => ({ ...OFFER, hidden: [], listed: { "claude-sub": { models: [claude("opus-7.1"), ...models], latest: { lute: models[0].label } } } });

test("a model's trailing date isn't shown, unless another listed is the same but for it, and its id keeps it", () => {
  const shown = (offer: Offer) => Pick.parts(pick("claude-sub:opus-7.1::slow"), "model", offer);
  const one = dated(lute("20300101"));
  expect(shown(one)).toEqual(["latest-lute", "opus-7.1", "lute-4.5"]);
  expect(Pick.title(pick("claude-sub:lute-4.5-20300101::slow"), one)).toBe("lute-4.5");
  expect(Pick.found(pick("claude-sub:lute-4.5-20300101::slow"), one)?.id).toBe("claude-lute-4-5-20300101");

  expect(shown(dated(lute("20300101"), lute("20310101")))).toEqual(["latest-lute", "opus-7.1", "lute-4.5-20300101", "lute-4.5-20310101"]);
  expect(shown(dated(claude("lute-4.5"), lute("20300101")))).toEqual(["latest-lute", "opus-7.1", "lute-4.5", "lute-4.5-20300101"]);
});

test("a pick named with a model's date or without it is of that model, also once another date is listed, and never of another date", () => {
  const [both, one, other] = [dated(lute("20310101"), lute("20300101")), dated(lute("20300101")), dated(lute("20310101"))];
  const id = (label: string, offer: Offer) => Pick.found(pick("claude-sub:" + label + "::slow"), offer)?.id;
  for (const label of ["lute-4.5", "lute-4.5-20300101"]) {
    expect([one, both].map((offer) => id(label, offer))).toEqual(["claude-lute-4-5-20300101", "claude-lute-4-5-20300101"]);
    const saved = pick("claude-sub:" + label + ":low:slow");
    expect(Pick.read(Pick.sent({ ...saved, effort: "high" }), one, pick("claude-sub:opus-7.1::slow"))).toEqual({ ...saved, effort: "high" });
    for (const offer of [one, both]) {
      for (const from of ["claude-sub:opus-7.1:low:slow", "claude-sub:lute-4.5:low:slow"]) {
        const to = Pick.moved(pick(from), "model", offer, label);
        expect(typeof to === "string" ? to : Pick.label(to)).toBe("claude-sub:lute-4.5-20300101:low:slow");
      }
      expect(Pick.label(Pick.to_model(pick("claude-sub:opus-7.1:low:slow"), label, offer) ?? pick("claude-sub:opus-7.1::slow"))).toBe("claude-sub:lute-4.5-20300101:low:slow");
    }
    expect(Pick.mend({ vendor: "claude-sub", model: label, effort: "low", speed: "slow" }, one, [])).toBe("claude-sub:lute-4.5-20300101:low:slow");
    expect(Pick.models(["claude-sub"], { ...one, hidden: [label] }).map(([, model]) => Pick.name({ model }))).toEqual(["opus-7.1"]);
  }
  expect(id("lute-4.5-20300101", other)).toBeUndefined();
  expect([Pick.title(pick("claude-sub:lute-4.5-20300101::slow"), other), Pick.note(pick("claude-sub:lute-4.5-20300101::slow"), other)]).toEqual(["lute-4.5-20300101", "not listed now"]);
});
