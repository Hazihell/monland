import "../home.ts";
import { expect, test } from "bun:test";
import { Waits } from "../../core/waits/waits.ts";
import { mon_id } from "../ids.ts";

test("what the app asks first on a new database is kept", () => {
  Waits.put(mon_id("mon-a"), { key: "a", text: "Archive it?", note: "", to: "/waiting" }, 5);
  expect(Waits.of("mon-a")).toMatchObject([{ $: "own", key: "a", text: "Archive it?", since: 5, noted: false, to: "/waiting" }]);
});
