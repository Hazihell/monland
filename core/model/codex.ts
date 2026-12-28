// Codex
// =====
// The Codex driver: one Codex thread (`codex app-server`, JSON-RPC on its
// stdio) in the launch's folder, with Codex's own tools, sandbox, config,
// instructions and compaction, its home the account's (CODEX_HOME), resumed
// by the thread's id, running until it has nothing left to do: no message
// waiting, its turn over. Monland adds to it only its tools, as Codex's
// dynamic tools in a namespace of their own, each call run by the holder
// (io.call); and the launch's prompt and first message. Codex asks before
// every command, file change and MCP call that isn't read-only (the
// approval policy "untrusted"), so a launch that may not write has its file
// changes declined; every other request is accepted at once. Codex asks
// the user questions only in plan mode, which launches don't use; one that
// does come is refused, as no one here answers it. The ChatGPT sign-in stays Monland's own (ChatGPT): Codex is handed its access
// token and asks for a fresh one when the backend refuses it, so it never
// holds or refreshes the refresh token. A usage limit is waited out (Limit),
// then the run goes on with a new turn.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import type { Out, Spec } from "../../protocol/model.ts";
import { refusing } from "../commands/commands.ts";
import { BIN } from "../workspace/workspace.ts";
import { ChatGPT } from "./chatgpt.ts";
import * as config from "../config/config.ts";
import { retold, type Driver, type Io, type Launch } from "./driver.ts";
import { err_why } from "../../lib/err.ts";
import { get, list, parse, str } from "../../lib/json.ts";
import { Limit } from "./limit.ts";
import { Loop } from "./loop.ts";
import { Reach } from "./reach.ts";
import { Prompts } from "../team/team.ts";
import { MCP_PREFIX, MCP, Wire, type Ev } from "../../protocol/hold.ts";
import { ENV, environment } from "../../lib/env.ts";
import { read_json } from "../write/write.ts";
import type { Listed, Model } from "../../lib/pick.ts";
import { Listing } from "./listing.ts";

const ACCOUNT = "chatgpt";

const NO_BIN = "Codex isn't here: install it (npm install -g @openai/codex), or set codex in config.json to its path.";

// asks before anything that isn't read-only; its sandbox keeps a command's
// writes in the workspace and off the network, unless the command asks to
// run outside it, which is accepted too
const POLICY = { approvalPolicy: "untrusted", sandbox: "workspace-write" };

// what the model is told of a file change a launch that may not write makes
const NO_WRITE = "This job may not write: its edits are denied.";

// the server requests no one here answers, refused
const UNANSWERED = "No one here answers this: decide yourself, or say what you need when you finish.";

const TEXT  = z.string().nullish().catch(undefined);
const PIECE = z.string().catch("");
const COUNT = z.number().nullish().catch(undefined);
const NONE  = z.unknown().optional();

// a JSON-RPC message, either way
const MSG = z.object({ id: z.union([z.number(), z.string()]).optional().catch(undefined), method: z.string().optional().catch(undefined), params: NONE, result: NONE, error: z.object({ code: COUNT, message: TEXT }).optional().catch(undefined) }).nullable().catch(null);

type Msg = NonNullable<z.infer<typeof MSG>>;

const ITEM = z.discriminatedUnion("type", [
  z.object({ type: z.literal("agentMessage"), id: PIECE, text: PIECE }),
  z.object({ type: z.literal("commandExecution"), id: PIECE, command: PIECE, cwd: TEXT, status: TEXT, aggregatedOutput: TEXT, exitCode: COUNT }),
  z.object({ type: z.literal("fileChange"), id: PIECE, changes: z.array(z.object({ path: PIECE })).catch([]), status: TEXT }),
  z.object({ type: z.literal("dynamicToolCall"), id: PIECE, tool: PIECE, arguments: NONE, contentItems: z.array(z.object({ text: PIECE })).catch([]), success: z.boolean().nullish().catch(undefined) }),
  z.object({ type: z.literal("mcpToolCall"), id: PIECE, server: PIECE, tool: PIECE, arguments: NONE, result: NONE, error: NONE, status: TEXT }),
  z.object({ type: z.literal("webSearch"), id: PIECE, query: PIECE }),
  z.object({ type: z.literal("contextCompaction"), id: PIECE }),
  z.object({ type: z.literal("other"), id: PIECE }),
]).catch({ type: "other", id: "" });

