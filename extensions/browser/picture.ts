import { LEAST, masked } from "./secrets.ts";
import { alone, dots, drawn, look, secrets_in, send, type Look, type Owner, type Placed, type Tab } from "./tabs.ts";
import type { Rect } from "./world.ts";

const HIGH_MOST = 8000;
const QUALITY = 80;
const COVERS_MS = 5000;
const WIDER = 2;

type Picture = { data: string; cut: number | null; covered: boolean };

function boxes({ scroll }: Look, readable: Placed[]): Rect[] {
  return readable.map(({ rect: { x, y, w, h } }) => ({ x: x + scroll.x - WIDER, y: y + scroll.y - WIDER, w: w + 2 * WIDER, h: h + 2 * WIDER }));
}

async function to_cover(tab: Tab): Promise<Rect[] | null> {
  const seen = await look(tab);
  if (seen === null) {
    return null;
  }
  const readable = seen.fields.filter((f) => f.secret && f.readable && f.value !== "");
  const [covers, own] = [boxes(seen, readable), secrets_in(seen)];
  const texts = await drawn(tab, covers);
  // the first signs of a code are too few to be found, and a page may draw each in a box with words between
  const part = secrets_in({ fields: readable }).some((x) => x.length > 0 && x.length < LEAST);
  return part || [...texts, ...texts.map((text) => text.replace(/\D/g, ""))].some((text) => masked(text, own) !== text) ? null : covers;
}

async function covered(data: string, covers: Rect[]): Promise<string> {
  const paints = async (of: string, all: Rect[], quality: number) => {
    const img = new Image();
    img.src = "data:image/jpeg;base64," + of;
    await img.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const on = canvas.getContext("2d");
    on?.drawImage(img, 0, 0);
    all.forEach(({ x, y, w, h }) => on?.fillRect(x, y, w, h));
    return on === null ? "" : canvas.toDataURL("image/jpeg", quality / 100).split(",")[1];
  };
  return String(await alone((run) => run("(" + paints.toString() + ")(" + [data, covers, QUALITY].map((x) => JSON.stringify(x)).join() + ")", COVERS_MS, true)));
}

// null: the page shows a password or a code outside the field it was typed in
export async function picture(owner: Owner, tab: Tab, view: Look["view"], of: Rect | "page" | "view"): Promise<Picture | null> {
  const before = await to_cover(tab);
  const { cssContentSize: all, cssLayoutViewport: { pageX, pageY } } = await send(tab.session, "Page.getLayoutMetrics");
  const part = of === "page" ? { x: 0, y: 0, w: all.width, h: Math.min(all.height, HIGH_MOST) } : of === "view" ? { x: pageX, y: pageY, ...view } : { ...of, x: of.x + pageX, y: of.y + pageY };
  const by = of === "page" || (of === "view" && owner.by_hand) ? 1 : dots(owner);
  const { data } = await send(tab.session, "Page.captureScreenshot", { format: "jpeg", quality: QUALITY, captureBeyondViewport: of !== "view", clip: { x: part.x, y: part.y, width: part.w, height: part.h, scale: by / dots(owner) } });
  const after = await to_cover(tab);
  if (before === null || after === null) {
    return null;
  }
  const covers = [...before, ...after].map(({ x, y, w, h }) => ({ x: (x - part.x) * by, y: (y - part.y) * by, w: w * by, h: h * by }));
  return { data: covers.length === 0 ? data : await covered(data, covers), cut: of === "page" && all.height > HIGH_MOST ? Math.round(all.height) : null, covered: covers.length > 0 };
}
