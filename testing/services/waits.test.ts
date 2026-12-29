import "../home.ts";
import { expect, test } from "bun:test";
import { Waits } from "../../core/waits/waits.ts";
import { mon_id } from "../ids.ts";

test("what the app asks first on a new database is kept", () => {
  Waits.put(mon_id("mon-a"), { key: "a", text: "Archive it?", note: "", to: "/waiting" }, 5);
  expect(Waits.of("mon-a")).toMatchObject([{ $: "own", key: "a", text: "Archive it?", since: 5, noted: false, to: "/waiting" }]);
});

test("a question's stamp is the same whatever the order of what it is made of, or when it came, and another for other words", () => {
  const stamp = Waits.stamp({ since: 1, note: "It is done.", text: "Archive it?" } as { since: number });
  expect(Waits.stamp({ text: "Archive it?", since: 2, note: "It is done." } as { since: number })).toBe(stamp);
  expect(Waits.stamp({ text: "Archive it?", since: 1, note: "It isn't done." } as { since: number })).not.toBe(stamp);
});