type Item = z.infer<typeof ITEM>;

const WINDOW = z.object({ usedPercent: z.number(), resetsAt: z.number() }).nullish().catch(null);

const LIMITS = z.object({ primary: WINDOW, secondary: WINDOW }).nullish().catch(null);

type Limits = z.infer<typeof LIMITS>;

// a request's failure is named with the HTTP status it got (null: none)
const WHY = z.union([z.string(), z.record(z.string(), z.object({ httpStatusCode: z.number().nullable() }))]).nullish().catch(undefined);

const ERROR = z.object({ codexErrorInfo: WHY, message: TEXT }).nullish().catch(null);

const TURN = z.object({ status: TEXT, error: ERROR }).catch({});

const OTHER = z.object({ method: z.literal("other") });

const NOTICE = z.discriminatedUnion("method", [
  z.object({ method: z.literal("account/rateLimits/updated"), params: z.object({ rateLimits: LIMITS }) }),
  z.object({ method: z.enum(["item/started", "item/completed"]), params: z.object({ threadId: TEXT, item: ITEM }) }),
  z.object({ method: z.literal("item/commandExecution/outputDelta"), params: z.object({ threadId: TEXT, itemId: PIECE, delta: PIECE }) }),
  z.object({ method: z.literal("thread/tokenUsage/updated"), params: z.object({ threadId: TEXT, tokenUsage: z.object({ last: z.object({ inputTokens: z.number() }), modelContextWindow: COUNT }) }) }),
  z.object({ method: z.literal("error"), params: z.object({ threadId: TEXT, error: ERROR }) }),
  z.object({ method: z.literal("turn/completed"), params: z.object({ threadId: TEXT, turn: TURN }) }),
  OTHER,
]).catch({ method: "other" });

type Notice = z.infer<typeof NOTICE>;

const CALL_MARK = "CODEX_TOOL_CALL_ID";

const RECORD = z.record(z.string(), z.unknown()).catch({});

const ASKED = z.discriminatedUnion("method", [
  z.object({ method: z.literal("item/commandExecution/requestApproval") }),
  z.object({ method: z.literal("item/fileChange/requestApproval"), params: z.object({ itemId: TEXT }).catch({}) }),
  z.object({ method: z.literal("item/permissions/requestApproval"), params: z.object({ permissions: RECORD }).catch({ permissions: {} }) }),
  z.object({ method: z.literal("mcpServer/elicitation/request"), params: z.object({ _meta: z.object({ codex_approval_kind: TEXT }).nullish() }).catch({}) }),
  z.object({ method: z.literal("item/tool/call"), params: z.object({ tool: PIECE, arguments: RECORD, callId: TEXT, itemId: TEXT }) }),
  z.object({ method: z.literal("account/chatgptAuthTokens/refresh") }),
  OTHER,
]).catch({ method: "other" });

type Asked = z.infer<typeof ASKED>;

const TIERS = z.array(z.unknown()).catch([]);

const ROWS = z.object({ data: z.array(z.object({
  model                     : z.string(),
  displayName               : TEXT,
  supportedReasoningEfforts : z.array(z.object({ reasoningEffort: z.string() })),
  defaultReasoningEffort    : TEXT,
  serviceTiers              : TIERS,
  additionalSpeedTiers      : TIERS,
  isDefault                 : z.boolean().catch(false),
})), nextCursor: TEXT });

// where Codex keeps the models list OpenAI gave it, which tells the windows
// its app-server doesn't
const CATALOG = "models_cache.json";

const WINDOWS = z.object({ models: z.array(z.object({ slug: z.string(), context_window: COUNT, effective_context_window_percent: COUNT })) });

// the app-server: a request and its result, a notification, and why it
// ended once it has
type Server = { ask: (method: string, params: object) => Promise<unknown>; tell: (method: string) => void; gone: Promise<string> };

// the app-server's process, as its connection uses it
type Proc = { stdin: Bun.FileSink; stdout: ReadableStream<Uint8Array<ArrayBuffer>>; exited: Promise<number>; signalCode: NodeJS.Signals | number | null };

// the ChatGPT sign-in's access token last handed to Codex
type Signin = { given: string };

