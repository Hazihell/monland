import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import type { Ask, Emit, Item, Refusal, ToolShape, VendorApi } from "../../protocol/model.ts";
import { OpenAI, type Event, type Output, type State } from "./openai.ts";
import * as config from "../config/config.ts";
import { err_why } from "../../lib/err.ts";
import { get, parse, str, text_of } from "../../lib/json.ts";
import { DAY } from "../../lib/time.ts";
import { until } from "../../lib/wait.ts";
import { read_json, write_whole } from "../write/write.ts";

// null: not known, as Codex writes it
const BLANK = z.string().nullable().transform((x) => x ?? "");

const TOKENS = z.object({ id_token: z.string(), access_token: z.string(), refresh_token: z.string(), account_id: BLANK });

type Tokens = z.infer<typeof TOKENS>;

const AUTH = z.object({ tokens: TOKENS, last_refresh: BLANK.default("") });

type Auth = z.infer<typeof AUTH>;

type Sub = State & { items: Output[] };

const TEXT = z.string().optional().catch(undefined);

const CLAIMED = z.object({ exp: z.unknown(), email: TEXT, "https://api.openai.com/auth": z.object({ chatgpt_account_id: TEXT, chatgpt_plan_type: TEXT }).optional().catch(undefined) }).partial().catch({});

type Got = { id_token?: string; access_token?: string; refresh_token?: string };

const CODEX_CLIENT = "app_EMoamEEZ73f0CkXaXp7hrann";
const ISSUER    = "https://auth.openai.com";
const CODEX     = "https://chatgpt.com/backend-api/codex";
const RESPONSES = CODEX + "/responses";
const USAGE     = CODEX.replace(/\/codex$/, "") + "/wham/usage";

const EARLY   = 5 * 60e3;
const OLD     = 8 * DAY;
const REQUEST = 20e3;
const DEVICE  = 15 * 60e3;
const SETTLE  = 2e3;

const CLAIMS = "https://api.openai.com/auth";

const GONE = ["refresh_token_expired", "refresh_token_reused", "refresh_token_invalidated", "invalid_grant"];

const LIMITS: Record<string, string> = {
  usage_not_included  : "doesn't include this use",
  insufficient_quota  : "is out of quota",
};

const SIGN_IN = "run `monland serve chatgpt login` on the server";

let REFRESHING: Promise<Auth> | null = null;

export namespace ChatGPT {

  export function claims(jwt: string): z.infer<typeof CLAIMED> {
    return CLAIMED.parse(parse(Buffer.from(jwt.split(".").at(1) ?? "", "base64url").toString("utf8")));
  }

  export function load(): Auth | null {
    return read_json(config.section("chatgpt").file, AUTH);
  }

