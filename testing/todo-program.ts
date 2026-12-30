import { afterAll } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Subprocess } from "bun";
import { z } from "zod";
import { ROOT } from "./rig.ts";

export const THINGS = z.array(z.record(z.string(), z.unknown()));
const SAID = z.discriminatedUnion("$", [
  z.object({ $: z.literal("ready") }),
  z.object({ $: z.literal("put"), mon: z.string(), submon: z.string().optional(), state: z.object({ items: THINGS, done: z.number().optional(), task: z.unknown().optional() }).nullable(), text: z.string(), waits: THINGS.optional() }),
  z.object({ $: z.literal("linked"), id: z.string(), out: z.unknown().optional() }),
  z.object({ $: z.literal("runs"), id: z.string(), since: z.number() }),
  z.object({ $: z.literal("result"), id: z.string(), out: z.object({ text: z.string(), fail: z.boolean(), say: z.string().optional() }) }),
]);
type Said = z.infer<typeof SAID>;
type Put = Extract<Said, { $: "put" }>;
type Out = Extract<Said, { $: "result" }>["out"];
export type Row = { mon: string; submon?: string; row: { whose: string; items: string; next: number } };

const UP = new Set<Subprocess>();
afterAll(() => UP.forEach((p) => p.kill(9)));

export const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "todo-"));

export class Program {
  private said: Said[] = [];
  private heard = 0;
  private wake = Promise.withResolvers<undefined>();
  private calls = 0;
  private p;

  constructor(dir: string) {
    this.p = Bun.spawn(["bun", path.join(ROOT, "addons/todo/main.ts")], { cwd: dir, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
    UP.add(this.p);
    void this.listen();
  }

  private async listen(): Promise<void> {
    let rest = "";
    for await (const some of this.p.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + some).split("\n");
      rest = lines.pop() ?? "";
      this.said.push(...lines.filter(Boolean).map((line) => SAID.parse(JSON.parse(line))));
      this.wake.resolve(undefined);
      this.wake = Promise.withResolvers();
    }
  }

  tell(msg: object): void {
    void this.p.stdin.write(JSON.stringify(msg) + "\n");
    void this.p.stdin.flush();
  }

  private async hears(fits: (x: Said) => boolean): Promise<Said> {
    for (;;) {
      const at = this.said.findIndex((x, k) => k >= this.heard && fits(x));
      if (at >= 0) {
        this.heard = at + 1;
        return this.said[at];
      }
      await this.wake.promise;
    }
  }

  async start(mons: object[], old?: Row[]): Promise<this> {
    this.tell({ $: "hello", protocol: 1, data: ".", settings: {}, saved: [], user: { languages: [], zone: "UTC" }, old });
    await this.hears((x) => x.$ === "ready");
    this.tell({ $: "mons", mons });
    return this;
  }

  async call(tool: string, input: object, whose: { mon: string; submon?: string } = { mon: "ann" }, folders: string[] = []): Promise<Out> {
    const id = "c" + ++this.calls;
    this.tell({ $: "call", id, tool, input, ...whose, folders });
    const got = await this.hears((x) => x.$ === "result" && x.id === id);
    return got.$ === "result" ? got.out : { text: "", fail: true };
  }

  async link(starts: object[], by: string | null = null, mon = "ann"): Promise<unknown> {
    const id = "l" + ++this.calls;
    this.tell({ $: "link", id, mon, by, starts });
    const got = await this.hears((x) => x.$ === "linked" && x.id === id);
    return got.$ === "linked" ? got.out : null;
  }

  // the starts and ends it asks for as it comes up
  async missed(runs: object[]): Promise<number> {
    const got = this.said.find((x) => x.$ === "runs") ?? await this.hears((x) => x.$ === "runs");
    this.tell({ $: "answer", id: "runs", ok: true, runs });
    return got.$ === "runs" ? got.since : -1;
  }

  async put(id: string): Promise<Put | undefined> {
    this.tell({ $: "call", id: "settled", tool: "whole", input: { id: 0 }, mon: "nobody", folders: [] });
    await this.hears((x) => x.$ === "result" && x.id === "settled");
    return this.said.findLast((x): x is Put => x.$ === "put" && (x.submon ?? x.mon) === id);
  }

  ended(): Promise<number> {
    return this.p.exited;
  }

  kill(): Promise<number> {
    this.p.kill(9);
    return this.p.exited;
  }
}

export const mon = (id: string, submons: string[] = [], archived = false) => ({ id, name: id[0].toUpperCase() + id.slice(1), archived, submons: submons.map((s) => ({ id: s, name: s, runs: true })) });
