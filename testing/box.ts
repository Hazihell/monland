import type { Locator } from "playwright-core";

export async function box_text(field: Locator): Promise<string> {
  return (await field.inputValue()).replace(/[\u{100000}-\u{10FFFF}]/gu, "◆");
}
