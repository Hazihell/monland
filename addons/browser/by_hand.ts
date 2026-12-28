import { press, select_all } from "./keys.ts";
import { frames_of, has, inside, look, mon_types, placed, send, type Frame, type Look, type Owner, type Placed, type Tab } from "./tabs.ts";
import type { Point } from "./world.ts";

const POINT = /^\s*(\d+)\s*,\s*(\d+)\s*$/;
const WRITES = /^(.|Space|Backspace|Delete)$/u;
const STEP_MS = 16;
const PIXELS_A_STEP = 40;
const STEPS = { least: 8, most: 30 };
const HELD_MS = 70;
const KEY_MS = 50;
const TYPES_MS = 20e3;

export function point_of(given: string, { view }: Look): Point {
  const [, x, y] = POINT.exec(given)?.map(Number) ?? [];
  if (x === undefined || x >= view.w || y >= view.h) {
    throw new Error("This tab is used by hand, so say where on the last picture, from 0,0 to " + view.w + "," + view.h + ": \"400,300\". by_hand: false ends that.");
  }
  return { x, y };
}

export async function in_frame(tab: Tab, points: Point[]): Promise<boolean> {
  const others = await Promise.all(frames_of(tab).filter((frame) => frame.session !== tab.session).map(placed));
  return points.some((at) => others.some((r) => r !== null && has(r, at)));
}

export async function click(owner: Owner, tab: Tab, to: Point): Promise<void> {
  if ((await look(tab))?.captchas.some((r) => has(r, to)) !== false) {
    throw new Error("needs_user: a captcha is the user's to do. Call hand_over.");
  }
  const { session } = tab;
  const mouse = (type: string, at: Point, more: object = {}) => send(session, "Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1, ...more });
  const from = owner.pointer;
  const steps = Math.round(Math.min(STEPS.most, Math.max(STEPS.least, Math.hypot(to.x - from.x, to.y - from.y) / PIXELS_A_STEP)));
  for (let k = 1; k <= steps; k++) {
    const gone = (1 - Math.cos((Math.PI * k) / steps)) / 2;
    await Promise.all([mouse("mouseMoved", { x: from.x + (to.x - from.x) * gone, y: from.y + (to.y - from.y) * gone }, { button: "none" }), Bun.sleep(STEP_MS)]);
  }
  owner.pointer = to;
  const down = mouse("mousePressed", to, { buttons: 1 });
  await Bun.sleep(HELD_MS);
  await Promise.all([down, mouse("mouseReleased", to)]);
}

async function heard(frame: Frame): Promise<boolean> {
  return await inside(frame, "heard_key").catch(() => true);
}

async function focus(tab: Tab, writes: boolean): Promise<{ frame: Frame | undefined; field: Placed | undefined }> {
  const into = await mon_types(tab, true);
  const field = (await look(tab))?.fields.find((f) => f.focused);
  if (writes && field?.secret === true) {
    throw new Error("needs_user: that field is for a password or a code, which are the user's to type. Call hand_over, or sign_in for a saved password.");
  }
  return { frame: into?.frame, field };
}

export async function key(tab: Tab, name: string): Promise<void> {
  const { frame } = await focus(tab, WRITES.test(name));
  await press(frame?.session ?? tab.session, name === "Space" ? " " : name, HELD_MS);
  if (frame !== undefined && !(await heard(frame))) {
    throw new Error("Not pressed: something else on the page took the focus.");
  }
}

export async function write(tab: Tab, text: string): Promise<void> {
  const { frame, field } = await focus(tab, true);
  if (frame === undefined) {
    throw new Error("nothing there takes text");
  }
  const { session } = frame;
  if (field !== undefined && field.value !== "") {
    await select_all(session);
    text === "" && await press(session, "Backspace", HELD_MS);
  }
  const signs = Array.from(text);
  const each = Math.min(KEY_MS, TYPES_MS / signs.length / 2);
  for (const [k, sign] of signs.entries()) {
    const here = (await mon_types(tab, true))?.frame === frame;
    here && await press(session, sign === "\n" ? "Shift+Enter" : sign, each);
    if (!here || !(await heard(frame))) {
      throw new Error("Only " + JSON.stringify(signs.slice(0, k).join("")) + " was typed there: something else on the page took the focus.");
    }
    await Bun.sleep(each);
  }
}
