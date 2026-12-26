import { Gone } from "./cdp.ts";
import { frames_of, inside, send, top_of, type Frame, type Tab } from "./tabs.ts";
import { WORLD, type Point } from "./world.ts";

type Scaled = Point & { scale: number };

export type Aim = { frame: Frame; base: Scaled; at: Point; in_frame: Point };

export type Gesture = "tap" | "drag" | "scroll";

const SETTLE_MS = 100;
const HEARD_MS = 500;
const LET_BY_MOST_MS = 60e3;
const KEPT_OUT_MS = 2000;
const TRIES = 3;

const WHOLE: Scaled = { x: 0, y: 0, scale: 1 };

const out_of = (from: Scaled, { x, y }: Point): Point => ({ x: from.x + x * from.scale, y: from.y + y * from.scale });
const into = (to: Scaled, { x, y }: Point): Point => ({ x: (x - to.x) / to.scale, y: (y - to.y) / to.scale });

type Child = { frame: Frame | undefined; box: Scaled; bent: boolean };
type NowAt = (frame: Frame, at: Point) => Promise<(Point & { frame: boolean }) | null>;

export async function aimed(tab: Tab, at: Point, to: Gesture, now_at: NowAt): Promise<Aim | null> {
  let [frame, own, base] = [top_of(tab), WHOLE, WHOLE];
  while (frame !== undefined) {
    const found = await found_in(tab, frame, own, at, now_at);
    if (found === null) {
      return null;
    }
    const { here, child } = found;
    if (child === null) {
      return { frame, base, at: out_of(base, here), in_frame: into(own, here) };
    }
    if (child.bent && to !== "scroll") {
      return null;
    }
    at = into(child.box, here);
    [own, base] = child.frame?.session === frame.session ? [child.box, base] : [WHOLE, { ...out_of(base, child.box), scale: base.scale * child.box.scale }];
    ({ frame } = child);
  }
  return null;
}

async function found_in(tab: Tab, frame: Frame, own: Scaled, at: Point, now_at: NowAt): Promise<{ here: Point; child: Child | null } | null> {
  let to = await now_at(frame, at);
  for (let k = 0; k < TRIES && to !== null; k++) {
    const here = out_of(own, to);
    const child = await child_at(tab, frame, here);
    const after = child === null && !to.frame ? to : await now_at(frame, at);
    const moved_meanwhile = !Bun.deepEquals(after, to);
    if (!moved_meanwhile) {
      return { here, child };
    }
    to = after;
  }
  return null;
}

async function child_at(tab: Tab, { id, session }: Frame, { x, y }: Point): Promise<Child | null> {
  const frames = new Map(frames_of(tab).map((f) => [f.id, f]));
  if (![...frames.values()].some((f) => f.parent === id)) {
    return null;
  }
  const { cssLayoutViewport: { pageX, pageY } } = await send(session, "Page.getLayoutMetrics");
  const hit = await send(session, "DOM.getNodeForLocation", { x: Math.floor(x + pageX), y: Math.floor(y + pageY) }).catch(() => null);
  if (hit === null) {
    return null;
  }
  const { node } = await send(session, "DOM.describeNode", { backendNodeId: hit.backendNodeId });
  let at = node.frameId ?? hit.frameId;
  while (at !== id && frames.get(at)?.parent !== id) {
    const above = frames.get(at)?.parent;
    if (above === null || above === undefined) {
      return { frame: undefined, box: WHOLE, bent: false };
    }
    at = above;
  }
  if (at === id) {
    return null;
  }
  const { backendNodeId } = await send(session, "DOM.getFrameOwner", { frameId: at });
  const { content: [left, top, right, , , bottom], border, width, height } = (await send(session, "DOM.getBoxModel", { backendNodeId })).model;
  const [scale, inner] = [scale_of(border, width, height), frames.get(at)];
  const bent = scale === null && inner?.session !== session;
  const on_edge = x < left || y < top || x >= right || y >= bottom;
  return on_edge && !bent ? null : { frame: inner, box: { x: left, y: top, scale: scale ?? (border[2] - border[0]) / width }, bent };
}

