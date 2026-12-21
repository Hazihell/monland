import { z } from "zod";
import type { Api, ListedToken, ScriptToken } from "../../protocol/app.ts";
import { Owner, Token } from "../../core/auth/auth.ts";
import { Team } from "../../core/team/team.ts";
import { body, posted, type Route } from "../../core/http/http.ts";

const NAME = /^[\w][\w .:-]{0,39}$/;

export namespace Tokens {

  // a script's token for a mon named, made for the owner (the app's
  // settings, `monhive token create`): its record and itself, or why not
  function create({ mon, name }: { mon: string; name: string }): { token: ScriptToken; secret: string } | string {
    const a = Team.by_name(mon) ?? Team.get(mon);
    if (a === null) {
      return "No mon " + JSON.stringify(mon) + ": one of " + (Team.all().map((x) => x.name).join(", ") || "none") + ".";
    }
    const named = name.trim() === "" ? "script" : name.trim();
    if (!NAME.test(named)) {
      return "A token's name is 1 to 40 letters, digits, spaces and . : _ -, starting with a letter or digit.";
    }
    return Token.make(a.id, named, "script");
  }

  // the app's settings: GET the scripts' tokens; POST { mon, name } makes
  // one, shown once; POST /<id>/revoke revokes one. Only a browser makes or
  // revokes one: a device's sign-in may be read on its computer
  export const ROUTES: Route[] = [
    posted(/^\/api\/tokens$/, body(z.object({ mon: z.string(), name: z.string().default("") })), (asked, req) => {
      if (!Owner.browser(req)) {
        return refused();
      }
      const out = create(asked);
      return typeof out === "string" ? Response.json({ error: out }, { status: 400 }) : Response.json({ ...shown(out.token), secret: out.secret });
    }, http),
    { path: /^\/api\/tokens(\/|$)/, run: http },
  ];

  export function http(req: Request, p: string): Response {
    const one = /^\/api\/tokens(?:\/([0-9a-f]{8})\/revoke)?$/.exec(p);
    if (one === null) {
      return Response.json({ error: "No such token call." }, { status: 404 });
    }
    if (req.method === "GET" && one[1] === undefined) {
      return Response.json(Token.list().map(shown) satisfies Api["/api/tokens"]);
    }
    if (req.method !== "POST" || one[1] === undefined) {
      return new Response("a token is made or revoked with a POST", { status: 405 });
    }
    if (!Owner.browser(req)) {
      return refused();
    }
    return Token.revoke(one[1]) ? Response.json({}) : Response.json({ error: "No token " + one[1] + "." }, { status: 404 });
  }

  function refused(): Response {
    return Response.json({ error: "Make or revoke a token in the web app: a device can't." }, { status: 403 });
  }

  // `monhive token create --mon <mon> [--name N]`, `list`, `revoke <id>`,
  // on the server's computer, in its data folder; 0: done
  export function cli(words: string[]): number {
    const [verb, ...rest] = words;
    const flag = (k: string) => {
      const at = rest.indexOf(k);
      return at < 0 ? undefined : rest[at + 1];
    };
    try {
      Team.all();
    } catch {
      console.error("monhive: no mons here yet: start the server (monhive serve) first");
      return 1;
    }
    if (verb === "create") {
      const mon = flag("--mon");
      if (mon === undefined) {
        console.error("monhive: token create needs --mon <mon>");
        return 2;
      }
      const out = create({ mon, name: flag("--name") ?? "" });
      if (typeof out === "string") {
        console.error("monhive: " + out);
        return 1;
      }
      console.log("Token " + out.token.id + " for " + mon_name(out.token.mon) + " (" + out.token.name + "), shown only now:\n\n" + out.secret + "\n\nA script signs in with it as MONHIVE_TOKEN, with MONHIVE_URL its server's address (by default this computer's device's server, else this computer's).");
      return 0;
    }
    if (verb === "list") {
      const all = Token.list();
      const when = (at: number) => (at > 0 ? new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "never");
      all.forEach((t) => console.log(t.id + "  " + mon_name(t.mon).padEnd(16) + t.name.padEnd(24) + " made " + when(t.made) + ", last used " + when(t.used)));
      console.log(all.length === 0 ? "No tokens. `monhive token create --mon <mon>` makes one." : "`monhive token revoke <id>` revokes one.");
      return 0;
    }
    if (verb === "revoke" && rest.length === 1) {
      if (!Token.revoke(rest[0])) {
        console.error("monhive: no token " + rest[0] + ": `monhive token list` lists them");
        return 1;
      }
      console.log("Revoked " + rest[0] + ".");
      return 0;
    }
    return 2;
  }

  function mon_name(id: string): string {
    return Team.get(id)?.name ?? id;
  }

  function shown(t: ScriptToken): ListedToken {
    return { ...t, mon_name: mon_name(t.mon) };
  }

}
