import { z } from "zod";
import type { Out as Done } from "../../protocol/model.ts";
import { Owner } from "../../core/auth/auth.ts";
import { Push } from "../../core/push/push.ts";
import { Team } from "../../core/team/team.ts";
import { tool_def } from "../../core/tools/tools.ts";

// the most a notification says
const NOTIFY_MOST = 1000;

function notify(who: string, text: string, url: string): Done {
  const name = Team.get(who)?.name ?? who;
  if (text === "" || text.length > NOTIFY_MOST) {
    return { text: "A notification's text has 1 to " + NOTIFY_MOST + " characters.", fail: true };
  }
  if (url !== "" && !(/^\/(?!\/)/.test(url) || /^https?:\/\/[^\s]+$/i.test(url))) {
    return { text: "url is a path of this app (/m/…) or an http(s) address.", fail: true };
  }
  Push.notify(Owner.open(), text, { title: name, url: url || "/m/" + who, tag: "notify-" + who });
  return { text: "Sent to the user's notifications.", fail: false };
}

export const NOTIFY = tool_def({
  name : "notify",
  info : "Send the user a notification now, on every device where they turned notifications on: text, and url, what a tap opens (a page of this app, such as /m/<your id>, or a web address; by default your chat). Your replies notify them already when they're away: use this only for what they asked to be told of.",
  input: z.object({ text: z.string(), url: z.string().optional() }),
  who  : ["mon", "script"],
  run  : (args, call) => notify(call.who, args.text.trim(), (args.url ?? "").trim()),
});
