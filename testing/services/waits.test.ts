import "../home.ts";
import { expect, test } from "bun:test";
import { Waits } from "../../core/waits/waits.ts";
import { mon_id } from "../ids.ts";

test("what the app asks first on a new database is kept", () => {
  Waits.put(mon_id("mon-a"), { key: "a", text: "Archive it?", note: "", to: "/waiting" }, 5);
  expect(Waits.of("mon-a")).toMatchObject([{ $: "own", key: "a", text: "Archive it?", since: 5, noted: false, to: "/waiting" }]);
});

test("a question's stamp is the same whatever the order of what it is made of, or when it came, and another for other words", () => {
  const stamp = Waits.stamp({ since: 1, note: "It is done.", text: "Archive it?" });
  expect(Waits.stamp({ text: "Archive it?", since: 2, note: "It is done." })).toBe(stamp);
  expect(Waits.stamp({ text: "Archive it?", since: 1, note: "It isn't done." })).not.toBe(stamp);
});

test("a question long enough to stand alone keeps its stamp under another title, so an answer to it stays good; a short one asks something else then", () => {
  const long = "Refunds are shown twice on the bill since the last update. Merge the fix for it before Friday?";
  const stamp = Waits.stamp({ since: 1, text: long, options: ["Yes", "No"] });
  expect(Waits.stamp({ since: 1, text: "Merge the refund fix", asks: long, options: ["Yes", "No"] })).toBe(stamp);
  expect(Waits.stamp({ since: 1, text: "Merge the refund fix", asks: long.replace("Friday", "Monday"), options: ["Yes", "No"] })).not.toBe(stamp);
  expect(Waits.stamp({ since: 1, text: "Merge the refund fix", asks: "Yes or no?" })).not.toBe(Waits.stamp({ since: 1, text: "Take the shop down", asks: "Yes or no?" }));
});