// what a request of Codex's is answered with: the launch and the holder's Io,
// its sign-in, and note, what the model is told of an item once it's done
// (null: none)
type Answering = { job: Launch; io: Io; signin: Signin; note: (item: string | null, text: string) => void };

// how a turn ended: done (its last reply), cut by a usage limit (when it
// resets, if told), or failed (why; cut: its request got no answer, or
// lost it midway)
type Turn = { done: string } | { limit: number | null } | { failed: string; cut?: boolean };

export namespace Codex {

  // the rollout file of a thread (id sdk) Codex keeps in its home:
  // sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl
  export function transcripts(home: string, sdk: string): string[] {
    const sessions = path.join(home, "sessions");
    const all = fs.existsSync(sessions) ? fs.readdirSync(sessions, { recursive: true, encoding: "utf8" }) : [];
    return all.filter((f) => path.basename(f).startsWith("rollout-") && f.endsWith("-" + sdk + ".jsonl")).map((f) => path.join(sessions, f));
  }

  export const native: Driver = async (job, io) => {
    const c = job.context;
    if (job.cwd === null) {
      throw new Error("Codex keeps its own thread in a folder, and this job names none.");
    }
    const home = home_of(job);
    instructions(home);
    const proc = Bun.spawn([bin(), "app-server"], {
      cwd    : job.cwd,
      env    : refusing(env(home, path.join(job.dir, BIN))),
      stdin  : "pipe",
      stdout : "pipe",
      stderr : fs.openSync(path.join(job.dir, "codex.log"), "a"),
    });
    const signin: Signin = { given: "" };
    const limit = Limit.make(Loop.asked(job, "openai-sub"), Loop.waits(io), new AbortController().signal);
    let window = 0;
    // the latest word on its usage limits
    let limits: Limits = null;
    let thread = c.resume;
    // the turn at work: its id ("": not told yet), its latest reply, the
    // messages for it that came before its id
    let turn = null as { id: string; last: string; end: (t: Turn) => void; early: string[] } | null;
    // the messages taken in for the next turn, the steers on their way
    const queue: string[] = [];
    const steering = new Set<Promise<void>>();
    // what the model is told of an item once it's done (one of Codex's own
    // submons' told to the main thread)
    const notes = new Map<string, string>();
    const commands = new Map<string, ReturnType<Io["commands"]["began"]>>();
    const server = connect(proc, (told) => {
      if (told.method === "other") {
        return;
      }
      if (told.method === "account/rateLimits/updated") {
        limits = told.params.rateLimits;
        return;
      }
      if (told.method === "item/commandExecution/outputDelta") {
        commands.get(told.params.itemId)?.add(told.params.delta);
        return;
      }
      if (told.method === "item/started" && told.params.item.type === "commandExecution") {
        const { id, command, cwd } = told.params.item;
        commands.set(id, io.commands.began({ id, command: script(command) }, cwd ?? job.cwd ?? "", CALL_MARK));
      }
      if (told.method === "item/completed" && told.params.item.type === "commandExecution") {
        const { id, exitCode, aggregatedOutput } = told.params.item;
        void commands.get(id)?.ended({ $: "exit", code: exitCode ?? 1 }, aggregatedOutput ?? "");
        commands.delete(id);
      }
      if (told.method === "item/completed") {
        const { id } = told.params.item;
        const note = notes.get(id);
        if (note !== undefined) {
          notes.delete(id);
          steer(labeled(note));
        }
      }
      if (told.params.threadId !== thread) {
        return;
      }
      switch (told.method) {
        case "item/started": {
          told_started(told.params.item).forEach(io.emit);
          return;
        }
        case "item/completed": {
          const { item } = told.params;
          if (turn !== null && item.type === "agentMessage") {
            turn.last = item.text;
          }
          told_done(item).forEach(io.emit);
          if (item.type === "contextCompaction") {
            io.emit({ k: "compacted" });
            const again = retold(job, io);
            if (again !== "") {
              steer(again);
            }
          }
          return;
        }
        case "thread/tokenUsage/updated": {
          const { last: { inputTokens: tokens }, modelContextWindow: now } = told.params.tokenUsage;
          if (now && now !== window) {
            window = now;
            io.emit({ k: "window", vendor: "openai-sub", model: job.model, tokens: now });
          }
          if (tokens > 0) {
            io.emit({ k: "used", tokens });
          }
          return;
        }
        case "error": {
          // it asks again by itself, some times
          if (unanswered(told.params.error?.codexErrorInfo)) {
            void Reach.watch(limit);
          }
          return;
        }
        case "turn/completed": {
          const t = turn;
          turn = null;
          t?.end(ended(told.params.turn, t.last, limits));
        }
      }
    }, (asked) => answer(asked, { job, io, signin, note: (item, note) => (item === null ? steer(labeled(note)) : notes.set(item, note)) }));

    // a message into the turn at work, after its current tool call (one
    // that comes before the turn's id, once it's told); one that comes
    // between turns, or as one ends, goes into the next
    function steer(text: string): void {
      const t = turn;
      if (t === null) {
        queue.push(text);
      } else if (t.id === "") {
        t.early.push(text);
      } else {
        const sent: Promise<void> = server.ask("turn/steer", { threadId: thread, expectedTurnId: t.id, input: [input(text)] }).then(() => {}, () => void queue.push(text)).finally(() => steering.delete(sent));
        steering.add(sent);
      }
    }

    try {
      const started = await Promise.race([setup(server, job, thread, signin), server.gone.then((why) => new Error(why))]);
      if (started instanceof Error) {
        return { ok: false, text: started.message };
      }
      if (thread === "") {
        thread = started;
        io.emit({ k: "began", sdk: thread });
      }
      const text = await io.inbox.next();
      if (text === null) {
        return { ok: true, text: "" };
      }
      // the messages for the next turn
      let texts = [...(c.resume === "" ? c.first : []), ...c.run].map((b) => b.text).concat(text).filter((t) => t !== "");
      // the messages that come in go to the turn at work, till the inbox
      // closes, those it holds then taken first
      const reading = (async () => {
        for (let t = await io.inbox.next(); t !== null; t = await io.inbox.next()) {
          steer(t);
        }
      })();
      for (;;) {
        let end: (t: Turn) => void = () => {};
        const done = new Promise<Turn>((ok) => (end = ok));
        const at = { id: "", last: "", end, early: [] as string[] };
        turn = at;
        const opened = await Promise.race([
          inputs(server, job.cwd, texts).then((input) => server.ask("turn/start", { threadId: thread, input, ...(job.effort === "" ? {} : { effort: job.effort }) })).then((r) => str(get(get(r, "turn"), "id")) ?? "", (err: unknown) => new Error(err_why(err))),
          server.gone.then((why) => new Error(why)),
        ]);
        if (opened instanceof Error) {
          turn = null;
          io.emit({ k: "turn", ok: false, text: opened.message });
          return { ok: false, text: opened.message };
        }
        at.id = opened;
        at.early.splice(0).forEach(steer);
        const got = await Promise.race([done, server.gone.then((why): Turn => ({ failed: why }))]);
        await Promise.all([...steering]);
        if ("failed" in got && got.cut === true && await Reach.goes_on(limit, true)) {
          texts = [labeled(Prompts.prompt("reconnected")), ...queue.splice(0)];
          continue;
        }
        if ("failed" in got) {
          io.emit({ k: "turn", ok: false, text: got.failed });
          return { ok: false, text: got.failed };
        }
        if ("limit" in got) {
          limit.n += 1;
          // Codex reads the plan's usage from the backend, its reset with it
          const read = await server.ask("account/rateLimits/read", {}).catch(() => null);
          await Limit.hit(limit, got.limit ?? reset(LIMITS.parse(get(read, "rateLimits"))), true, "usage limit");
          texts = [labeled(Prompts.prompt("go-on")), ...queue.splice(0)];
          continue;
        }
        limit.n = 0;
        limit.cuts = 0;
        io.emit({ k: "turn", ok: true, text: got.done });
        if (queue.length === 0) {
          io.inbox.close();
          await reading;
        }
        if (queue.length === 0) {
          return { ok: true, text: got.done };
        }
        texts = queue.splice(0);
      }
    } finally {
      proc.kill();
      await Promise.all([...commands.values()].map((command) => {
        command.stop("mon");
        return command.ended({ $: "exit", code: 1 });
      }));
    }
  };

