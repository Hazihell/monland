import { expect, test } from "bun:test";
import { SignIns } from "../../SignIns.ts";

const ENDS = Date.parse("2027-01-17T12:00:00Z");
const DAY = 864e5;

test("a sign-in's reminder is due a week before it ends, a day before, and once it has ended, each once", () => {
  expect(SignIns.due(ENDS, ENDS - 7 * DAY - 1, [])).toBeNull();
  expect(SignIns.due(ENDS, ENDS - 7 * DAY, [])).toBe("7d");
  expect(SignIns.due(ENDS, ENDS - DAY - 1, [])).toBe("7d");
  expect(SignIns.due(ENDS, ENDS - DAY, [])).toBe("1d");
  expect(SignIns.due(ENDS, ENDS - 1, [])).toBe("1d");
  expect(SignIns.due(ENDS, ENDS, [])).toBe("ended");

  expect(SignIns.due(ENDS, ENDS - 3 * DAY, ["7d"])).toBeNull();
  expect(SignIns.due(ENDS, ENDS - 3600e3, ["7d", "1d"])).toBeNull();
  expect(SignIns.due(ENDS, ENDS + DAY, ["7d", "1d", "ended"])).toBeNull();
});

test("a server down for days sends only the reminder due now, not each it missed", () => {
  expect(SignIns.due(ENDS, ENDS - 3600e3, [])).toBe("1d");
  expect(SignIns.due(ENDS, ENDS + 2 * DAY, ["7d"])).toBe("ended");
});

test("a sign-in whose end isn't known has no reminder", () => {
  expect(SignIns.due(null, ENDS, [])).toBeNull();
});
