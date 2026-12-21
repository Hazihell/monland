import "../home.ts";
import { expect, test } from "bun:test";
import { Team } from "../../core/team/team.ts";
import { Token } from "../../core/auth/auth.ts";
import { Disk } from "../../core/disk/disk.ts";
import { Tokens } from "../../features/scripts/scripts.ts";

Team.open();

test("the scripts' tokens are listed with the mon each acts as, by its id and its name", async () => {
  const mon = Team.add({ name: "Heron", about: "Counts the herons.", picture: "", prompt: null, account: "" });
  const { token } = Token.make(mon.id, "nightly", "script");
  const listed = (await Tokens.http(new Request("http://127.0.0.1/api/tokens"), "/api/tokens").json()) as Array<Record<string, unknown>>;
  expect(listed.find((t) => t.id === token.id)).toMatchObject({ mon: mon.id, mon_name: "Heron", name: "nightly", kind: "script" });
});

test("a token of a kind this version doesn't know signs no one in, and the error says so", () => {
  const { token, secret } = Token.make(Team.first().id, "later", "script");
  Disk.open().query("update tokens set kind = 'guest' where id = ?").run(token.id);
  expect(() => Token.of(new Request("http://127.0.0.1/", { headers: { authorization: "Bearer " + secret } }))).toThrow("this version can't read the row " + token.id + " of tokens: kind \"guest\"");
});