  export const listing: Listing = {
    account  : () => ACCOUNT,
    accounts : () => [ACCOUNT],
    stamp    : () => {
      const auth = ChatGPT.load();
      return auth === null ? null : Listing.stamp(Listing.program(bin()), auth.tokens.account_id, ChatGPT.claims(auth.tokens.access_token)["https://api.openai.com/auth"]?.chatgpt_plan_type);
    },
    label    : (id) => id,
    id       : (label) => label,
    alias    : () => null,
    light    : null,
    refused  : (why, id) => why.includes("'" + id + "' model is not supported"),
    list     : async (_, signal): Promise<Listed> => {
      const home = config.CODEX_HOME;
      const catalog = path.join(home, CATALOG);
      fs.mkdirSync(home, { recursive: true, mode: 0o700 });
      // Codex (0.173.0) writes it only once OpenAI answered, and with no answer
      // lists the models it comes with, as if they were the account's
      fs.rmSync(catalog, { force: true });
      const proc = Bun.spawn([bin(), "app-server"], { cwd: home, env: env(home), stdin: "pipe", stdout: "pipe", stderr: "ignore", signal });
      const signin: Signin = { given: "" };
      const server = connect(proc, () => {}, async (asked) => {
        if (asked.method !== "account/chatgptAuthTokens/refresh") {
          throw new Error(UNANSWERED);
        }
        return await tokens(signin, true);
      });
      const rows: z.infer<typeof ROWS>["data"] = [];
      try {
        await sign(server, signin);
        for (let cursor: string | null | undefined = null; cursor !== undefined; ) {
          const page: z.infer<typeof ROWS> = ROWS.parse(await server.ask("model/list", { cursor }));
          rows.push(...page.data);
          cursor = page.nextCursor ?? undefined;
        }
      } finally {
        proc.kill();
      }
      if (!fs.existsSync(catalog)) {
        throw new Error("OpenAI gave Codex no list");
      }
      const window = windows(catalog);
      const first = rows.find((row) => row.isDefault)?.model;
      return {
        models : rows.map((row): Model => ({ label: row.model, name: row.displayName ?? row.model, id: row.model, speeds: fast(row) ? ["slow", "fast"] : ["slow"], efforts: row.supportedReasoningEfforts.map((level) => level.reasoningEffort), effort: row.defaultReasoningEffort ?? null, window: window.get(row.model) ?? null })),
        latest : first === undefined ? {} : { default: first },
      };
    },
  };

