// Script
// ======
// What scripts call: a request signed with a token (Token) acts as the
// token's mon, calling that mon's own tools as the mon's call of them
// would (Tools.scripted), and nothing else; or
// waits on one of that mon's submons till its run is over. `monhive
// message`, `monhive notify` and `monhive submon` (Remote) are its clients.

import { rec } from "../../lib/json.ts";
import { Submons } from "../submons/submons.ts";
import { Team } from "../../core/team/team.ts";
import { Token } from "./token.ts";
import { Tools } from "../../core/tools/tools.ts";
import type { Route } from "../../core/http/http.ts";
import * as Remote from "./remote.ts";
export { Remote };
export { Token } from "./token.ts";

// the longest one wait asks for answers in (s); its client asks again
const WAIT_MOST = 55;

export namespace Script {

  // POST /api/script/<tool> { its arguments }: the token's mon's tool, its
  // text and data back (409: the tool said no); GET
  // /api/script/submon/<id>?wait=<s>: that submon's state once its
  // run is over, or s on
  export const ROUTE: Route = { path: /^\/api\/script\//, token: true, run: http };

  async function http(req: Request, p: string, tools: Tools): Promise<Response> {
    const t = Token.of(req);
    if (t === null) {
      return Response.json({ error: "No token, or one revoked: a script signs in with MONHIVE_TOKEN." }, { status: 401 });
    }
    const mon = Team.get(t.mon);
    if (mon === null || mon.archived !== 0) {
      return Response.json({ error: mon === null ? "This token's mon is gone." : mon.name + " is archived: restore it first." }, { status: 403 });
    }
    const one = /^\/api\/script\/submon\/([0-9a-f]{8})$/.exec(p);
    if (one !== null && req.method === "GET") {
      const s = Number(new URL(req.url).searchParams.get("wait") ?? 0);
      const ms = Math.min(Math.max(0, Number.isFinite(s) ? s : 0), WAIT_MOST) * 1000;
      const waited = await Submons.waited(t.mon, one[1], ms, req.signal);
      return waited === null ? Response.json({ error: "No submon " + one[1] + " of " + mon.name + "'s." }, { status: 404 }) : Response.json(waited);
    }
    const tool = /^\/api\/script\/([a-z]+)$/.exec(p)?.[1];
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
    const out = await Tools.scripted(tools, t.mon, t.name, tool, args, req.signal);
    return Response.json(out.fail ? { error: out.text } : { text: out.text, ...out.data }, { status: out.fail ? 409 : 200 });
  }

}
