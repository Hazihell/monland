import { expect, test } from "bun:test";
import { Diff } from "../../lib/diff.ts";

test("an empty text has no lines: a text from or to nothing is all added or all taken out", () => {
  expect(Diff.unified("", "One.\nTwo.", 10)).toBe("@@ -1,0 +1,2 @@\n+One.\n+Two.");
  expect(Diff.unified("One.", "", 10)).toBe("@@ -1,1 +1,0 @@\n-One.");
});
