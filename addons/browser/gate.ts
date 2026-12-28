import type { Evaluated } from "./cdp.ts";
import { put } from "./world.ts";

type Told = { id?: number; method?: string; sessionId?: string; result?: { targetInfos?: Array<{ targetId: string }> }; params?: { sessionId?: string; targetInfo?: { targetId: string } } };
type Asked = { id: number; method: string; params: { objectId?: string; text?: string }; sessionId?: string };
type Line = { name: string; chrome: WebSocket; late: Map<string, string>; frames: Map<string, string>; on: Asked | null; puts: Set<number> };

const BIGGEST = 2 ** 28;
const LOST = "it takes no text or didn't keep the focus, so nothing was typed. What it held may be gone.";

// agent-browser listens, for as long as it runs, in the first page Chrome
// names, whoever's it is: each one is told of its own mon's tabs only
export class Gate {
  private readonly secret = crypto.randomUUID();
  private readonly lines = new Set<Bun.ServerWebSocket<Line>>();
  private readonly server: Bun.Server<Line>;

  constructor(chrome_url: string, private readonly owns: (name: string, target: string) => boolean, left: (name: string) => void) {
    this.server = Bun.serve<Line>({
      hostname: "127.0.0.1", port: 0,
      fetch: async (req, server) => {
        const [, secret, name] = new URL(req.url).pathname.split("/");
        if (secret !== this.secret) {
          return new Response(null, { status: 404 });
        }
        const chrome = new WebSocket(chrome_url);
        await new Promise((done) => (chrome.onopen = chrome.onerror = done));
        return server.upgrade(req, { data: { name, chrome, late: new Map(), frames: new Map(), on: null, puts: new Set() } }) ? undefined : new Response(null, { status: 400 });
      },
      websocket: {
        maxPayloadLength: BIGGEST, backpressureLimit: BIGGEST, idleTimeout: 0,
        open: (line) => {
          this.lines.add(line);
          line.data.chrome.onmessage = ({ data }) => this.tell(line, String(data));
          line.data.chrome.onclose = () => line.close();
        },
        message: (line, text) => this.ask(line, String(text)),
        close: (line) => {
          this.lines.delete(line);
          // whoever leaves a tab takes what Chrome was told of its passkeys along, others' too
          line.data.chrome.onclose = () => left(line.data.name);
          line.data.chrome.close();
        },
      },
    });
  }

  url(name: string): string {
    return "ws://127.0.0.1:" + this.server.port + "/" + this.secret + "/" + name;
  }

  // agent-browser empties a field, then has Chrome type into whatever has the focus:
  // the text is put in that field instead
  private ask(line: Bun.ServerWebSocket<Line>, text: string): void {
    const { chrome, puts } = line.data;
    if (text.includes('"Runtime.callFunctionOn"') || text.includes('"Input.insertText"')) {
      const parsed: unknown = JSON.parse(text);
      const asked = parsed as Asked;
      if (asked.method === "Runtime.callFunctionOn" && asked.params.objectId !== undefined) {
        line.data.on = asked;
      }
      if (asked.method === "Input.insertText") {
        const { sessionId, params: { objectId } } = line.data.on ?? asked;
        puts.add(asked.id);
        text = JSON.stringify({ id: asked.id, sessionId, method: "Runtime.callFunctionOn", params: { objectId, functionDeclaration: "function (text) { return (" + put.toString() + ")(this, text, true); }", arguments: [{ value: asked.params.text }], returnByValue: true } });
      }
    }
    chrome.send(text);
  }

  private tell(line: Bun.ServerWebSocket<Line>, text: string): void {
    const { name, late, frames, puts } = line.data;
    if (puts.size > 0) {
      const parsed: unknown = JSON.parse(text);
      const { id, sessionId, result } = parsed as { id?: number; sessionId?: string; result?: Evaluated };
      if (id !== undefined && puts.delete(id)) {
        line.send(JSON.stringify({ id, sessionId, ...(["typed", "unsure"].includes(String(result?.result.value)) ? { result: {} } : { error: { code: -32000, message: LOST } }) }));
        return;
      }
    }
    if (text.includes('"targetInfo') || text.includes('"Target.detachedFromTarget"')) {
      const parsed: unknown = JSON.parse(text);
      const said = parsed as Told;
      const about = said.params?.targetInfo?.targetId;
      const session = said.params?.sessionId;
      if (session !== undefined && said.sessionId !== undefined) {
        said.method === "Target.attachedToTarget" ? frames.set(session, text) : frames.delete(session);
      }
      if (said.sessionId === undefined && about !== undefined && !this.owns(name, about)) {
        said.method === "Target.targetCreated" && late.set(about, text);
        return;
      }
      if (said.id !== undefined && said.result?.targetInfos !== undefined) {
        said.result.targetInfos = said.result.targetInfos.filter((t) => this.owns(name, t.targetId));
        line.send(JSON.stringify(said));
        return;
      }
    }
    line.send(text);
  }

  owned(name: string, target: string): void {
    for (const line of this.lines) {
      const text = line.data.name === name ? line.data.late.get(target) : undefined;
      if (text !== undefined) {
        line.data.late.delete(target);
        line.send(text);
      }
    }
  }

  // Chrome names the frames of a page once, and agent-browser misses it as it connects
  frames_again(name: string): void {
    for (const line of this.lines) {
      line.data.name === name && line.data.frames.forEach((text) => line.send(text));
    }
  }

  end(): void {
    void this.server.stop(true);
  }
}
