import type { Locator } from "playwright-core";

// how far what stands last in the chat is from the view's end, as a frame paints it.
// scrollHeight counts what the list adds under it for a frame too, which no one sees
export async function off_end(view: Locator): Promise<number> {
  return await view.evaluate((el) => new Promise<number>((r) => requestAnimationFrame(() => new ResizeObserver((_, once) => {
    once.disconnect();
    const last = [...el.querySelectorAll("*")].findLast((x) => x.childElementCount === 0 && x.clientWidth > 0);
    r(Math.abs((last?.getBoundingClientRect().bottom ?? Infinity) - el.getBoundingClientRect().bottom));
  }).observe(el))));
}