  function windows(catalog: string): Map<string, number> {
    try {
      return new Map(read_json(catalog, WINDOWS)?.models.flatMap(({ slug, context_window: whole, effective_context_window_percent: part }) => (whole ? [[slug, Math.floor(whole * (part ?? 100) / 100)]] : [])));
    } catch {
      return new Map();
    }
  }

  function fast({ serviceTiers, additionalSpeedTiers }: z.infer<typeof ROWS>["data"][number]): boolean {
    return [...serviceTiers.map((tier) => get(tier, "id")), ...additionalSpeedTiers].some((tier) => tier === "fast" || tier === "priority");
  }

  // a word of the app's to the model
  function labeled(text: string): string {
    return Prompts.labeled({ text, imgs: [], from: Prompts.sender("app") });
  }

  // the codex it runs: config.json's, else the one installed on this
  // computer's PATH (Monland carries none of its own)
  function bin(): string {
    const found = config.section("programs").codex || Bun.which("codex");
    if (found === null || found === "") {
      throw new Error(NO_BIN);
    }
    return found;
  }

  // the account's Codex home: a plan's own folder (its sign-in stays
  // Monland's), an API key's not served here
  function home_of(launch: Launch): string {
    if (launch.account.kind !== "plan") {
      throw new Error("Codex runs on a ChatGPT plan's sign-in, not an API key.");
    }
    fs.mkdirSync(launch.account.dir, { recursive: true, mode: 0o700 });
    return launch.account.dir;
  }

  // Codex reads its user instructions from its home (CODEX_HOME, the
  // account's): a link there to the owner's ~/.codex/AGENTS.md, unless the
  // home has one of its own
  function instructions(home: string): void {
    const own = path.join(os.homedir(), ".codex", "AGENTS.md");
    const at = path.join(home, "AGENTS.md");
    if (fs.existsSync(own) && !exists(at)) {
      try {
        fs.symlinkSync(own, at);
      } catch {}
    }
  }

