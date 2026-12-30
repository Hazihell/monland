import type { Database } from "bun:sqlite";
import { z } from "zod";
import type { LoginHash } from "../../lib/ids.ts";
import type { Api } from "../../protocol/app.ts";
import { Agent } from "./agent.ts";
import { BROWSER, Facts } from "./facts.ts";
import type { Open } from "./owner.ts";

const NAME = z.object({ name: z.string().transform((name) => name.replace(/[^\P{C}\u200c\u200d]/gu, "").trim().slice(0, 40)) });

export namespace Logins {

  // only for a browser's login, which owner.ts has seen to
  export async function http(db: Database, req: Request, path: string, mine: LoginHash, open: Open): Promise<Response> {
    const [, id, verb] = path.split("/").slice(2);
    if (req.method === "GET" && id === undefined) {
      return Response.json(list(db, mine, open.logins()));
    }
    if (req.method !== "POST" || id === undefined) {
      return new Response("a login is named or signed out with a POST", { status: 405 });
    }
    if (id === "revoke-others") {
      db.query("delete from logins where what in (?, '') and hash <> ?").run(BROWSER, mine);
      open.end();
      return Response.json({});
    }
    if (verb === "revoke") {
      const was = db.query("delete from logins where hash = (select login from login_facts where id = ?) returning 1").get(id) !== null;
      open.end();
      return there(was);
    }
    const named = NAME.safeParse(await req.json().catch(() => null));
    return named.success ? there(Facts.rename(db, id, named.data.name)) : Response.json({ error: "No name." }, { status: 400 });
  }

  function there(is: boolean): Response {
    return is ? Response.json({}) : Response.json({ error: "It is signed out already." }, { status: 404 });
  }

  function list(db: Database, mine: LoginHash, open: Set<LoginHash>): Api["/api/logins"] {
    return Facts.listed(db).map((f) => ({
      id: f.id, name: f.name, at: f.at, used: f.used, let_in_by: f.let_in_by,
      ...(f.is_a === "" ? { kind: "unknown", what: "Not known" } : f.is_a === BROWSER ? { kind: "browser", what: f.what || "A browser" } : { kind: "computer", what: Agent.called(f.is_a) }),
      address: f.addresses[0] ?? null, mine: f.login === mine, open: open.has(f.login),
    }));
  }

}
