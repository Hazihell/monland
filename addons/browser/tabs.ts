import * as fs from "node:fs";
import * as path from "node:path";
import type { Locale, ToAddon } from "../../protocol/addon.ts";
import { rect_of, type Cdp, type Evaluated, type Event, type Tree } from "./cdp.ts";
import { end_leftovers, RUN, start, type Chrome } from "./chrome.ts";
import { Downloads, NOBACKUP, type Picker } from "./files.ts";
import { Gate } from "./gate.ts";
import type { Hand, Until } from "./hand.ts";
import type { Watch } from "./watch.ts";
import { brief, keep_typed, masked, was_typed } from "./secrets.ts";
import { log } from "./wire.ts";
import { source, WORLD, type Field, type Kind, type Point, type Rect, type Typed, type World } from "./world.ts";

type Call = Extract<ToAddon, { $: "call" }>;
export type MonId = Call["mon"];
type SubmonId = NonNullable<Call["submon"]>;

export type Frame = { id: string; parent: string | null; no: number; came_at: number; session: string; world: Promise<string> | null };
export type Ask = { to: string; at: number; session: string; frame: string; answered_at: number };
type Session = { id: string; tab: Tab; parent: string | null; root: string };
export type Tab = { target: string; session: string; opener: string | null; owner: Owner | null; loads: boolean; asks: Map<string, Ask>; crashed_at: number; alone: boolean };

export type Owner = {
  name: string; mon: MonId; submon: SubmonId | undefined; tabs: Tab[]; tab: Tab | null; last: string | null; at: number;
  turn: Promise<unknown>; hand: Hand | null; watch: Watch | null; bound: string; agents: number; width: number | null; where: string; accept: boolean; picker: Picker | null; said: string[];
  by_hand: boolean; pointer: Point;
  passes: boolean;
};

export type Placed = Field & { frame: Frame; origin: string; page: string };
export type Look = { came_at: number; url: string; title: string; status: number; loaded: boolean; ready: boolean; hints: boolean; view: { w: number; h: number }; scroll: Point; fields: Placed[]; typed: Typed[]; need: { kind: Kind; rect: Rect } | null; captchas: Rect[]; captcha_frames: Frame[]; marked: Rect | null; moved_at: number };

const FILE = "tabs.json";
const FORGET_MS = 30 * 24 * 3600e3;
const STEP_MS = 60e3;
const STRAY_MS = 1000;
const CRASHES_MS = 60e3;
const SAID_MOST = 5;
const LOADED_MS = 5000;
const BUSY_MS = 1500;
const LOOKS_MS = 25;
const PHONE_MOST = 600;
const PRESSES = ["mousedown", "pointerdown"];
const LISTENS_TO_ALL = 40;
const REFUSED = "net::ERR_HTTP_RESPONSE_CODE_FAILURE";

const KINDS: Kind[] = ["sign-in", "code", "captcha", "approval"];
export const CAPTCHA = /recaptcha\/(api2|enterprise)\/(anchor|bframe)|hcaptcha\.com\/captcha|challenges\.cloudflare\.com|arkoselabs|funcaptcha|captcha-delivery\.com|geetest\.com/;
const UNSEEN = /[?&]size=invisible/;

const AGENT = path.join(import.meta.dir, "node_modules", "@agent-browser", "cli-" + ({ linux: "linux-" + process.arch + "-gnu", darwin: "darwin-" + process.arch, win32: "win32-x64-msvc" } as Record<string, string>)[process.platform], "bin", "agent-browser" + (process.platform === "win32" ? ".exe" : ""));

const OWNERS = new Map<string, Owner>();
const SESSIONS = new Map<string, Session>();
const FRAMES = new Map<string, Frame>();
const CAST = new Map<string, (event: Extract<Event, { method: "Page.screencastFrame" }>["params"]) => void>();

let starts: Promise<void> | null = null;
let chrome: Chrome | null = null;
let gate: Gate | null = null;
let frames = 0;
let named = 0;
let nowhere: Promise<string> | null = null;

function new_owner(mon: MonId, submon?: SubmonId): Owner {
  return { name: "o" + named++, mon, submon, tabs: [], tab: null, last: null, at: 0, turn: Promise.resolve(), hand: null, watch: null, bound: "", agents: 0, width: null, where: "", accept: false, picker: null, said: [], by_hand: false, pointer: { x: 0, y: 0 }, passes: false };
}

export function owner_of(mon: MonId, submon?: SubmonId): Owner {
  const key = mon + (submon === undefined ? "" : "/" + submon);
  const owner = OWNERS.get(key) ?? new_owner(mon, submon);
  OWNERS.set(key, owner);
  owner.at = Date.now();
  return owner;
}