// null for a box that is turned, skewed, mirrored or stretched. Chrome gives its width and
// height in whole pixels, up to one off
function scale_of([x1, y1, x2, y2, x3, y3, x4, y4]: number[], width: number, height: number): number | null {
  const [across, down] = [x2 - x1, y3 - y2];
  const straight = [y2 - y1, x3 - x2, y4 - y3, x4 - x1].every((by) => Math.abs(by) < 1);
  const least = Math.max(across / (width + 1), down / (height + 1));
  const most = Math.min(across / (width - 1), down / (height - 1));
  if (!straight || least > most) {
    return null;
  }
  if (least <= 1 && most >= 1) {
    return 1;
  }
  return width > height ? across / width : down / height;
}

export async function mouse({ frame, base }: Aim, type: string, at: Point, more: object = {}): Promise<boolean> {
  return await send(frame.session, "Input.dispatchMouseEvent", { type, ...into(base, at), button: "left", clickCount: 1, ...more }).then(() => true, (err: unknown) => {
    if (!(err instanceof Gone)) {
      throw err;
    }
    return false;
  });
}

// Chrome reads a mouse event's numbers as those of the part a card has it draw, so
// it may miss another site's frame, or go into one beside the point
export async function ready_for(tab: Tab, aim: Aim, to: Gesture): Promise<() => Promise<void>> {
  const frames = frames_of(tab);
  const others = frames.filter((f) => f.session !== aim.frame.session && frames.find((p) => p.id === f.parent)?.session === aim.frame.session);
  if (others.length === 0) {
    return async () => {};
  }
  const heard = async (): Promise<boolean> => {
    try {
      await inside(aim.frame, "take_hover");
      await mouse(aim, "mouseMoved", aim.at, { button: "none" });
      return await inside(aim.frame, "take_hover");
    } catch {
      return false;
    }
  };
  let clear = to !== "drag" && await heard();
  const backs = clear && to === "tap" ? [] : await Promise.all(others.map((f) => lets_by(f, aim.frame.session).catch(() => async () => {})));
  to === "drag" && await Bun.sleep(SETTLE_MS);
  const end = Date.now() + HEARD_MS;
  while (!clear && Date.now() < end) {
    clear = await heard();
  }
  const keep_out = async (ms: number) => await Promise.all(frames.filter((f) => f.session !== aim.frame.session).map((f) => inside(f, "keeps_out", ms).catch(() => {})));
  to !== "scroll" && await keep_out(KEPT_OUT_MS);
  return async () => {
    await Promise.all([keep_out(0), ...backs.map((back) => back())]);
  };
}

async function lets_by({ id, parent }: Frame, session: string): Promise<() => Promise<void>> {
  const { backendNodeId } = await send(session, "DOM.getFrameOwner", { frameId: id });
  const { executionContextId } = await send(session, "Page.createIsolatedWorld", { frameId: parent, worldName: WORLD });
  const { object: { objectId } } = await send(session, "DOM.resolveNode", { backendNodeId, executionContextId });
  const by = (await send(session, "Runtime.callFunctionOn", { objectId, functionDeclaration: "function (duration) { " + WORLD + ".lets_by(this, true); return this.animate([{ pointerEvents: 'none' }, { pointerEvents: 'none' }], { duration }); }", arguments: [{ value: LET_BY_MOST_MS }] })).result.objectId;
  return async () => {
    await send(session, "Runtime.callFunctionOn", { objectId: by, functionDeclaration: "function () { this.cancel(); }" }).catch(() => {});
    await send(session, "Runtime.callFunctionOn", { objectId, functionDeclaration: "function () { " + WORLD + ".lets_by(this, false); }" }).catch(() => {});
  };
}
