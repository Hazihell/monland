import "../home.ts";
import { expect, test } from "bun:test";
import { Brief } from "../../features/submons/submons.ts";
import { Team } from "../../core/team/team.ts";

Team.open();

// the file's tests share one database: each starts from no instructions
function fresh(): void {
  Team.instructions_set("", null);
}

test("the instructions for all mons are kept trimmed, each change keeping the ones before with who made it, none kept for no instructions", () => {
  fresh();
  const before = Team.instructions_versions().length;
  expect(Team.instructions_set("  Be brief.\n", null)).toBeNull();
  expect(Team.instructions()).toBe("Be brief.");
  expect(Team.instructions_versions().length).toBe(before);
  expect(Team.instructions_set("Be brief.\nAnswer in Portuguese.", "Nova")).toBeNull();
  expect(Team.instructions_set("Be brief.\nAnswer in Portuguese.", "Nova")).toBeNull();
  expect(Team.instructions_set("", null)).toBeNull();
  expect(Team.instructions()).toBe("");
  expect(Team.instructions_versions().slice(0, 2).map((v) => [v.who, v.prompt])).toEqual([[null, "Be brief.\nAnswer in Portuguese."], ["Nova", "Be brief."]]);
});

test("the history keeps the newest 50 versions", () => {
  fresh();
  for (let n = 1; n <= 52; n++) {
    Team.instructions_set("Version " + n + ".", null);
  }
  const kept = Team.instructions_versions();
  expect(kept.length).toBe(50);
  expect([kept[0].prompt, kept.at(-1)?.prompt]).toEqual(["Version 51.", "Version 2."]);
});

test("instructions past 64 KB are refused and save nothing", () => {
  fresh();
  Team.instructions_set("Be brief.", null);
  expect(Team.instructions_set("x".repeat(64 * 1024 + 1), null)).toBe("The instructions for all mons hold at most 64 KB.");
  expect(Team.instructions()).toBe("Be brief.");
  expect(Team.instructions_set(" " + "x".repeat(64 * 1024) + " ", null)).toBeNull();
});

test("a submon's brief has no instructions for all mons", () => {
  fresh();
  Team.instructions_set("Rule x7q.", null);
  const mon = { id: Team.first().id, name: "Mon" };
  for (const parts of [new Set<never>(), new Set(["view", "pins"] as const)]) {
    expect(JSON.stringify(Brief.submon(mon, null, [{ text: "A view.", mark: false }], true, "here", null, parts, new Set()))).not.toContain("x7q");
  }
});