  // a file there, even a link to none
  function exists(file: string): boolean {
    try {
      fs.lstatSync(file);
      return true;
    } catch {
      return false;
    }
  }

  // its variables: the holder's, without another OpenAI credential, in its
  // home, trusting the CA the holder's own requests trust, with the launch's
  // browser on PATH
  function env(home: string, browser?: string): Record<string, string | undefined> {
    const own = Object.fromEntries(Object.entries(environment()).filter(([k]) => !/^(OPENAI_|CODEX_)/.test(k)));
    const ca = ENV.CODEX_CA_CERTIFICATE ?? ENV.NODE_EXTRA_CA_CERTS;
    return { ...own, CODEX_HOME: home, ...(ca === undefined ? {} : { CODEX_CA_CERTIFICATE: ca }), PATH: [browser, own.PATH].filter((p) => p !== undefined).join(path.delimiter) };
  }

  // the app-server on proc's stdio: on, a notification; serve, a request
  // of its own, whose result (or error) goes back
  function connect(proc: Proc, on: (told: Notice) => void, serve: (asked: Asked) => Promise<unknown>): Server {
    let n = 0;
    const waits = new Map<number, { ok: (x: unknown) => void; no: (err: Error) => void }>();
    const write = (msg: Msg) => {
      try {
        void proc.stdin.write(JSON.stringify(msg) + "\n");
        void proc.stdin.flush();
      } catch {}
    };
    const gone = (async () => {
      let rest = "";
      for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
        const lines = (rest + chunk).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) {
          const msg = MSG.parse(parse(line));
          if (msg === null) {
            continue;
          }
          if (msg.method === undefined && typeof msg.id === "number") {
            const w = waits.get(msg.id);
            waits.delete(msg.id);
            if (msg.error !== undefined) {
              w?.no(new Error(msg.error.message ?? "Codex refused the request"));
            } else {
              w?.ok(msg.result);
            }
          } else if (msg.method !== undefined && msg.id !== undefined) {
            const id = msg.id;
            void serve(ASKED.parse(msg)).then((result) => write({ id, result }), (err: unknown) => write({ id, error: { code: -32603, message: err_why(err) } }));
          } else if (msg.method !== undefined) {
            on(NOTICE.parse(msg));
          }
        }
      }
      const code = await proc.exited;
      const why = "Codex process " + (proc.signalCode === null ? "exited with code " + code : "terminated by signal " + String(proc.signalCode));
      waits.forEach((w) => w.no(new Error(why)));
      waits.clear();
      return why;
    })();
    return {
      ask  : (method, params) => new Promise((ok, no) => {
        n += 1;
        waits.set(n, { ok, no });
        write({ id: n, method, params });
      }),
      tell : (method) => write({ method }),
      gone,
    };
  }

  async function sign(server: Server, signin: Signin): Promise<void> {
    await server.ask("initialize", { clientInfo: { name: "monland", title: "Monland", version: "1" }, capabilities: { experimentalApi: true } });
    server.tell("initialized");
    await server.ask("account/login/start", { type: "chatgptAuthTokens", ...await tokens(signin, false) });
  }

  // the connection made, signed in, and the thread started or resumed: its id
  async function setup(server: Server, launch: Launch, resume: string, signin: Signin): Promise<string> {
    await sign(server, signin);
    const shared = { cwd: launch.cwd, model: launch.model === "" ? null : launch.model, ...POLICY, ...(launch.speed === "" || launch.speed === "slow" ? {} : { serviceTier: launch.speed }) };
    if (resume !== "") {
      await server.ask("thread/resume", { threadId: resume, ...shared, excludeTurns: true });
      return resume;
    }
    const developer = [launch.system, launch.own].filter((s) => s !== "").join("\n\n");
    const r = await server.ask("thread/start", { ...shared, ...(developer === "" ? {} : { developerInstructions: developer }), dynamicTools: launch.tools.length === 0 ? [] : [{ type: "namespace", name: MCP, description: "Monland's tools.", tools: launch.tools.map(tool) }] });
    const id = str(get(get(r, "thread"), "id"));
    if (id === undefined) {
      throw new Error("Codex started no thread.");
    }
    return id;
  }

  // the ChatGPT sign-in's access token as Codex takes it, and its
  // account; refused: the backend refused the one handed last, so one
  // newer is taken (Monland's own refreshed, unless it was already)
  async function tokens(signin: Signin, refused: boolean): Promise<{ accessToken: string; chatgptAccountId: string; chatgptPlanType: string | null }> {
    const access = await ChatGPT.token(refused ? signin.given : undefined);
    signin.given = access;
    const auth = ChatGPT.claims(access)["https://api.openai.com/auth"];
    return { accessToken: access, chatgptAccountId: auth?.chatgpt_account_id ?? ChatGPT.load()?.tokens.account_id ?? "", chatgptPlanType: auth?.chatgpt_plan_type ?? null };
  }

  function tool(t: Spec): object {
    return { type: "function", name: t.name, description: t.info, inputSchema: t.schema, ...(t.defer === true ? { deferLoading: true } : {}) };
  }

  function input(text: string): object {
    return { type: "text", text, text_elements: [] };
  }

  // a turn's messages as Codex's input: each one that starts with a
  // skill's /name after that skill, as Codex lists it for the folder cwd,
  // so Codex reads it in as its own invocation does (it reads skills in
  // only as a turn starts: a steer stays text)
  async function inputs(server: Server, cwd: string, texts: string[]): Promise<object[]> {
    const named = (text: string) => /^\/(\S+)/.exec(text)?.[1];
    const listed = texts.some((t) => named(t) !== undefined) ? list(get(list(get(await server.ask("skills/list", { cwds: [cwd] }).catch(() => null), "data"))[0], "skills")) : [];
    return texts.flatMap((text) => {
      const skill = listed.find((x) => get(x, "name") === named(text) && get(x, "enabled") !== false);
      const at = str(get(skill, "path"));
      return [...(at === undefined ? [] : [{ type: "skill", name: get(skill, "name"), path: at }]), input(text)];
    });
  }

  // a request of Codex's: an approval, accepted but for a file change of
  // a launch that may not write; one of Monland's tools run by the holder; a
  // fresh access token; what no one here can answer, refused
  async function answer(asked: Asked, { job, io, signin, note }: Answering): Promise<unknown> {
    switch (asked.method) {
      case "item/commandExecution/requestApproval": {
        return { decision: "accept" };
      }
      case "item/fileChange/requestApproval": {
        if (!job.write) {
          note(asked.params.itemId ?? null, NO_WRITE);
          return { decision: "decline" };
        }
        return { decision: "accept" };
      }
      case "item/permissions/requestApproval": {
        return { permissions: Object.fromEntries(Object.entries(asked.params.permissions).filter(([, v]) => v !== null)), scope: "turn" };
      }
      case "mcpServer/elicitation/request": {
        return asked.params._meta?.codex_approval_kind === "mcp_tool_call" ? { action: "accept", content: {}, _meta: null } : { action: "decline", content: null, _meta: null };
      }
      case "item/tool/call": {
        const { tool: name, arguments: input, callId, itemId } = asked.params;
        const out: Out = !job.tools.some((t) => t.name === name) ? { text: "No tool " + name + ".", fail: true } : await io.call({ id: callId ?? itemId ?? crypto.randomUUID(), tool: name, input }).catch((err: unknown) => ({ text: err_why(err), fail: true }));
        const imgs = (out.imgs ?? []).map((img) => ({ type: "inputImage", imageUrl: "data:" + img.type + ";base64," + img.data }));
        return { contentItems: [{ type: "inputText", text: out.text || "(no output)" }, ...imgs], success: !out.fail };
      }
      case "account/chatgptAuthTokens/refresh":
        return await tokens(signin, true);
      case "other":
        throw new Error(UNANSWERED);
    }
  }

  // how a turn ended, as turn/completed tells it (last: its last reply;
  // limits: the latest word on the usage limits, which a usage limit's
  // reset is read from)
  function ended(turn: z.infer<typeof TURN>, last: string, limits: Limits): Turn {
    if (turn.status === "completed") {
      return { done: last.trim() };
    }
    if (turn.error?.codexErrorInfo === "usageLimitExceeded") {
      return { limit: reset(limits) };
    }
    return { failed: turn.status === "interrupted" ? "Codex's turn was interrupted." : turn.error?.message ?? "Codex's turn failed.", cut: unanswered(turn.error?.codexErrorInfo) };
  }

  function unanswered(why: z.infer<typeof WHY>): boolean {
    return typeof why === "object" && why !== null && Object.values(why).some((x) => x.httpStatusCode === null);
  }

  // when the usage limit that was reached resets (ms since 1970), as its
  // window tells it; null: not told
  function reset(limits: Limits): number | null {
    const full = [limits?.primary, limits?.secondary].flatMap((w) => (w && w.usedPercent >= 100 && w.resetsAt > 0 ? [w.resetsAt * 1e3] : []));
    return full.length > 0 ? Math.max(...full) : null;
  }

  // what an item that started tells the server: a tool call
  function told_started(item: Item): Ev[] {
    const { id } = item;
    switch (item.type) {
      case "commandExecution":
        return [{ k: "tool", id, name: "exec_command", input: Wire.clip(JSON.stringify({ command: script(item.command) })) }];
      case "fileChange":
        return [{ k: "tool", id, name: "apply_patch", input: Wire.clip(item.changes.map((ch) => ch.path).join("\n")) }];
      case "dynamicToolCall":
        return [{ k: "tool", id, name: MCP_PREFIX + item.tool, input: Wire.clip(JSON.stringify(item.arguments ?? {})) }];
      case "mcpToolCall":
        return [{ k: "tool", id, name: "mcp__" + item.server + "__" + item.tool, input: Wire.clip(JSON.stringify(item.arguments ?? {})) }];
      case "webSearch":
        return [{ k: "tool", id, name: "web_search", input: Wire.clip(item.query) }];
      default:
        return [];
    }
  }

  // what an item that's done tells the server: a reply, or a tool call's
  // result
  function told_done(item: Item): Ev[] {
    const { id } = item;
    switch (item.type) {
      case "agentMessage":
        return item.text.trim() === "" ? [] : [{ k: "text", text: item.text }];
      case "commandExecution":
        return [{ k: "result", id, text: Wire.clip(item.aggregatedOutput ?? (item.status === "declined" ? "Declined." : "")), error: failed(item.status) || (item.exitCode ?? 0) !== 0 }];
      case "fileChange":
        return [{ k: "result", id, text: item.status === "declined" ? "Declined." : item.status === "failed" ? "Failed." : "Done.", error: failed(item.status) }];
      case "dynamicToolCall":
        return [{ k: "result", id, text: Wire.clip(item.contentItems.map((x) => x.text).join("\n")), error: item.success === false }];
      case "mcpToolCall":
        return [{ k: "result", id, text: Wire.clip(JSON.stringify(item.result ?? item.error ?? "")), error: failed(item.status) }];
      case "webSearch":
        return [{ k: "result", id, text: "", error: false }];
      default:
        return [];
    }
  }

  function failed(status: string | null | undefined): boolean {
    return status === "failed" || status === "declined";
  }

  // a command as Codex shows it (its argv, each word quoted as a POSIX
  // shell reads it) as the model wrote it: a shell's -c script, or the
  // command itself
  function script(shown: string): string {
    const words = split(shown);
    return words.length === 3 && /(^|\/)(ba|z|da)?sh$/.test(words[0]) && /^-l?c$/.test(words[1]) ? words[2] : shown;
  }

  // the words a POSIX shell reads in a line: quotes and backslashes taken
  function split(line: string): string[] {
    const words: string[] = [];
    let word: string | null = null;
    let quote: "'" | "\"" | null = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote === "'") {
        if (ch === "'") {
          quote = null;
        } else {
          word += ch;
        }
      } else if (quote === "\"") {
        if (ch === "\"") {
          quote = null;
        } else if (ch === "\\" && "$`\"\\\n".includes(line[i + 1] ?? "")) {
          word += line[++i];
        } else {
          word += ch;
        }
      } else if (ch === "'" || ch === "\"") {
        quote = ch;
        word ??= "";
      } else if (ch === "\\") {
        word = (word ?? "") + (line[++i] ?? "");
      } else if (/\s/.test(ch)) {
        if (word !== null) {
          words.push(word);
        }
        word = null;
      } else {
        word = (word ?? "") + ch;
      }
    }
    if (word !== null) {
      words.push(word);
    }
    return words;
  }

}