  function save(auth: Auth): void {
    fs.mkdirSync(path.dirname(config.section("chatgpt").file), { recursive: true, mode: 0o700 });
    write_whole(config.section("chatgpt").file, JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, ...auth }, null, 2) + "\n");
  }

  function got(x: unknown): Got {
    return { id_token: str(get(x, "id_token")), access_token: str(get(x, "access_token")), refresh_token: str(get(x, "refresh_token")) };
  }

  function auth(got: Got, old?: Tokens): Auth {
    const id_token = got.id_token ?? old?.id_token ?? "";
    const tokens: Tokens = {
      id_token,
      access_token  : got.access_token ?? "",
      refresh_token : got.refresh_token ?? old?.refresh_token ?? "",
      account_id    : claims(id_token)[CLAIMS]?.chatgpt_account_id ?? old?.account_id ?? "",
    };
    return { tokens, last_refresh: new Date().toISOString() };
  }

  function due(auth: Auth): boolean {
    const now = Date.now();
    const exp = claims(auth.tokens.access_token).exp;
    return typeof exp === "number" ? exp * 1000 <= now + EARLY : !(Date.parse(auth.last_refresh) > now - OLD);
  }

  export async function token(refused?: string): Promise<string> {
    const auth = load();
    if (auth === null) {
      throw new Error("openai-sub is not signed in: " + SIGN_IN);
    }
    if (auth.tokens.access_token !== refused && !due(auth)) {
      return auth.tokens.access_token;
    }
    REFRESHING ??= refresh(auth).finally(() => (REFRESHING = null));
    return (await REFRESHING).tokens.access_token;
  }

  function busy(why: string): Error {
    return Object.assign(new Error("ChatGPT token refresh failed: " + why), { busy: true });
  }

  function refreshed_elsewhere(old: Auth): Auth | null {
    const now = load();
    if (now === null) {
      throw new Error("openai-sub was signed out: " + SIGN_IN);
    }
    return now.tokens.refresh_token !== old.tokens.refresh_token ? now : null;
  }

  function refreshed_elsewhere_soon(old: Auth): Promise<Auth | null> {
    return until(() => refreshed_elsewhere(old), 250, SETTLE);
  }

  function save_unless_refreshed_elsewhere(old: Auth, auth: Auth): Auth {
    const now = refreshed_elsewhere(old);
    if (now !== null) {
      return now;
    }
    save(auth);
    return auth;
  }

  async function refresh(old: Auth): Promise<Auth> {
    let res: Response;
    let text: string;
    try {
      res = await fetch(ISSUER + "/oauth/token", {
        method  : "POST",
        headers : { "content-type": "application/json" },
        body    : JSON.stringify({ client_id: CODEX_CLIENT, grant_type: "refresh_token", refresh_token: old.tokens.refresh_token }),
        signal  : AbortSignal.timeout(REQUEST),
      });
      text = await res.text();
    } catch (err) {
      throw busy(err_why(err));
    }
    const body = parse(text);
    if (!res.ok) {
      const error = get(body, "error");
      const code = (typeof error === "string" ? error : text_of(get(error, "code") ?? get(body, "code"))).toLowerCase();
      if (res.status === 429 || res.status >= 500) {
        throw busy("HTTP " + res.status);
      }
      if (res.status !== 401 && !GONE.includes(code)) {
        const told = get(body, "error_description") ?? get(error, "message");
        const why = typeof told === "string" ? ": " + told.slice(0, 200) : "";
        throw new Error("openai-sub couldn't renew its sign-in (HTTP " + res.status + (code ? ", " + code.slice(0, 60) : "") + ")" + why);
      }
      const now = await refreshed_elsewhere_soon(old);
      if (now !== null) {
        return now;
      }
      throw new Error("openai-sub's sign-in has expired or was revoked (" + (code || "HTTP " + res.status) + "): " + SIGN_IN);
    }
    if (typeof get(body, "access_token") !== "string") {
      throw new Error("openai-sub couldn't renew its sign-in: the answer held no access token");
    }
    return save_unless_refreshed_elsewhere(old, auth(got(body), old.tokens));
  }

  async function exchange(code: string, redirect: string, verifier: string): Promise<Auth> {
    const form = new URLSearchParams({ grant_type: "authorization_code", client_id: CODEX_CLIENT, code, redirect_uri: redirect, code_verifier: verifier });
    const res = await fetch(ISSUER + "/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form, signal: AbortSignal.timeout(REQUEST) });
    const text = await res.text();
    if (!res.ok) {
      throw new Error("ChatGPT sign-in failed: HTTP " + res.status + ": " + text.slice(0, 300));
    }
    const signed = auth(got(JSON.parse(text)));
    save(signed);
    return signed;
  }

  async function device(show: (url: string, code: string) => void): Promise<Auth> {
    const api = ISSUER + "/api/accounts/deviceauth";
    const post = (path: string, body: object) =>
      fetch(api + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(REQUEST) });
    const res = await post("/usercode", { client_id: CODEX_CLIENT });
    if (!res.ok) {
      const off = res.status === 404 ? " (device code sign-in is off for this account: allow it in ChatGPT's security settings)" : "";
      throw new Error("ChatGPT device code request failed: HTTP " + res.status + off);
    }
    const got: unknown = await res.json();
    const code = String(get(got, "user_code") ?? get(got, "usercode"));
    const every = Math.max(1, Number(get(got, "interval")) || 5) * 1000;
    show(ISSUER + "/codex/device", code);
    const signed = await until(async () => {
      const poll = await post("/token", { device_auth_id: get(got, "device_auth_id"), user_code: code }).catch(() => null);
      if (poll?.ok) {
        const ok: unknown = await poll.json();
        return exchange(String(get(ok, "authorization_code")), ISSUER + "/deviceauth/callback", String(get(ok, "code_verifier")));
      }
      if (poll !== null && poll.status !== 403 && poll.status !== 404 && poll.status < 500) {
        throw new Error("ChatGPT device sign-in failed: HTTP " + poll.status);
      }
      return null;
    }, every, DEVICE);
    if (signed === null) {
      throw new Error("ChatGPT device sign-in timed out after " + Math.round(DEVICE / 60e3) + " minutes");
    }
    return signed;
  }

  async function logout(): Promise<string> {
    const auth = load();
    if (auth === null) {
      return "Not signed in to ChatGPT.";
    }
    const res = await fetch(ISSUER + "/oauth/revoke", {
      method  : "POST",
      headers : { "content-type": "application/json" },
      body    : JSON.stringify({ token: auth.tokens.refresh_token, token_type_hint: "refresh_token", client_id: CODEX_CLIENT }),
      signal  : AbortSignal.timeout(REQUEST),
    }).catch(() => null);
    fs.rmSync(config.section("chatgpt").file, { force: true });
    return "Signed out of ChatGPT" + (res?.ok ? "." : " (its token wasn't revoked: " + (res ? "HTTP " + res.status : "offline") + ").");
  }

  function who(auth: Auth): string {
    const id = claims(auth.tokens.id_token);
    const plan = id[CLAIMS]?.chatgpt_plan_type;
    return (id.email ?? "an account") + (plan ? " (" + plan + " plan)" : "");
  }

  export async function cli(args: string[]): Promise<void> {
    if (args.includes("logout")) {
      console.log(await logout());
      return;
    }
    if (args.includes("status")) {
      const auth = load();
      console.log(auth === null ? "Not signed in to ChatGPT." : "Signed in to ChatGPT as " + who(auth) + "; tokens in " + config.section("chatgpt").file + ".");
      process.exitCode = auth === null ? 1 : 0;
      return;
    }
    const auth = await device((url, code) => console.log("To sign this server in to ChatGPT, open\n\n  " + url + "\n\nand enter the code\n\n  " + code + "\n\n(it expires in 15 minutes; enter it only if you started this sign-in)"));
    console.log("\nSigned in to ChatGPT as " + who(auth) + "; tokens in " + config.section("chatgpt").file + ".\nOffer it with the config vendors=openai-sub (README).");
  }

  // the body Codex sends, its fields in its order, of openai-api's parts:
  // the system prompt as `instructions` (the backend requires it), no
  // max_output_tokens, cache breakpoints nor tool-call cap
  function body(ask: Ask, items: Item[], tools: ToolShape[], max: number): unknown {
    const api = OpenAI.body({ ...ask, speed: "slow" }, items, tools, max);
    return {
      model               : api.model,
      instructions        : OpenAI.system(ask),
      input               : api.input.slice(1).map(unmark),
      tools               : api.tools,
      tool_choice         : "auto",
      parallel_tool_calls : true,
      reasoning           : api.reasoning,
      store               : false,
      stream              : true,
      include             : ["reasoning.encrypted_content"],
      service_tier        : ask.speed === "fast" ? "priority" : undefined,
      prompt_cache_key    : api.prompt_cache_key,
    };
  }

  function unmark(item: unknown): unknown {
    const content = get(item, "content");
    if (get(item, "role") !== "user" || !Array.isArray(content)) {
      return item;
    }
    return Object.assign({}, item, { content: content.map((part: unknown) => {
      const unmarked: Record<string, unknown> = Object.assign({}, part);
      delete unmarked.prompt_cache_breakpoint;
      return unmarked;
    }) });
  }

  function headers(token: string): Record<string, string> {
    return {
      authorization        : "Bearer " + token,
      "chatgpt-account-id" : claims(token)[CLAIMS]?.chatgpt_account_id ?? load()?.tokens.account_id ?? "",
      "openai-beta"        : "responses=experimental",
      "content-type"       : "application/json",
      accept               : "text/event-stream",
      originator           : "monland",
    };
  }

  // one stream event, as OpenAI.read takes it; the backend's last
  // response holds no output, so its output is the items streamed
  function read(st: Sub, ev: Event, on: Emit): boolean {
    if (ev.type === "response.output_item.done") {
      st.items[ev.output_index ?? st.items.length] = ev.item;
    }
    const end = OpenAI.read(st, ev, on);
    if (end && st.res !== null && st.res.output.length === 0) {
      st.res = { ...st.res, output: st.items.filter(Boolean) };
    }
    return end;
  }

  function refusal(res: Response, text: string): Refusal | null {
    const err = get(parse(text), "error") ?? {};
    const kind = [get(err, "type"), get(err, "code")].find((k) => typeof k === "string" && Object.hasOwn(LIMITS, k));
    if (res.status !== 429 || typeof kind !== "string") {
      return null;
    }
    const type = get(err, "plan_type");
    const plan = typeof type === "string" && /^[a-z0-9_]{1,20}$/.test(type) ? " (" + type + ")" : "";
    const why = "ChatGPT " + kind + plan + ": " + text_of(get(err, "message")).slice(0, 300);
    return { why, say: "the ChatGPT plan" + plan + " this server runs on " + LIMITS[kind] };
  }

  function reset(res: Response, text: string): number | null {
    const err = get(parse(text), "error") ?? {};
    if (res.status !== 429 || ![get(err, "type"), get(err, "code")].includes("usage_limit_reached")) {
      return null;
    }
    const resets_at = get(err, "resets_at");
    const resets_in = get(err, "resets_in_seconds");
    const at = typeof resets_at === "number" ? resets_at * 1000 : typeof resets_in === "number" ? Date.now() + resets_in * 1000 : 0;
    return at > Date.now() && at - Date.now() < 2 ** 31 ? at : null;
  }

  // whether the plan's usage limit cleared, as Codex reads it for its
  // /status (codex-rs backend-client: GET wham/usage, its rate_limit's
  // `allowed`); null: can't tell
  export async function clear(): Promise<boolean | null> {
    const { authorization, "chatgpt-account-id": account, originator } = headers(await token());
    const res = await fetch(USAGE, { headers: { authorization, "chatgpt-account-id": account, originator }, signal: AbortSignal.timeout(REQUEST) });
    const limit = res.ok ? get(parse(await res.text()), "rate_limit") : null;
    const allowed = get(limit, "allowed");
    return typeof allowed === "boolean" ? allowed && get(limit, "limit_reached") !== true : null;
  }

  export const api: VendorApi<Sub, Event> = {
    key     : "",
    idle    : 1200e3,
    url     : RESPONSES,
    auth    : (refused) => token(refused),
    // the backend routes its cache by the session-id header
    headers : (token, ask) => ({ ...headers(token), "session-id": OpenAI.session(ask), "thread-id": OpenAI.session(ask) }),
    body    : (ask, items, tools, max) => body(ask, items, tools, max),
    event   : OpenAI.event,
    start   : (ask, items) => ({ ...OpenAI.api.start(ask, items), items: [] }),
    read    : (st, ev, on) => read(st, ev, on),
    begun   : (ev) => ev.type === "response.output_item.added",
    step    : (st, ask) => ({ ...OpenAI.step(st, ask), note: "" }),
    refusal : (res, text) => refusal(res, text),
    reset   : (res, text) => reset(res, text),
  };

}
