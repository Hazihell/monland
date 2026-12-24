import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { chrome } from "./browsing.ts";

type Said = { id: number; method: string; params: Record<string, unknown>; sessionId?: string };
type Reply = { id?: number; method?: string; params?: unknown; result?: unknown; sessionId?: string };

// Chrome as program, whose every order from the extension goes by before()
// first; send: orders of the test's own
export function relayed(before: (said: Said) => Promise<void>) {
  let at = "";
  const waits = new Map<number, (result: unknown) => void>();
  const heard: Reply[] = [];
  let own: Promise<WebSocket> | null = null;
  const server = Bun.serve<{ to: string; extension: boolean; up: WebSocket | null; turn: Promise<void> }>({
    port: 0, hostname: "127.0.0.1",
    fetch: async (req, self) => {
      const { pathname } = new URL(req.url);
      const [, port, rest] = /^\/(\d+)(\/.*)$/.exec(pathname) ?? [];
      at = port === undefined ? at : "ws://127.0.0.1:" + port + rest;
      const chrome_at = "127.0.0.1:" + new URL(at).port;
      if (self.upgrade(req, { data: { to: port === undefined ? "ws://" + chrome_at + pathname : at, extension: port !== undefined, up: null, turn: Promise.resolve() } })) {
        return undefined;
      }
      return new Response(await (await fetch("http://" + chrome_at + pathname)).text());
    },
    websocket: {
      open: (ws) => {
        ws.data.turn = opened(ws.data.to).then((up) => {
          up.onmessage = ({ data }) => void ws.send(String(data));
          up.onclose = () => ws.close();
          ws.data.up = up;
        });
      },
      message: (ws, text) => {
        const said: unknown = JSON.parse(String(text));
        ws.data.turn = ws.data.turn.then(() => (ws.data.extension ? before(said as Said) : undefined)).then(() => ws.data.up?.send(String(text)));
      },
      close: (ws) => ws.data.up?.close(),
    },
  });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "relayed-")), "chromium");
  fs.writeFileSync(file, "#!/bin/bash\nexec '" + chrome() + "' \"$@\" 2> >(sed -u -E 's#ws://127.0.0.1:([0-9]+)/#ws://127.0.0.1:" + server.port + "/\\1/#' >&2)\n", { mode: 0o755 });
  let last = 0;
  const send = async <T>(method: string, params: object = {}, sessionId?: string): Promise<T> => {
    const ws = await (own ??= opened(at).then((up) => {
      up.onmessage = ({ data }) => {
        const msg: unknown = JSON.parse(String(data));
        const { id, result } = msg as Reply;
        id === undefined ? heard.push(msg as Reply) : waits.get(id)?.(result);
      };
      return up;
    }));
    const { promise, resolve } = Promise.withResolvers<unknown>();
    waits.set(++last, resolve);
    ws.send(JSON.stringify({ id: last, method, params, sessionId }));
    return await promise as T;
  };
  return { program: file, send, heard };
}

async function opened(url: string): Promise<WebSocket> {
  const ws = new WebSocket(url);
  await new Promise((done) => (ws.onopen = done));
  return ws;
}
