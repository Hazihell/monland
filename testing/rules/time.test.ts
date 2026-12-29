import { expect, test } from "bun:test";
import { short_day_said } from "../../lib/time.ts";

test("a day of another year is said with its year, one of this year without", () => {
  const now = new Date(2026, 11, 29, 12).getTime();
  expect(short_day_said(new Date(2026, 11, 3, 12).getTime(), now)).toMatch(/^(3 Dec|Dec 3)$/);
  expect(short_day_said(new Date(2025, 11, 3, 12).getTime(), now)).toMatch(/^\D*3\D+2025$/);
});