export async function passing<T>(mon: MonId, act: (owner: Owner) => Promise<T>): Promise<T> {
  const owner: Owner = { ...new_owner(mon), at: Infinity, passes: true };
  OWNERS.set(owner.name, owner);
  try {
    return await act(owner);
  } finally {
    await Promise.all(owner.tabs.map((tab) => close(tab).catch(() => {})));
    OWNERS.delete(owner.name);
  }
}

export function owners(): Owner[] {
  return [...OWNERS.values()];
}

export function in_turn<T>(owner: Owner, act: () => Promise<T>): Promise<T> {
  const mine = owner.turn.then(act);
  owner.turn = mine.catch(() => {});
  return mine;
}

type Saved = { mon: MonId; submon?: SubmonId; last: string; at: number; agents: number; width: number | null; by_hand: boolean; hand?: { key?: string; why: string; until: Until; full: boolean; save: boolean } };

export function remember(): void {
  const all = owners().filter((o) => o.last !== null && o.at > Date.now() - FORGET_MS).map((o): Saved => {
    const url = o.last ?? "";
    return { mon: o.mon, submon: o.submon, last: masked(url) === url ? url : masked(url.split(/[?#]/)[0]), at: o.at, agents: o.agents, width: o.width, by_hand: o.by_hand, ...(o.hand === null ? {} : { hand: { key: o.hand.key, why: masked(o.hand.why), until: o.hand.until, full: o.hand.full, save: o.hand.save } }) };
  });
  fs.writeFileSync(FILE + ".new", JSON.stringify(all), { mode: 0o600 });
  fs.renameSync(FILE + ".new", FILE);
}

export function remembered(): Array<{ owner: Owner; hand: Saved["hand"] }> {
  end_leftovers();
  let all: unknown;
  try {
    all = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    return [];
  }
  return (all as Saved[]).map(({ hand, mon, submon, ...rest }) => ({ owner: Object.assign(owner_of(mon, submon), rest), hand }));
}

export async function browser(file: string, locale: Locale, mon: MonId, over: () => void): Promise<void> {
  starts ??= (async () => {
    const it = chrome = await start(file, locale, mon, (event) => void hear(event).catch((err: unknown) => log(String(err))));
    gate = new Gate(it.url, (name, target) => owners().some((o) => o.name === name && o.tabs.some((t) => t.target === target)), (name) => {
      [...SESSIONS.values()].filter((s) => s.tab.owner?.name === name).forEach((s) => refuse_passkeys(it.cdp, s.id));
    });
    void it.cdp.over.then(() => {
      if (chrome === it) {
        lost();
        over();
      }
    });
    await it.cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "page" }] });
  })().catch((err: unknown) => {
    starts = null;
    throw err;
  });
  await starts;
}

function up(): Chrome {
  if (chrome === null) {
    throw new Error("the browser closed");
  }
  return chrome;
}

function lost(): void {
  gate?.end();
  [starts, chrome, gate, nowhere] = [null, null, null, null];
  for (const o of OWNERS.values()) {
    unbind(o);
    Object.assign(o, { tabs: [], tab: null });
    o.watch?.end();
  }
  Downloads.none_left();
  SESSIONS.clear();
  FRAMES.clear();
  CAST.clear();
}

export async function stop(): Promise<void> {
  await starts?.catch(() => {});
  const it = chrome;
  if (it !== null) {
    lost();
    await it.stop().catch(() => {});
  }
}

export async function keep_signed_in(): Promise<void> {
  await chrome?.keep();
}

export async function sweep(idle_ms: number): Promise<void> {
  const idle = (o: Owner) => o.tab !== null && o.hand === null && o.at < Date.now() - idle_ms;
  for (const o of owners().filter(idle)) {
    await in_turn(o, async () => {
      if (!idle(o)) {
        return;
      }
      for (const tab of o.tabs) {
        await close(tab).catch(() => {});
      }
      Object.assign(o, { tabs: [], tab: null });
      unbind(o);
    });
  }
  if (chrome !== null && owners().every((o) => o.tab === null && o.hand === null && o.at < Date.now() - STRAY_MS)) {
    await stop();
  }
}

export async function send<K extends string>(session: string, method: K, params: object = {}) {
  return await up().cdp.send(method, params, method === "Target.closeTarget" ? undefined : session);
}

