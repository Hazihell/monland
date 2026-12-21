import "../home.ts";
import { expect, test } from "bun:test";
import { Team } from "../../core/team/team.ts";

Team.open();

test("an edit's text fields are text", () => {
  expect(Team.edit(Team.first(), { picture: 7 })).toBe("picture is text.");
  expect(Team.edit(Team.first(), { about: ["a"] })).toBe("about is text.");
});

test("a mon sets its own name, look, prompt, the instructions for all mons, model, effort and Overview, but not what only the owner changes", () => {
  expect(Team.mine_refused({ name: "Nova", about: "x", picture: "head-01", prompt: "p", instructions: "r", model: "m", effort: "e", overview: true, overview_lines: 3 }, false)).toBeNull();
  expect(Team.mine_refused({ manage: true }, false)).toBe("Manage mons, which gives power over the other mons, is the user's to turn on or off, in your settings in the app. Nothing was changed.");
  expect(Team.mine_refused({ account: "work", name: "Nova" }, false)).toBe("Your Claude account is the user's to pick, in your settings in the app. Nothing was changed.");
  expect(Team.mine_refused({ mcp: { gmail: false } }, false)).toBe("The MCP servers are switched for every mon at once, by the user in the app. Nothing was changed.");
  expect(Team.mine_refused({ mood: "sunny" }, false)).toBe("No setting mood: set takes name, about, picture, prompt, instructions, model, effort, overview, overview_lines.");
});

test("a mon sets Overview's lines only with Overview on, or turned on with them", () => {
  const off = "overview_lines is Overview's: set it with overview true, or once Overview is on.";
  expect(Team.mine_refused({ overview_lines: 3 }, false)).toBe(off);
  expect(Team.mine_refused({ overview_lines: 3, overview: false }, true)).toBe(off);
  expect(Team.mine_refused({ overview_lines: 3 }, true)).toBeNull();
  expect(Team.mine_refused({ overview_lines: 3, overview: true }, false)).toBeNull();
});
