// Code
// ====
// The Claude Code driver: one Claude Code session in the launch's folder,
// with its own tools, settings and compaction, resumed by its session id,
// running until it has nothing left to do: no message waiting, no task in
// the background. Monland's tools (Launch.tools) are an MCP server in it,
// each call run by the holder (io.call); every other call runs as its own
// settings say, never waiting on a permission prompt. A usage limit
// is waited out (Limit), and a lost connection (Reach), then the turn it
// cut goes on. It runs on the account's folder, with the owner's own
// settings and instructions for Claude Code (ClaudeSub.home).

import * as fs from "node:fs";
import * as path from "node:path";
import type { HookInput, McpSdkServerConfigWithInstance, Options, SDKMessage, SDKRateLimitInfo, SDKResultMessage, SDKUserMessage, SyncHookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import { Anthropic } from "./anthropic.ts";
import { refusing } from "../commands/commands.ts";
import { BIN, Setup, Worktree } from "../workspace/workspace.ts";
import { CODE_ENV, ClaudeSub } from "./claude-sub.ts";
import { MCP_VERSION } from "../devices/devices.ts";
import { retold, type Driver, type End, type Io, type Launch } from "./driver.ts";
import { err_why } from "../../lib/err.ts";
import { get, list, rec, str } from "../../lib/json.ts";
import { quoted } from "../../lib/shell.ts";
import { Limit } from "./limit.ts";
import { Loop } from "./loop.ts";
import { Reach } from "./reach.ts";
import type { Spec } from "../../protocol/model.ts";
import { Prompts } from "../team/team.ts";
import { MCP, TOOL_USE, Wire, type Ev } from "../../protocol/hold.ts";

// it doesn't act past the holder's control or its own run: no workflows,
// teammates or messages to other sessions, no schedules, wakeups, remote
// triggers or monitors that fire after its turn, no switching worktrees;
// it asks no one: what it can't settle goes in its result; and it keeps
// Monland's todo list, which the user sees, not a list of its own
const DISALLOWED = ["Workflow", "ListAgents", "SendMessage", "ScheduleWakeup", "CronCreate", "CronDelete", "CronList", "RemoteTrigger", "Monitor", "PushNotification", "EnterWorktree", "ExitWorktree", "AskUserQuestion", "TodoWrite", "TaskCreate", "TaskGet", "TaskList", "TaskUpdate"];

// what a launch that may not write is denied
const EDITS = ["Edit", "Write", "NotebookEdit"];

// claude.ai's connectors left out; a project's AGENTS.md loaded beside any
// CLAUDE.md (by default it's skipped when one is found further up, as the
// account's own often is)
const SETTINGS = {
  disableClaudeAiConnectors : true,
  pluginConfigs             : { "cc-plugin-agents-md@builtin": { options: { instructionFiles: "claude-md-and-agents-md" } } },
};

const HOUR = { type: "ephemeral", ttl: "1h" };

// what a turn's messages told of a usage limit: Claude Code's latest word
// on it, whether a request was refused for one, whether it runs on extra
// usage; cut: why the turn stopped after its tool calls (cut)
type Limits = { info: SDKRateLimitInfo | null; hit: boolean; over: boolean; cut: "over" | "steer" | null };

// the messages Claude Code reads (feed)
type Feed = { put: (content: object[]) => void; pause: (on: boolean) => void; done: (id: string) => void; busy: () => boolean; read: () => AsyncGenerator<SDKUserMessage> };

export namespace Code {

  // the files of a native session (id sdk) Claude Code keeps in its config
  // folder dir: its transcript in projects/<its folder>/, and the folder
  // of its submons' and tools' files beside it; that projects folder too
  // when it holds nothing else but empty folders
  export function transcripts(dir: string, sdk: string): string[] {
    const projects = path.join(dir, "projects");
    const folders = fs.existsSync(projects) ? fs.readdirSync(projects).map((f) => path.join(projects, f)).filter((f) => fs.statSync(f).isDirectory()) : [];
    return folders.flatMap((f) => {
      const own = [sdk + ".jsonl", sdk].filter((name) => fs.existsSync(path.join(f, name)));
      const empty = (p: string): boolean => fs.statSync(p).isDirectory() && fs.readdirSync(p).every((x) => empty(path.join(p, x)));
      const rest = fs.readdirSync(f).filter((name) => !own.includes(name));
      return own.length === 0 ? [] : rest.every((name) => empty(path.join(f, name))) ? [f] : own.map((name) => path.join(f, name));
    });
  }

  export const native: Driver = async (job, io) => {
    const folder = job.cwd;
    if (folder === null) {
      throw new Error("Claude Code works in a folder, and this job names none.");
    }
    // only a worktree of a repo's (its .git a file) has a nest archive
    // removes; and Claude Code tells the model no reason a hook gives for
    // failing, so outside one its own answer says why it makes no worktree
    const repo = fs.statSync(path.join(folder, ".git"), { throwIfNoEntry: false })?.isFile() === true;
    const sdk = await ClaudeSub.sdk();
    const dir = signed_in(job);
    const c = job.context;
    const first = [...(c.resume === "" ? c.first : []), ...c.run].filter((b) => b.text !== "");
    const marked = first.findLastIndex((b) => b.mark);
    const env = Object.fromEntries(Object.entries(ClaudeSub.bare_env()).filter(([k]) => k !== "DISABLE_AUTO_COMPACT"));
    // the API refuses an hour's mark after Claude Code's own 5 minutes'
    // one, and a resumed session sends its first message again
    const ttl = c.first.some((b) => b.mark) ? { CLAUDE_CODE_PROMPT_CACHE_TTL: "1h" } : {};
    const watch: Limits = { info: null, hit: false, over: false, cut: null };
    const limit = Limit.make(Loop.asked(job, "claude-sub"), Loop.waits(io), new AbortController().signal);
    let id = c.resume;
    let tasks = 0;
    let idle = true;
    let closed = false;
    const asked: { id: string; window?: number } = { id: "" };
    // what it says of a request that failed, told once its result tells the
    // turn doesn't go on
    const failed: Ev[] = [];
    let end: End = { ok: false, text: "Claude Code ended before its turn did." };
    let opening = first;
    const box = feed(io.inbox, (text) => {
      const blocks = opening;
      opening = [];
      return marked_content([...blocks.map((b) => b.text), text], blocks.length === 0 ? -1 : marked);
    });

    const shell = io.commands.through === null ? {} : { CLAUDE_CODE_SHELL_PREFIX: commands_through(job.dir, io.commands.through) };

    const q = sdk.query({ prompt: box.read(), options: {
      cwd                        : folder,
      model                      : job.model === "" ? undefined : job.model,
      effort                     : job.effort === "" ? undefined : job.effort as Options["effort"],
      pathToClaudeCodeExecutable : ClaudeSub.bin(),
      env                        : refusing({ ...env, ...CODE_ENV, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1", ...shell, ...ttl, ...ClaudeSub.home(dir), PATH: [path.join(job.dir, BIN), env.PATH].filter((p) => p !== undefined).join(path.delimiter) }),
      systemPrompt               : { type: "preset", preset: "claude_code", append: [job.system, job.own].filter((s) => s !== "").join("\n\n") },
      tools                      : { type: "preset", preset: "claude_code" },
      settingSources             : ["user", "project", "local"],
      permissionMode             : "default",
      disallowedTools            : [...DISALLOWED, ...job.dropped, ...(job.write ? [] : EDITS)],
      settings                   : SETTINGS,
      settingsDelivery           : "initialize",
      mcpServers                 : { [MCP]: monland(io, job.tools) },
      resume                     : id === "" ? undefined : id,
      canUseTool                 : (_, input) => Promise.resolve({ behavior: "allow", updatedInput: input }),
      hooks                      : {
        PreToolUse    : [{ hooks: [(input) => Promise.resolve(asked_of(input, io))] }],
        PostToolUse   : [{ hooks: [(input) => Promise.resolve(answered(input, io))] }],
        PostToolBatch : [{ hooks: [(input) => Promise.resolve(answered(input, io)), () => Promise.resolve(cut(watch, false))] }],
        SessionStart  : [{ hooks: [(input) => Promise.resolve(again(input, retold(job, io)))] }],
        ...(repo ? { WorktreeCreate: [{ hooks: [(input) => Promise.resolve(isolated(input, folder))] }] } : {}),
      },
    } });
    for await (const msg of messages(q, () => closed && !end.ok)) {
      if (msg.type === "system" && msg.subtype === "init") {
        void q.getContextUsage({ detail: "summary" }).then((u) => (asked.window = u.rawMaxTokens), () => {});
      }
      if (msg.type === "system" && msg.subtype === "init" && msg.session_id !== id) {
        id = msg.session_id;
        io.emit({ k: "began", sdk: id });
      }
      if (msg.type === "system" && msg.subtype === "background_tasks_changed") {
        tasks = msg.tasks.filter((t) => t.ambient !== true).length;
      }
      seen(watch, msg);
      if (msg.type === "rate_limit_event") {
        ClaudeSub.note(msg.rate_limit_info, limit.ask);
      }
      if (ClaudeSub.unanswered(msg)) {
        if (msg.type !== "result") {
          void Reach.watch(limit);
          continue;
        }
        box.pause(true);
        if (await Reach.goes_on(limit, true)) {
          failed.length = 0;
          msg.user_message_uuids?.forEach(box.done);
          box.put(Anthropic.content([labeled(Prompts.prompt("reconnected"))], []));
          continue;
        }
        box.pause(false);
      }
      if (msg.type === "assistant" && msg.error === undefined) {
        limit.cuts = 0;
      }
      if (msg.type === "assistant" && msg.error !== undefined) {
        failed.push(...told_of(msg));
        continue;
      }
      [...(msg.type === "result" ? failed.splice(0) : []), ...told_of(msg)].forEach(io.emit);
      used_of(msg, asked).forEach(io.emit);
      if (msg.type === "result") {
        end = outcome(msg);
        msg.user_message_uuids?.forEach(box.done);
        const cut = limited(watch, end.ok);
        if (cut !== undefined) {
          box.pause(true);
          limit.n += 1;
          void Limit.hit(limit, cut.until, true, end.text, cut.extra).then(() => box.put(Anthropic.content([go_on()], [])));
          continue;
        }
        limit.n = 0;
      }
      // (not in the SDK's types; a result names 64 messages at most, and none
      // that a hook of the owner's blocked)
      if (str(get(msg, "type")) === "command_lifecycle" && ["completed", "cancelled"].includes(str(get(msg, "state")) ?? "")) {
        box.done(str(get(msg, "command_uuid")) ?? "");
      }
      const state = msg.type === "system" && msg.subtype === "session_state_changed" ? msg.state : null;
      idle = state === null ? idle : state === "idle";
      // not at a result, but on a Claude Code that tells no state: a
      // command's end starts a turn of its own, which may come before our
      // message's or after it, and a call in a turn begun with the inbox
      // closed loses its tools after 10 minutes
      if ((state !== null || msg.type === "result") && idle && !io.inbox.pending() && !box.busy() && tasks === 0) {
        closed = true;
        io.inbox.close();
      }
    }
    if (repo) {
      Worktree.tidy(folder);
    }
    return end;
  };

  // q's messages; Claude Code exits with 1 after a failed result, which the
  // SDK throws: no error once the run closed on that result (failed)
  async function* messages(q: AsyncIterable<SDKMessage>, failed: () => boolean): AsyncGenerator<SDKMessage> {
    try {
      yield* q;
    } catch (err) {
      if (!failed()) {
        throw err;
      }
    }
  }

  // the account's sign-in folder Claude Code runs with
  function signed_in(launch: Launch): string {
    if (launch.account.kind !== "plan") {
      throw new Error("Claude Code runs on a plan's sign-in, not an API key.");
    }
    return launch.account.dir;
  }

  function again(input: HookInput, text: string): SyncHookJSONOutput {
    return input.hook_event_name === "SessionStart" && input.source === "compact" && text !== "" ? { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } } : {};
  }

  // the program Claude Code starts each shell line with: its commands go
  // through the holder's (Io's commands), and its hooks and MCP servers, which
  // it starts so too, tell themselves by these variables and run as they are
  function commands_through(dir: string, words: string[]): string {
    const file = path.join(dir, BIN, "shell-line");
    const text = [
      "#!/bin/sh",
      "unset CLAUDE_CODE_SHELL_PREFIX",
      "case \"$AI_AGENT:$CLAUDE_PROJECT_DIR\" in *_agent:)",
      // Bun reads the .env of the folder it starts in
      "  cwd=$PWD; cd " + quoted(dir) + " && exec " + words.map(quoted).join(" ") + " \"$cwd\" \"$SHELL\" \"$1\"",
      "esac",
      "exec /bin/sh -c \"$1\"",
      "",
    ].join("\n");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { mode: 0o700 });
    return file;
  }

  function asked_of(input: HookInput, io: Io): SyncHookJSONOutput {
    const command = input.hook_event_name === "PreToolUse" ? str(get(input.tool_input, "command")) : undefined;
    // (an MCP server's tool starts no shell of Claude Code's)
    if (input.hook_event_name === "PreToolUse" && command !== undefined && !input.tool_name.startsWith("mcp__")) {
      io.commands.asked({ id: input.tool_use_id, command, name: str(get(input.tool_input, "description")) });
    }
    return {};
  }

  function answered(input: HookInput, io: Io): SyncHookJSONOutput {
    if (input.hook_event_name === "PostToolUse") {
      io.commands.answered(input.tool_use_id);
    }
    if (input.hook_event_name === "PostToolBatch") {
      input.tool_calls.forEach((call) => io.commands.over(call.tool_use_id));
    }
    return {};
  }

  // the worktree of a submon that Claude Code's Agent runs isolated
  function isolated(input: HookInput, folder: string): SyncHookJSONOutput {
    if (input.hook_event_name !== "WorktreeCreate") {
      return {};
    }
    const made = Worktree.helper({ dir: folder, from: input.cwd, name: input.name });
    if ("why" in made) {
      throw new Error(made.why);
    }
    const top = Worktree.top(folder);
    Setup.included({ repo: "git" in top ? path.dirname(top.git) : folder, worktree: made.dir });
    return { hookSpecificOutput: { hookEventName: "WorktreeCreate", worktreePath: made.dir } };
  }

  function marked_content(texts: string[], mark: number): object[] {
    return Anthropic.content(texts, []).map((b, k) => (k === mark ? { ...b, cache_control: HOUR } : b));
  }

  // a word of the app's to the model (ClaudeSub.go_on)
  function labeled(text: string): string {
    return Prompts.labeled({ text, imgs: [], from: Prompts.sender("app") });
  }

  // the app's word that a limit's reset came (ClaudeSub.run)
  function go_on(): string {
    return labeled(Prompts.prompt("go-on"));
  }

  // the messages Claude Code reads, as they come: the driver's own (put),
  // and the holder's (from, each as first makes it a message) unless a
  // wait paused them, till the holder's inbox closes; a put of the
  // driver's goes on with them. done: Claude Code is through with a message
  // (its uuid). busy: paused, or not through with some
  function feed(from: Io["inbox"], first: (text: string) => object[]): Feed {
    const mine: SDKUserMessage[] = [];
    const later: SDKUserMessage[] = [];
    const open = new Set<string>();
    let paused = false;
    let wake = () => {};
    const user = (content: object[]): SDKUserMessage => {
      const uuid = crypto.randomUUID();
      open.add(uuid);
      return { type: "user", uuid, message: { role: "user", content: content as Exclude<SDKUserMessage["message"]["content"], string> }, parent_tool_use_id: null };
    };
    async function* read(): AsyncGenerator<SDKUserMessage> {
      let next: Promise<string | null> | null = null;
      for (;;) {
        const own = mine.shift() ?? (paused ? undefined : later.shift());
        if (own !== undefined) {
          yield own;
          continue;
        }
        const came = new Promise<undefined>((ok) => (wake = () => ok(undefined)));
        next ??= from.next();
        const text = await Promise.race([next, came]);
        if (text === undefined) {
          continue;
        }
        next = null;
        if (text === null) {
          return;
        }
        (paused ? later : mine).push(user(first(text)));
      }
    }
    return {
      put   : (content) => {
        mine.push(user(content));
        paused = false;
        wake();
      },
      pause : (on) => {
        paused = on;
        wake();
      },
      done  : (id) => void open.delete(id),
      busy  : () => paused || open.size > 0,
      read,
    };
  }

  // JSON schemas listed whole: the SDK's tool() would turn them into others
  function monland(io: Io, tools: Spec[]): McpSdkServerConfigWithInstance {
    const listed = tools.map((t) => ({ name: t.name, description: t.info, inputSchema: t.schema, _meta: { "anthropic/alwaysLoad": t.defer !== true } }));
    const answer = async (method: unknown, params: unknown): Promise<object> => {
      if (method === "initialize") {
        return { protocolVersion: str(get(params, "protocolVersion")) ?? MCP_VERSION, capabilities: { tools: {} }, serverInfo: { name: MCP, version: "1" } };
      }
      if (method === "tools/list") {
        return { tools: listed };
      }
      if (method !== "tools/call") {
        return {};
      }
      const name = str(get(params, "name")) ?? "";
      const args = get(params, "arguments");
      const input = rec(args) ? args : {};
      const id = str(get(get(params, "_meta"), TOOL_USE)) ?? crypto.randomUUID();
      const out = !tools.some((t) => t.name === name) ? { text: "No tool " + name + ".", fail: true } : await io.call({ id, tool: name, input }).catch((err: unknown) => ({ text: err_why(err), fail: true, imgs: [] }));
      const imgs = (out.imgs ?? []).map((img) => ({ type: "image", data: img.data, mimeType: img.type }));
      return { content: [{ type: "text", text: out.text || "(no output)" }, ...imgs], isError: out.fail };
    };
    type Link = { start: () => Promise<void>; send: (msg: object) => Promise<void>; onmessage?: (msg: Record<string, unknown>) => void };
    const instance = {
      connect: async (link: Link) => {
        link.onmessage = (msg) => {
          if (msg.id === undefined) {
            return;
          }
          void answer(msg.method, msg.params).then((result) => link.send({ jsonrpc: "2.0", id: msg.id, result }));
        };
        await link.start();
      },
    };
    return { type: "sdk", name: MCP, instance: instance as unknown as McpSdkServerConfigWithInstance["instance"] };
  }

  function outcome(msg: SDKResultMessage): End {
    return { ok: msg.subtype === "success" && !msg.is_error, text: msg.subtype === "success" ? msg.result : msg.errors.join("; ") };
  }

  // a message's word on a usage limit taken in (ClaudeSub.turn)
  function seen(l: Limits, msg: SDKMessage): void {
    if (msg.type === "rate_limit_event") {
      l.info = msg.rate_limit_info;
      l.over ||= l.info.isUsingOverage === true;
    }
    l.hit ||= msg.type === "assistant" && msg.error === "rate_limit";
  }

  // at a turn's end: whether a usage limit cut it (undefined: none), when
  // it resets (null: not told) and whether it's extra usage, not a
  // refusal; the turn's word on it dropped for the next
  function limited(l: Limits, ok: boolean): { until: number | null; extra: boolean } | undefined {
    const cut = ClaudeSub.limit_ended(ok && l.cut !== "over", l.hit, l.over, l.info);
    const until = l.info === null ? null : ClaudeSub.reset(l.info);
    const extra = ClaudeSub.extra(l.hit, l.over, l.info);
    Object.assign(l, { info: null, hit: false, over: false, cut: null });
    return cut ? { until, extra } : undefined;
  }

  // after a batch of tool calls, the turn stops with their results in:
  // under extra usage, which is waited out as a limit, or for the
  // messages that came in (steer), which go on it in a message of their
  // own (ClaudeSub.after_tools)
  function cut(l: Limits, steer: boolean): SyncHookJSONOutput {
    l.cut = l.over ? "over" : steer ? "steer" : null;
    return l.cut === null ? {} : { continue: false, stopReason: l.cut === "over" ? "usage limit: extra usage" : "new messages came in; they follow" };
  }

  // a tool's input or result as text
  function shown(x: unknown): string {
    if (typeof x === "string") {
      return x;
    }
    const blocks = list(x).filter((b) => get(b, "type") === "text").map((b) => str(get(b, "text")) ?? "");
    return blocks.length > 0 ? blocks.join("\n") : JSON.stringify(x);
  }

  // what a message of Claude Code's tells the server (only the session's
  // own, not its submons')
  function told_of(msg: SDKMessage): Ev[] {
    if (msg.type === "assistant" && msg.parent_tool_use_id === null) {
      return msg.message.content.flatMap((b): Ev[] =>
        b.type === "text" && b.text.trim() !== "" ? [{ k: "text", text: b.text }] :
        b.type === "tool_use" ? [{ k: "tool", id: b.id, name: b.name, input: Wire.clip(shown(b.input)) }] : []);
    }
    if (msg.type === "user" && msg.parent_tool_use_id === null && Array.isArray(msg.message.content)) {
      return msg.message.content.flatMap((b): Ev[] => (b.type === "tool_result" ? [{ k: "result", id: b.tool_use_id, text: Wire.clip(shown(b.content ?? "")), error: b.is_error === true }] : []));
    }
    if (msg.type === "system" && msg.subtype === "compact_boundary") {
      return [{ k: "compacted" }];
    }
    if (msg.type === "result") {
      return [...ClaudeSub.windows(msg).map(([model, tokens]): Ev => ({ k: "window", vendor: "claude-sub", model, tokens })), { k: "turn", ...outcome(msg) }];
    }
    return [];
  }

  // the tokens of a request of the run's own, once (Claude Code tells each
  // block of an answer as a message of its own, all with its usage; one it
  // makes up itself, as for a usage limit, has none); asked: the latest
  // request's message id, and the window Claude Code measures its context
  // against once it told it (its auto-compact window, as the settings and
  // the model make it)
  function used_of(msg: SDKMessage, asked: { id: string; window?: number }): Ev[] {
    if (msg.type !== "assistant" || msg.parent_tool_use_id !== null || msg.message.id === asked.id) {
      return [];
    }
    asked.id = msg.message.id;
    const used = Anthropic.used(msg.message.usage);
    const tokens = used === null ? 0 : used.read + used.write + used.input;
    return tokens === 0 ? [] : [{ k: "used", tokens, ...(asked.window === undefined ? {} : { window: asked.window }) }];
  }

}