// Chrome's own passkey window is in no picture, and takes every key and tap while
// it is open: a key that holds none and refuses to make one answers in its stead
function refuse_passkeys(cdp: Cdp, session: string): void {
  cdp.tell("WebAuthn.disable", {}, session);
  cdp.tell("WebAuthn.enable", {}, session);
  cdp.tell("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "usb", hasUserVerification: true, isUserVerified: false } }, session);
}

async function hear(event: Event): Promise<void> {
  const from = event.sessionId;
  switch (event.method) {
    case "Target.attachedToTarget": {
      const { sessionId, targetInfo: { targetId, type, openerId, parentFrameId } } = event.params;
      const outer = from === undefined ? undefined : SESSIONS.get(from);
      const tab = outer?.tab ?? { target: targetId, session: sessionId, opener: openerId ?? null, owner: null, loads: false, asks: new Map(), crashed_at: 0, alone: false };
      SESSIONS.set(sessionId, { id: sessionId, tab, parent: from ?? null, root: targetId });
      const { cdp, url } = up();
      const first: Array<[string, object?]> = [
        ["Page.enable"], ["DOM.enable"], ["Network.enable"],
        // a page of Chrome's own port is a console into every tab
        ["Fetch.enable", { patterns: ["http", "https", "ws"].map((scheme) => ({ urlPattern: scheme + "://*:" + new URL(url).port + "/*" })) }],
        ["Page.addScriptToEvaluateOnNewDocument", { source: source(), worldName: WORLD, runImmediately: true }],
        // its window would hold the page until someone closes it
        ["Page.addScriptToEvaluateOnNewDocument", { source: "window.print = () => {}" }],
        ["Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "iframe" }] }],
        ...(type === "page" ? [["Emulation.setFocusEmulationEnabled", { enabled: true }]] as Array<[string, object?]> : []),
        ["Runtime.runIfWaitingForDebugger"],
      ];
      refuse_passkeys(cdp, sessionId);
      first.forEach(([method, params]) => cdp.tell(method, params, sessionId));
      framed(targetId, sessionId, parentFrameId);
      void cdp.send("Page.getFrameTree", {}, sessionId).then(({ frameTree }) => {
        const each = ({ frame, childFrames }: Tree): void => {
          FRAMES.get(frame.id)?.session === sessionId || framed(frame.id, sessionId, frame.parentId);
          childFrames?.forEach(each);
        };
        each(frameTree);
      }, () => {});
      if (outer === undefined) {
        adopt_or_close(tab);
      }
      return;
    }
    case "Target.detachedFromTarget":
      drop_session(event.params.sessionId);
      return;
    case "Page.frameAttached":
      framed(event.params.frameId, from ?? "", event.params.parentFrameId);
      return;
    case "Page.frameNavigated":
      framed(event.params.frame.id, from ?? "", event.params.frame.parentId);
      SESSIONS.get(from ?? "")?.tab.target === event.params.frame.id && SESSIONS.get(from ?? "")?.tab.asks.clear();
      return;
    case "Page.frameDetached":
      FRAMES.get(event.params.frameId)?.session === from && FRAMES.delete(event.params.frameId);
      return;
    case "Fetch.requestPaused":
      await send(from ?? "", "Fetch.failRequest", { requestId: event.params.requestId, errorReason: "BlockedByClient" });
      return;
    case "Network.requestWillBeSent": {
      const { requestId, type = "", frameId = "", request: { method, url } } = event.params;
      const tab = SESSIONS.get(from ?? "")?.tab;
      if (/^(Fetch|XHR)$/.test(type) || (type === "Document" && frameId === tab?.target)) {
        tab?.asks.has(requestId) || tab?.asks.set(requestId, { to: method + " " + page_of(url).replace(/\d+/g, ""), at: Date.now(), session: from ?? "", frame: frameId, answered_at: Infinity });
      }
      return;
    }
    case "Network.responseReceived": {
      const ask = SESSIONS.get(from ?? "")?.tab.asks.get(event.params.requestId);
      ask !== undefined && (ask.answered_at = Date.now());
      return;
    }
    case "Network.loadingFinished":
    case "Network.loadingFailed":
      SESSIONS.get(from ?? "")?.tab.asks.delete(event.params.requestId);
      return;
    case "Page.fileChooserOpened":
      await picks(from ?? "", event.params);
      return;
    case "Browser.downloadWillBegin": {
      const { frameId, guid, suggestedFilename } = event.params;
      const tab = SESSIONS.get(FRAMES.get(frameId)?.session ?? "")?.tab ?? [...SESSIONS.values()].find((s) => s.root === frameId)?.tab;
      Downloads.begins(guid, suggestedFilename, tab?.owner ?? null) || up().cdp.tell("Browser.cancelDownload", { guid });
      return;
    }
    case "Browser.downloadProgress":
      Downloads.goes_on(event.params) || up().cdp.tell("Browser.cancelDownload", { guid: event.params.guid });
      return;
    case "Page.frameStartedLoading":
    case "Page.frameStoppedLoading": {
      const tab = SESSIONS.get(from ?? "")?.tab;
      if (tab?.target === event.params.frameId) {
        tab.loads = event.method === "Page.frameStartedLoading";
      }
      return;
    }
    case "Page.loadEventFired": {
      const session = SESSIONS.get(from ?? "");
      if (session?.parent === null) {
        session.tab.loads = false;
      }
      return;
    }
    case "Page.javascriptDialogOpening":
      asked(from ?? "", event.params);
      return;
    case "Inspector.targetCrashed":
      await crashed(from ?? "");
      return;
    case "Page.screencastFrame":
      CAST.get(from ?? "")?.(event.params);
  }
}

function framed(id: string, session: string, parent = FRAMES.get(id)?.parent ?? null): void {
  FRAMES.set(id, { id, parent, no: ++frames, came_at: Date.now(), session, world: null });
}

// Chrome may not say how a request ended whose page is gone
export function asks_of(tab: Tab): Ask[] {
  return [...tab.asks.values()].filter(({ frame, at }) => at >= (FRAMES.get(frame)?.came_at ?? Infinity));
}

// a page the frame went on to in another process may have the number of our
// world for its own, and what a page answers as ours is told a password: the
// same number before and after says the object is of our world
async function world_of({ session, id }: Frame): Promise<string> {
  const made = async () => (await send(session, "Page.createIsolatedWorld", { frameId: id, worldName: WORLD })).executionContextId;
  const contextId = await made();
  const { result: { objectId } } = await send(session, "Runtime.evaluate", { expression: source() + WORLD, contextId });
  if (objectId === undefined || await made() !== contextId) {
    throw new Error("the page went on");
  }
  return objectId;
}

async function crashed(id: string): Promise<void> {
  const session = SESSIONS.get(id);
  if (session === undefined || session.parent !== null) {
    drop_session(id);
    return;
  }
  const { tab } = session;
  if (tab.crashed_at > Date.now() - CRASHES_MS) {
    await close(tab);
    return;
  }
  tab.crashed_at = Date.now();
  frames_of(tab).forEach((f) => FRAMES.delete(f.id));
  tab.loads = true;
  tab.owner?.said.push("The page crashed and was loaded again: what was typed before is gone, and so are the old refs.");
  tab.owner?.hand?.starts_over();
  const { entries, currentIndex } = await send(id, "Page.getNavigationHistory");
  // a reload would send a form a second time
  up().cdp.tell("Page.navigate", { url: entries[currentIndex].url }, id);
}

function drop_session(id: string): void {
  const gone = SESSIONS.get(id);
  SESSIONS.delete(id);
  chrome?.cdp.drop(id);
  // Chrome doesn't tell of the frames within it, which go with it
  [...SESSIONS.values()].filter((s) => s.parent === id).forEach((s) => drop_session(s.id));
  [...FRAMES.values()].filter((f) => f.session === id).forEach((f) => FRAMES.delete(f.id));
  if (gone?.parent === null) {
    const owner = gone.tab.owner;
    if (owner !== null) {
      owner.tabs = owner.tabs.filter((t) => t !== gone.tab);
      owner.tab = owner.tab === gone.tab ? owner.tabs.at(-1) ?? null : owner.tab;
      owner.tab === null && owner.watch?.end();
    }
  }
}

function adopt_or_close(tab: Tab): void {
  const owner = owners().find((o) => !o.passes && o.tabs.some((t) => t.target === tab.opener));
  if (owner !== undefined) {
    void take(owner, tab);
    owner.said.push("The page opened a new tab, and you are in it.");
    return;
  }
  // agent-browser opens a page of its own as it connects
  setTimeout(() => {
    if (tab.owner === null && !tab.alone && SESSIONS.has(tab.session)) {
      send(tab.session, "Target.closeTarget", { targetId: tab.target }).catch(() => {});
    }
  }, STRAY_MS);
}

async function take(owner: Owner, tab: Tab): Promise<void> {
  tab.owner = owner;
  owner.tabs.push(tab);
  owner.tab = tab;
  gate?.owned(owner.name, tab.target);
  owner.width === null || await fit(tab).catch(() => {});
}

function phone_of(owner: Owner | null): boolean {
  return (owner?.width ?? Infinity) <= PHONE_MOST;
}

export function dots(owner: Owner | null): number {
  return phone_of(owner) ? 2 : 1;
}

export async function fit(tab: Tab): Promise<void> {
  const width = tab.owner?.width ?? null;
  const phone = phone_of(tab.owner);
  await Promise.all([
    width === null ? send(tab.session, "Emulation.clearDeviceMetricsOverride") : send(tab.session, "Emulation.setDeviceMetricsOverride", { width, height: phone ? 844 : 900, deviceScaleFactor: dots(tab.owner), mobile: phone }),
    send(tab.session, "Emulation.setTouchEmulationEnabled", { enabled: phone, ...(phone ? { maxTouchPoints: 5 } : {}) }),
  ]);
}

function asked(session: string, { type, message, defaultPrompt }: Extract<Event, { method: "Page.javascriptDialogOpening" }>["params"]): void {
  const tab = SESSIONS.get(session)?.tab;
  const owner = tab?.owner;
  const answer = (accept: boolean) => {
    send(session, "Page.handleJavaScriptDialog", { accept, promptText: defaultPrompt }).catch(() => {});
  };
  if (owner?.hand?.shows_dialogs === true && owner.tab === tab && type !== "beforeunload") {
    owner.hand.ask(message, type === "alert", answer);
    return;
  }
  const yes = type === "alert" || type === "beforeunload" || owner?.accept === true;
  owner?.said.splice(0, owner.said.length - SAID_MOST + 1);
  owner?.said.push("The page " + (type === "alert" ? "said" : "asked") + " in a dialog: " + JSON.stringify(brief(message, 500)) + (type === "alert" ? "" : ", and was answered " + (yes ? "yes" : "no")) + ".");
  answer(yes);
}

async function picks(session: string, { mode, backendNodeId }: Extract<Event, { method: "Page.fileChooserOpened" }>["params"]): Promise<void> {
  const owner = SESSIONS.get(session)?.tab.owner;
  const picker = owner?.picker ?? null;
  if (picker === null) {
    return;
  }
  const no = backendNodeId === undefined ? "it takes no files from here" : picker.files.length > 1 && mode === "selectSingle" ? "it takes one file" : null;
  if (no === null && picker.files.length > 0) {
    await send(session, "DOM.setFileInputFiles", { files: picker.files, backendNodeId });
  }
  picker.opened(no);
}

export async function takes_files(tab: Tab, enabled: boolean): Promise<void> {
  await Promise.all([...SESSIONS.values()].filter((s) => s.tab === tab).map((s) => send(s.id, "Page.setInterceptFileChooserDialog", { enabled }).catch(() => {})));
}

async function blank(where: { newWindow: true } | { browserContextId: string }): Promise<Session> {
  const { targetId } = await up().cdp.send("Target.createTarget", { url: "about:blank", ...where });
  const till = Date.now() + STEP_MS;
  let session: Session | undefined;
  while ((session = [...SESSIONS.values()].find((s) => s.root === targetId)) === undefined) {
    if (Date.now() > till) {
      throw new Error("the browser opened no tab");
    }
    await Bun.sleep(5);
  }
  return session;
}

export async function alone<T>(act: (run: (js: string, ms: number, awaitPromise?: boolean) => Promise<unknown>) => Promise<T>): Promise<T> {
  nowhere ??= (async () => {
    const { cdp } = up();
    const { browserContextId } = await cdp.send("Target.createBrowserContext", { proxyServer: "http://127.0.0.1:1", proxyBypassList: "<-loopback>" });
    // without eventsEnabled Chrome tells of no download any more, in any tab
    await cdp.send("Browser.setDownloadBehavior", { behavior: "deny", browserContextId, eventsEnabled: true });
    return browserContextId;
  })();
  const { id, tab } = await blank({ browserContextId: await nowhere });
  tab.alone = true;
  // WebRTC goes around a proxy
  await send(id, "Page.addScriptToEvaluateOnNewDocument", { source: "delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection", runImmediately: true });
  try {
    return await act(async (js, ms, awaitPromise = false) => value_of(await send(id, "Runtime.evaluate", { expression: js, returnByValue: true, timeout: ms, awaitPromise })));
  } finally {
    await close(tab).catch(() => {});
  }
}

export async function go(owner: Owner, to: string): Promise<void> {
  const { tab } = owner;
  if (tab === null) {
    return;
  }
  tab.loads = true;
  if (to === "back") {
    const { entries, currentIndex } = await send(tab.session, "Page.getNavigationHistory");
    if (currentIndex === 0) {
      tab.loads = false;
      throw new Error("There is no page to go back to.");
    }
    await send(tab.session, "Page.navigateToHistoryEntry", { entryId: entries[currentIndex - 1].id });
    return;
  }
  const { errorText, loaderId } = await send(tab.session, "Page.navigate", { url: to, transitionType: "typed" });
  if (loaderId === undefined || errorText !== undefined) {
    tab.loads = false;
  }
  if (errorText !== undefined && errorText !== REFUSED) {
    throw new Error(errorText);
  }
}

export async function new_tab(owner: Owner, url: string): Promise<void> {
  const session = await blank({ newWindow: true });
  await take(owner, session.tab);
  if (url !== "about:blank") {
    await go(owner, url).catch(async (err: unknown) => {
      await close(session.tab);
      throw err;
    });
  }
}

export async function close(tab: Tab): Promise<void> {
  await send(tab.session, "Target.closeTarget", { targetId: tab.target });
  drop_session(tab.session);
}

function alive(pid_file: string): boolean {
  try {
    return process.kill(Number(fs.readFileSync(pid_file, "utf8")), 0);
  } catch {
    return false;
  }
}

export async function agent(owner: Owner, ...args: string[]): Promise<string> {
  if (owner.by_hand) {
    throw new Error("This tab is used by hand: words, refs and errors aren't there until by_hand: false.");
  }
  const target = owner.tab?.target ?? "";
  const [pid, stream] = [".pid", ".stream"].map((end) => path.join(RUN, owner.name + end));
  // it opens a port anyone on this computer can watch and drive its page by
  const close_port = async () => {
    if (fs.existsSync(stream) || !alive(pid)) {
      await ran(owner, ["stream", "disable"]);
    }
  };
  const process_now = () => (alive(pid) ? fs.readFileSync(pid, "utf8").trim() : "none");
  if (owner.bound !== target + " " + process_now()) {
    const [, process_then] = owner.bound.split(" ");
    await close_port();
    await ran(owner, ["tab", target]);
    gate?.frames_again(owner.name);
    owner.bound = target + " " + process_now();
    if (process_then !== process_now()) {
      owner.agents++;
      remember();
    }
  }
  try {
    return await ran(owner, args);
  } finally {
    await close_port();
  }
}

async function ran(owner: Owner, args: string[]): Promise<string> {
  fs.mkdirSync(RUN, { recursive: true, mode: 0o700 });
  const home = path.resolve(NOBACKUP, "agent");
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const env = { ...process.env, HOME: home, USERPROFILE: home, AGENT_BROWSER_SOCKET_DIR: RUN, AGENT_BROWSER_CDP: gate?.url(owner.name) ?? "", AGENT_BROWSER_NO_VERSION_CHECK: "1", AGENT_BROWSER_NO_WEBMCP: "1", AGENT_BROWSER_NO_AUTO_DIALOG: "1" };
  const p = Bun.spawn([AGENT, "--pin-tab", "--session", owner.name, ...args], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: STEP_MS, windowsHide: true });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  if (await p.exited !== 0) {
    throw new Error(err.replace(/^\s*✗ ?/, "").trim() || "it took over " + STEP_MS / 1e3 + " s");
  }
  return out;
}

export function unbind(owner: Owner): void {
  const file = path.join(RUN, owner.name + ".pid");
  try {
    process.kill(Number(fs.readFileSync(file, "utf8")), "SIGKILL");
    fs.rmSync(file);
  } catch {}
  owner.bound = "";
}

function value_of({ result, exceptionDetails: wrong }: Evaluated): unknown {
  if (wrong !== undefined) {
    throw new Error((wrong.exception?.description ?? wrong.text).split("\n")[0]);
  }
  return result.value;
}

export async function evaluated(frame: Frame, expression: string): Promise<unknown> {
  frame.world ??= world_of(frame);
  try {
    return value_of(await send(frame.session, "Runtime.callFunctionOn", { objectId: await frame.world, functionDeclaration: "function () { const " + WORLD + " = this; return (" + expression + "); }", returnByValue: true, awaitPromise: true }));
  } catch (err) {
    frame.world = null;
    throw err;
  }
}

export async function inside<K extends Exclude<keyof World, "secret" | "is_users" | "lets_by" | "field_of" | "things_at">>(frame: Frame, name: K, ...args: Parameters<World[K]>): Promise<Awaited<ReturnType<World[K]>>> {
  return await evaluated(frame, WORLD + "." + name + "(" + args.map((a) => JSON.stringify(a)).join(",") + ")") as Awaited<ReturnType<World[K]>>;
}

async function in_page(frame: Frame, node: string, functionDeclaration: string): Promise<unknown> {
  frame.world ??= world_of(frame);
  const { result: { objectId } } = await send(frame.session, "Runtime.callFunctionOn", { objectId: await frame.world, functionDeclaration: "function () { return " + node + "; }" });
  const { node: { backendNodeId } } = await send(frame.session, "DOM.describeNode", { objectId });
  const { object } = await send(frame.session, "DOM.resolveNode", { backendNodeId });
  return value_of(await send(frame.session, "Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration, returnByValue: true }));
}

export async function has_react_text(frame: Frame): Promise<boolean> {
  return await in_page(frame, "document", "function () { return [...this.querySelectorAll('input, textarea')].some((el) => el._valueTracker && el.value !== ''); }") === true;
}

// React holds an input event for no change where the value is the last one a script wrote
export async function tell_react_empty(frame: Frame, key: string): Promise<void> {
  await in_page(frame, "this.field_of(" + JSON.stringify(key) + ")", "function () { if (this._valueTracker) { this.value = ''; this._valueTracker.setValue('not empty'); this.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true })); } }");
}

export async function drags_at(frame: Frame, { x, y }: Point, in_captcha: boolean): Promise<boolean> {
  if (await inside(frame, "lets_drag", x, y, in_captcha)) {
    return true;
  }
  const { session } = frame;
  const at = "this.things_at(" + x + ", " + y + ")";
  frame.world ??= world_of(frame);
  const { result: { objectId } } = await send(session, "Runtime.callFunctionOn", { objectId: await frame.world, functionDeclaration: "function () { return " + at + "; }" });
  const things = (await send(session, "Runtime.getProperties", { objectId, ownProperties: true })).result.filter(({ name }) => /^\d+$/.test(name));
  const heard = await Promise.all(things.map(async ({ value }) => (await send(session, "DOMDebugger.getEventListeners", { objectId: value?.objectId, pierce: true })).listeners.map((l) => l.type)));
  return heard.some((types) => types.length < LISTENS_TO_ALL && types.some((type) => PRESSES.includes(type))) || (things.length > 0 && await react_hears_press(frame, at + "[0]", things.length));
}

// React listens at its root for all it draws
async function react_hears_press(frame: Frame, node: string, up_to: number): Promise<boolean> {
  return await in_page(frame, node, "function () { let el = this; for (let k = 0; k < " + up_to + " && el; k++, el = el.parentElement) { const key = Object.keys(el).find((name) => /^__react(Props|EventHandlers)\\$/.test(name)); if (key && (el[key].onMouseDown || el[key].onPointerDown)) return true; } return false; }") === true;
}

export function frames_of(tab: Tab): Frame[] {
  return [...FRAMES.values()].filter((f) => SESSIONS.get(f.session)?.tab === tab);
}

export function top_of(tab: Tab): Frame | undefined {
  return FRAMES.get(tab.target);
}

function host_of(frame: Frame): string | null {
  const session = SESSIONS.get(frame.session);
  return session?.root === frame.id ? session.parent : frame.session;
}

export async function bring(frame: Frame): Promise<void> {
  const host = host_of(frame);
  if (host !== null) {
    const { backendNodeId } = await send(host, "DOM.getFrameOwner", { frameId: frame.id });
    await send(host, "DOM.scrollIntoViewIfNeeded", { backendNodeId });
  }
}

export async function placed(frame: Frame): Promise<Rect | null> {
  const host = host_of(frame);
  if (host === null) {
    return { x: 0, y: 0, w: Infinity, h: Infinity };
  }
  try {
    const { backendNodeId } = await send(host, "DOM.getFrameOwner", { frameId: frame.id });
    const own = rect_of((await send(host, "DOM.getBoxModel", { backendNodeId })).model.content);
    const above = SESSIONS.get(host);
    const outer = above === undefined || above.parent === null ? { x: 0, y: 0 } : await placed(FRAMES.get(above.root) ?? { ...frame, id: above.root, session: host });
    return outer === null || own.w < 20 || own.h < 20 ? null : { ...own, x: own.x + outer.x, y: own.y + outer.y };
  } catch {
    return null;
  }
}

export function key_in(frame: Frame, key: string): string {
  return "f" + frame.no + "_" + key;
}

function cut(r: Rect, to: Rect): Rect {
  const [x, y] = [Math.max(r.x, to.x), Math.max(r.y, to.y)];
  return { x, y, w: Math.min(r.x + r.w, to.x + to.w) - x, h: Math.min(r.y + r.h, to.y + to.h) - y };
}

function around(rects: Rect[]): Rect {
  const [x, y] = [Math.min(...rects.map((r) => r.x)), Math.min(...rects.map((r) => r.y))];
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

export function has(r: Rect, { x, y }: Point): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

function page_of(url: string): string {
  return url.split(/[?#]/)[0];
}

// a page puts what was typed back in its field when it comes again, or draws the field anew
export async function marked_typed(frame: Frame, { url, fields, typed }: { url: string; fields: Field[]; typed: Typed[] }): Promise<boolean> {
  typed.forEach((t) => keep_typed(page_of(url), t.label, t.value));
  const again = fields.filter((f) => f.by === null && f.value !== "" && was_typed(page_of(url), f.label, f.value)).map((f) => f.key);
  again.length > 0 && await inside(frame, "mark_users", again);
  return again.length > 0;
}

async function scanned(frame: Frame): Promise<Awaited<ReturnType<World["scan"]>>> {
  const scan = await inside(frame, "scan");
  return await marked_typed(frame, scan) ? await scanned(frame) : scan;
}

export async function mon_types(tab: Tab): Promise<{ frame: Frame; key: string } | null> {
  const all = await Promise.all(frames_of(tab).map(async (frame) => ({ frame, into: await inside(frame, "typed_in", "mon").catch(() => null) })));
  return all.flatMap(({ frame, into }) => (into === null ? [] : [{ frame, key: into.key }]))[0] ?? null;
}

export async function look(tab: Tab): Promise<Look | null> {
  const all = (await Promise.all(frames_of(tab).map(async (frame) => {
    const scan = await scanned(frame).catch(() => null);
    return scan === null ? null : { frame, scan, at: frame.id === tab.target ? { x: 0, y: 0, w: Infinity, h: Infinity } : scan.fields.length + scan.needs.length + scan.typed.length > 0 || CAPTCHA.test(scan.url) ? await placed(frame) : null };
  }))).flatMap((x) => (x === null ? [] : [x]));
  const { frame, scan: top } = all.find((x) => x.frame.id === tab.target) ?? {};
  if (frame === undefined || top === undefined) {
    return null;
  }
  const solved = all.some((x) => x.scan.captcha_solved);
  const needs = all.flatMap(({ frame, scan, at }) => {
    if (at === null) {
      return [];
    }
    const own = CAPTCHA.test(scan.url) && frame.id !== tab.target ? (UNSEEN.test(scan.url) ? [] : [{ kind: "captcha" as const, rect: at, whole: [frame] }]) : scan.needs.map(({ kind, rect }) => ({ kind, whole: [], rect: frame.id === tab.target ? rect : cut({ ...rect, x: rect.x + at.x, y: rect.y + at.y }, at) }));
    return own.filter((n) => n.rect.w > 0 && n.rect.h > 0 && n.rect.x + n.rect.w + top.scroll.x > 0 && n.rect.y + n.rect.h + top.scroll.y > 0 && !(solved && n.kind === "captcha"));
  });
  const shown = all.filter((x) => x.at !== null);
  const loaded = !tab.loads && shown.every((x) => x.scan.loaded);
  const kind = KINDS.find((k) => needs.some((n) => n.kind === k));
  return {
    came_at: frame.came_at, url: top.url, title: top.title, status: top.status, view: top.view, scroll: top.scroll, marked: top.marked, moved_at: Math.max(...all.map((x) => x.scan.moved_at)), loaded, ready: loaded && !shown.some((x) => x.scan.busy), hints: all.some((x) => x.scan.hints),
    need: kind === undefined ? null : { kind, rect: around(needs.map((n) => n.rect)) },
    captchas: needs.filter((n) => n.kind === "captcha").map((n) => n.rect), captcha_frames: needs.flatMap((n) => n.whole),
    typed: all.flatMap(({ scan, at }) => scan.typed.map((t) => ({ ...t, rect: { ...t.rect, x: t.rect.x + (at?.x ?? -Infinity), y: t.rect.y + (at?.y ?? -Infinity) } }))),
    fields: all.flatMap(({ frame, scan, at }) => (at === null ? [] : scan.fields.map((f): Placed => ({ ...f, key: key_in(frame, f.key), rect: { ...f.rect, x: f.rect.x + at.x, y: f.rect.y + at.y }, frame, origin: scan.origin, page: page_of(scan.url) })))),
  };
}

export function waited_for(seen: Look | null, began: number): boolean {
  return seen?.ready === true || (seen?.loaded === true && Date.now() - began > BUSY_MS) || Date.now() - (seen?.came_at ?? began) > LOADED_MS;
}

export async function settled(owner: Owner): Promise<Look | null> {
  const began = Date.now();
  for (;;) {
    const seen = owner.tab === null ? null : await look(owner.tab);
    if (waited_for(seen, began) || (owner.passes && owner.tab === null)) {
      return seen;
    }
    await Bun.sleep(LOOKS_MS);
  }
}

export function secrets_in({ fields }: { fields: Field[] }): string[] {
  const secrets = fields.filter((f) => f.secret);
  return [...secrets.filter((f) => !f.one_letter).map((f) => f.value), secrets.filter((f) => f.one_letter).map((f) => f.value).join("")];
}

export async function drawn(tab: Tab, covers: Rect[]): Promise<string[]> {
  const sessions = [...SESSIONS.values()].filter((s) => s.tab === tab);
  const all = await Promise.all(sessions.map(async (s) => {
    const { documents, strings } = await send(s.id, "DOMSnapshot.captureSnapshot", { computedStyles: [] });
    return documents.flatMap(({ nodes, layout }, n) => {
      const of = (node: number) => Object.fromEntries(Array.from({ length: nodes.attributes[node].length / 2 }, (_, k) => [strings[nodes.attributes[node][2 * k]], strings[nodes.attributes[node][2 * k + 1]]])) as Partial<Record<string, string>>;
      const under = new Set(s.parent !== null || n > 0 ? [] : layout.nodeIndex.filter((_, k) => {
        const [x, y, w, h] = layout.bounds[k];
        return covers.some((c) => has(c, { x, y }) && has(c, { x: x + w, y: y + h }));
      }));
      const typed = [nodes.inputValue, nodes.textValue].flatMap(({ index, value }) => value.filter((_, k) => !under.has(index[k]) && of(index[k]).type?.toLowerCase() !== "password" && value[k] >= 0).map((k) => strings[k]));
      const said = nodes.attributes.flatMap((_, node) => [of(node).placeholder, of(node).alt, of(node).label].filter((x) => x !== undefined));
      return [layout.text.filter((k) => k >= 0).map((k) => strings[k]).join(""), ...nodes.nodeValue.filter((k) => k >= 0).map((k) => strings[k]), ...typed, ...said];
    });
  }));
  return all.flat();
}

export function cast(session: string, on: ((frame: Extract<Event, { method: "Page.screencastFrame" }>["params"]) => void) | null): void {
  on === null ? CAST.delete(session) : CAST.set(session, on);
}
