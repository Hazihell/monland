import { expect, test } from "bun:test";
import { DATA_DIR } from "../../lib/env.ts";

test("a test that names no data folder gets the suite's own, never the one its caller's MONHIVE_DIR says", () => {
  expect(DATA_DIR).toStartWith(process.env.MONHIVE_TEST_DIR + "/");
});
