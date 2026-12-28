import type { Rect } from "./world.ts";

type Target = { targetId: string; type: string; title: string; url: string; openerId?: string; parentFrameId?: string };

export type Cookie = { name: string; value: string; domain: string; path: string; expires: number; httpOnly: boolean; secure: boolean; session: boolean; sameSite?: string; partitionKey?: unknown };

export type Described = { backendNodeId: number; frameId?: string; localName: string; attributes?: string[]; children?: Described[]; shadowRoots?: Described[]; shadowRootType?: string };

type Results = {
  "DOM.getFrameOwner": { backendNodeId: number };
  "DOM.describeNode": { node: Described };
  "DOM.getBoxModel": { model: { content: number[]; border: number[]; width: number; height: number } };
  "DOM.getNodeForLocation": { backendNodeId: number; frameId: string };
  "DOM.resolveNode": { object: { objectId: string } };
  "DOMDebugger.getEventListeners": { listeners: Array<{ type: string }> };
  "DOMSnapshot.captureSnapshot": { documents: Array<{ nodes: { nodeValue: number[]; attributes: number[][]; inputValue: Drawn; textValue: Drawn }; layout: { nodeIndex: number[]; bounds: number[][]; text: number[] } }>; strings: string[] };
  "Page.captureScreenshot": { data: string };
  "Page.getLayoutMetrics": { cssContentSize: { width: number; height: number }; cssLayoutViewport: { pageX: number; pageY: number } };
  "Page.getNavigationHistory": { currentIndex: number; entries: Array<{ id: number; url: string }> };
  "Page.navigate": { errorText?: string; loaderId?: string };
  "Page.createIsolatedWorld": { executionContextId: number };
  "Page.getFrameTree": { frameTree: Tree };
  "Runtime.callFunctionOn": Evaluated;
  "Runtime.evaluate": Evaluated;
  "Runtime.getProperties": { result: Array<{ name: string; value?: { objectId?: string } }> };
  "Storage.getCookies": { cookies: Cookie[] };
  "Target.createBrowserContext": { browserContextId: string };
  "Target.createTarget": { targetId: string };
};
type Drawn = { index: number[]; value: number[] };
export type Tree = { frame: { id: string; parentId?: string; domainAndRegistry: string }; childFrames?: Tree[] };
export type Evaluated = { result: { value?: unknown; objectId?: string }; exceptionDetails?: { text: string; exception?: { description?: string } } };

type Events = {
  "Browser.downloadProgress": { guid: string; receivedBytes: number; state: "inProgress" | "completed" | "canceled" };
  "Browser.downloadWillBegin": { frameId: string; guid: string; suggestedFilename: string };
  "Fetch.requestPaused": { requestId: string };
  "Inspector.targetCrashed": object;
  "Network.loadingFailed": { requestId: string };
  "Network.loadingFinished": { requestId: string };
  "Network.requestWillBeSent": { requestId: string; type?: string; frameId?: string; request: { method: string; url: string } };
  "Network.responseReceived": { requestId: string };
  "Page.fileChooserOpened": { mode: "selectSingle" | "selectMultiple"; backendNodeId?: number };
  "Page.frameStartedLoading": { frameId: string };
  "Page.frameStoppedLoading": { frameId: string };
  "Page.javascriptDialogOpening": { type: string; message: string; defaultPrompt?: string };
  "Page.loadEventFired": object;
  "Page.screencastFrame": { data: string; sessionId: number; metadata: { timestamp?: number; scrollOffsetX: number; scrollOffsetY: number } };
  "Page.frameAttached": { frameId: string; parentFrameId: string };
  "Page.frameNavigated": { frame: { id: string; parentId?: string } };
  "Page.frameDetached": { frameId: string };
  "Target.attachedToTarget": { sessionId: string; targetInfo: Target };
  "Target.detachedFromTarget": { sessionId: string };
};
export type Event = { [K in keyof Events]: { method: K; params: Events[K]; sessionId?: string } }[keyof Events];

type Reply = { id: number; result?: unknown; error?: { code: number; message: string } };
type Wait = { sessionId: string | undefined; done: (result: unknown) => void; fail: (why: Error) => void };

const LATE = 15e3;
const NO_SUCH_SESSION = -32001;

export class Gone extends Error {
  override message = "the page or frame is gone";
}

export class Late extends Error {
  override message = "the page doesn't answer";
}

export class Cdp {
  private last = 0;
  private readonly waits = new Map<number, Wait>();
  readonly over: Promise<void>;

  private constructor(private readonly ws: WebSocket, on: (event: Event) => void) {
    this.over = new Promise((done) => (ws.onclose = () => {
      this.waits.forEach((w) => w.fail(new Error("the browser closed")));
      this.waits.clear();
      done();
    }));
    ws.onmessage = ({ data }) => {
      const msg: unknown = JSON.parse(String(data));
      const reply = msg as Reply | Event;
      if (!("id" in reply)) {
        on(reply);
        return;
      }
      const wait = this.waits.get(reply.id);
      this.waits.delete(reply.id);
      reply.error === undefined ? wait?.done(reply.result) : wait?.fail(reply.error.code === NO_SUCH_SESSION ? new Gone() : new Error(reply.error.message));
    };
  }

  drop(session: string): void {
    [...this.waits].filter(([, wait]) => wait.sessionId === session).forEach(([id, wait]) => {
      this.waits.delete(id);
      wait.fail(new Gone());
    });
  }

  static async to(url: string, on: (event: Event) => void): Promise<Cdp> {
    const ws = new WebSocket(url);
    await new Promise((done, fail) => {
      ws.onopen = done;
      ws.onerror = () => fail(new Error("the browser doesn't answer"));
    });
    return new Cdp(ws, on);
  }

  async send<K extends string>(method: K, params: object = {}, sessionId?: string): Promise<K extends keyof Results ? Results[K] : unknown> {
    const id = ++this.last;
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    if (this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("the browser closed");
    }
    this.waits.set(id, { sessionId, done: resolve, fail: reject });
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    const timer = setTimeout(() => this.waits.delete(id) && reject(new Late()), LATE);
    try {
      return await promise as K extends keyof Results ? Results[K] : unknown;
    } finally {
      clearTimeout(timer);
    }
  }

  tell(method: string, params: object = {}, sessionId?: string): void {
    this.send(method, params, sessionId).catch(() => {});
  }
}

export function rect_of([x, y, right, , , bottom]: number[]): Rect {
  return { x, y, w: right - x, h: bottom - y };
}
