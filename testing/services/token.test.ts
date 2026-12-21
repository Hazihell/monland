import "../home.ts";
import { expect, test } from "bun:test";
import { Team } from "../../core/team/team.ts";
import { Token } from "../../core/auth/auth.ts";
import { Tokens } from "../../features/scripts/scripts.ts";

Team.open();

test("the scripts' tokens are listed with the mon each acts as, by its id and its name", async () => {
  const mon = Team.add({ name: "Heron", about: "Counts the herons.", picture: "", prompt: null, account: "" });
  const { token } = Token.make(mon.id, "nightly", "script");
  const listed = (await (await Tokens.http(new Request("http://127.0.0.1/api/tokens"), "/api/tokens")).json()) as Array<Record<string, unknown>>;
  expect(listed.find((t) => t.id === token.id)).toMatchObject({ mon: mon.id, mon_name: "Heron", name: "nightly", kind: "script" });
});
