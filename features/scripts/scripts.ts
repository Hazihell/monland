// Scripts
// =======
// What scripts call: a request signed with a token (Token) acts as the
// token's mon, calling that mon's own tools as the mon's call of them
// would (Tools.scripted), or a command an addon declares for scripts, and
// nothing else; or waits on one of that mon's submons till its run is over.
// `monland message`, `monland notify`, `monland submon` and `monland addon`
// (Remote) are its clients.

import { SUBMON_ID } from "../../lib/ids.ts";
import { rec } from "../../lib/json.ts";
import { Submons } from "../submons/submons.ts";
import { Team } from "../../core/team/team.ts";
import { Token } from "../../core/auth/auth.ts";
import { tool_def, Tools } from "../../core/tools/tools.ts";
import * as Chat from "../../core/chat/chat.ts";
import type { Out as Done } from "../../protocol/model.ts";
import { delivery_text } from "../../lib/delivery.ts";
import type { Route } from "../../core/http/http.ts";
import { COMMAND_S } from "../../protocol/addon.ts";
import * as Remote from "./remote.ts";
export { Remote };
export { Tokens } from "./tokens.ts";

// the longest one wait asks for answers in (s); its client asks again
const WAIT_MOST = 55;

const SUBMON = new RegExp("^/api/script/submon/(" + SUBMON_ID + ")$");

export namespace Scripts {

  // POST /api/script/<tool> { its arguments }: the token's mon's tool, its
  // text and data back (409: the tool said no); tool may be an addon's
  // command, <addon>__<command>, which ?timeout=<s> gives as long; GET
  // /api/script/submon/<id>?wait=<s>: that submon's state once its
  // run is over, or s on
  export const ROUTE: Route = { path: /^\/api\/script\//, script: true, run: http };

  export const MESSAGE = tool_def({ name: Chat.MESSAGE.name, info: Chat.MESSAGE.info, input: Chat.MESSAGE.input, who: ["script"], run: (args, call) => Chat.on_chat(call.who, (chat) => message(chat, args.mon.trim() === "" ? Chat.name(chat) : args.mon, args.text, call.by.token)) });

  // a script's message, by its token's name, as chat's mon's: "[Script
  // name] text" in the chat of to, by default its mon's own (another
  // mon's says whose script it is)
  async function message(chat: Chat.Chat, to: string, text: string, by: string): Promise<Done> {
    const them = Team.by_name(to);
    const there = them === null ? undefined : Chat.get(them.id);
    if (them === null || there === undefined) {
      return { text: "No mon " + to + ". The mons: " + (Team.active().map((a) => a.name).join(", ") || "none") + ".", fail: true };
    }
    if (them.archived !== null) {
      return { text: them.name + " is archived.", fail: true };
    }
    if (text.trim() === "") {
      return { text: "Say something.", fail: true };
    }
    const said = delivery_text("script", by, text);
    const why = await Chat.TurnCalls.take(there.turn, { kind: "work", text: them.id === chat.id ? said : said.replace("] ", "] " + Chat.name(chat) + "'s script, "), images: [] });
    return why === null ? { text: "Sent to " + them.name + ".", fail: false } : { text: why, fail: true };
  }

  async function http(req: Request, p: string, tools: Tools): Promise<Response> {
    const t = Token.of(req);
    if (t === null) {
      return Response.json({ error: "No token, or one revoked: a script signs in with MONLAND_TOKEN." }, { status: 401 });
    }
    const mon = Team.get(t.mon);
    if (mon === null || mon.archived !== null) {
      return Response.json({ error: mon === null ? "This token's mon is gone." : mon.name + " is archived: restore it first." }, { status: 403 });
    }
    const one = SUBMON.exec(p);
    if (one !== null && req.method === "GET") {
      const s = Number(new URL(req.url).searchParams.get("wait") ?? 0);
      const ms = Math.min(Math.max(0, Number.isFinite(s) ? s : 0), WAIT_MOST) * 1000;
      const waited = await Submons.waited(t.mon, one[1], ms, req.signal);
      return waited === null ? Response.json({ error: "No submon " + one[1] + " of " + mon.name + "'s." }, { status: 404 }) : Response.json(waited);
    }
    const tool = /^\/api\/script\/([a-z0-9_-]+)$/.exec(p)?.[1];
    if (tool === undefined) {
      return Response.json({ error: "No such script call." }, { status: 404 });
    }
    if (req.method !== "POST") {
      return new Response("a script's call is a POST", { status: 405 });
    }
    const args: unknown = await req.json().catch(() => null);
    if (!rec(args)) {
      return Response.json({ error: "A call's body is its arguments, a JSON object." }, { status: 400 });
    }
    const s = Number(new URL(req.url).searchParams.get("timeout") ?? COMMAND_S.unless_said);
    const until = Date.now() + Math.min(s > 0 ? s : COMMAND_S.unless_said, COMMAND_S.most) * 1e3;
    const out = await Tools.scripted(tools, t.mon, { token: t.name, until }, { name: tool, args }, req.signal);
    return Response.json(out.fail ? { error: out.text, ...out.data } : { text: out.text, ...out.data }, { status: out.fail ? 409 : 200 });
  }

}
