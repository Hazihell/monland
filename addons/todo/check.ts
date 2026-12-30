import type { Check, File, Item, Stage } from "./item.ts";
import { one_line, refuse } from "./line.ts";

export type GivenCheck = Omit<Check, "changed"> & { changed: string };

const CHANGED = 800;
const WHERE = 300;
const UNTESTED = 500;
const LINK = 40;
const URL_MOST = 2000;
const PICTURES = 6;
const NAME = 80;
const PICTURE = /\.(png|jpeg|gif|webp|svg)$/;
export const OPENS = /^(?:https?:\/\/|\/(?![/\\]))[^\s\\]+$/i;

const SAID_MOST = 20;
const CARD_MOST = 4000;
const CARD_SAID = 1500;

export const SAY_CHANGED = "To set it check, say in check what changed, in the user's words, and where they see it: {changed, where or look: {name, url}, untested: what wasn't tested, pictures}.";

export function check_of(given: GivenCheck, stored: (url: string) => boolean): Check {
  const named = ({ name, url }: File) => ({ name: one_line(name), url });
  const [changed, where, untested] = [given.changed, given.where ?? "", given.untested ?? ""].map((t) => t.trim());
  const look = given.look === undefined ? undefined : named(given.look);
  const pictures = (given.pictures ?? []).map(named);
  refuse((changed === "" || (where === "" && look === undefined)) && SAY_CHANGED);
  refuse((changed.length > CHANGED || where.length > WHERE || untested.length > UNTESTED) && "changed has at most " + CHANGED + " characters, where " + WHERE + ", untested " + UNTESTED + ".");
  refuse(look !== undefined && (look.name === "" || look.name.length > LINK || look.url.length > URL_MOST || !OPENS.test(look.url)) && "look has a name of at most " + LINK + " characters and a url, https://… or a page of the app's, such as /m/….");
  refuse((pictures.length > PICTURES || pictures.some((p) => p.name === "" || p.name.length > NAME || !PICTURE.test(p.url) || !stored(p.url))) && "pictures are at most " + PICTURES + ", each with a name, such as Before, and the /media/ link of an image in the media store.");
  return { changed, ...(where === "" ? {} : { where }), ...(look === undefined ? {} : { look }), ...(untested === "" ? {} : { untested }), ...(pictures.length === 0 ? {} : { pictures }) };
}

// what the user closed never opens again by itself
export function is_users(stage: Stage): boolean {
  return stage.state === "done" && (!("by" in stage.closed) || stage.closed.by === "user");
}

export function is_checked(stage: Stage): stage is { state: "done"; closed: { by: "user"; at: number; since: number } } {
  return stage.state === "done" && "at" in stage.closed && stage.closed.since !== undefined;
}

export function not_right(item: Item, words: string, now: number, request?: string): Item {
  const why = words.trim();
  const { needs: _, said = [], check = {}, ...rest } = item;
  if (request !== undefined && said.some((s) => s.request === request)) {
    return item;
  }
  refuse(item.stage.state !== "check" && item.stage.state !== "done" && "This is being worked on again, so there is nothing to check yet.");
  refuse(why === "" && "Say what isn't right.");
  return { ...rest, check, said: [...said, { why, at: now, ...(request === undefined ? {} : { request }) }].slice(-SAID_MOST), stage: { state: "doing", since: now } };
}

// what the user reads to judge it, on a card: what they said last on top
export function card_of({ check: { changed, where, look, untested } = {}, said = [], note }: Pick<Item, "check" | "said" | "note">): string | undefined {
  const last = said.at(-1)?.why;
  const parts = [
    ...(last === undefined ? [] : ["**You said.** " + (last.length > CARD_SAID ? last.slice(0, CARD_SAID).trimEnd() + "…" : last)]),
    ...(changed === undefined ? [note ?? ""] : [changed]),
    ...(where === undefined || look !== undefined ? [] : [where]),
    ...(untested === undefined ? [] : ["**Not tested.** " + untested]),
  ].filter((p) => p !== "");
  return parts.length === 0 ? undefined : parts.join("\n\n").slice(0, CARD_MOST);
}
