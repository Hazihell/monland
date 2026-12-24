type Told = { id?: number; method?: string; sessionId?: string; result?: { targetInfos?: Array<{ targetId: string }> }; params?: { targetInfo?: { targetId: string } } };
type Line = { name: string; chrome: WebSocket; late: Map<string, string> };

const BIGGEST = 2 ** 28;

// agent-browser listens, for as long as it runs, in the first page Chrome
// names, whoever's it is: each one is told of its own mon's tabs only
export class Gate {
  private readonly secret = crypto.randomUUID();
  private readonly lines = new Set<Bun.ServerWebSocket<Line>>();
  private readonly server: Bun.Server<Line>;

  constructor(chrome_url: string, private readonly owns: (name: string, target: string) => boolean) {
    this.server = Bun.serve<Line>({
      hostname: "127.0.0.1", port: 0,
      fetch: async (req, server) => {
        const [, secret, name] = new URL(req.url).pathname.split("/");
        if (secret !== this.secret) {
          return new Response(null, { status: 404 });
        }
        const chrome = new WebSocket(chrome_url);
        await new Promise((done) => (chrome.onopen = chrome.onerror = done));
        return server.upgrade(req, { data: { name, chrome, late: new Map() } }) ? undefined : new Response(null, { status: 400 });
      },
      websocket: {
        maxPayloadLength: BIGGEST, backpressureLimit: BIGGEST, idleTimeout: 0,
        open: (line) => {
          this.lines.add(line);
          line.data.chrome.onmessage = ({ data }) => this.tell(line, String(data));
          line.data.chrome.onclose = () => line.close();
        },
        message: (line, text) => line.data.chrome.send(text),
        close: (line) => {
          this.lines.delete(line);
          line.data.chrome.close();
        },
      },
    });
  }

  url(name: string): string {
    return "ws://127.0.0.1:" + this.server.port + "/" + this.secret + "/" + name;
  }

  private tell(line: Bun.ServerWebSocket<Line>, text: string): void {
    const { name, late } = line.data;
    if (text.includes('"targetInfo')) {
      const parsed: unknown = JSON.parse(text);
      const said = parsed as Told;
      const about = said.params?.targetInfo?.targetId;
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

  // a tab may become a mon's only after Chrome told of it
  owned(name: string, target: string): void {
    for (const line of this.lines) {
      const text = line.data.name === name ? line.data.late.get(target) : undefined;
      if (text !== undefined) {
        line.data.late.delete(target);
        line.send(text);
      }
    }
  }

  end(): void {
    void this.server.stop(true);
  }
}
