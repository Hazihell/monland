import { MON_ID, SUBMON_ID } from "./ids.ts";
import { spans_text, type Span } from "./md.ts";
import { media_kind, store_file } from "./media.ts";

// a thing the user put in a message, which its text has as a link:
//   picture  ![shot.png](/media/nova/0123456789abcdef.png)
//   file     [plan.pdf](/media/nova/0123456789abcdef.pdf)
//   link     [Bird 2: Kingfisher](/m/nova/birds/2), an addon's page
//   mon      [@Nova](/m/nova)
//   submon   [review-2](/m/nova/s/01234567)
//   skill    [/review-page](/skill/review-page)
export type Chip = { $: "picture" | "file" | "link" | "mon" | "submon" | "skill"; label: string; to: string };

const MON    = new RegExp("^/m/" + MON_ID + "$");
const SUBMON = new RegExp("^/m/" + MON_ID + "/s/" + SUBMON_ID + "$");
const PAGE   = new RegExp("^/m/" + MON_ID + "/(?!s/)");
const SKILL  = /^\/skill\/[a-z0-9-]{1,64}$/;

// null: a link as any other, such as one typed by hand, with words or a title of its own
export function chip_of(s: Span): Chip | null {
  if ((s.$ !== "Link" && s.$ !== "Pict") || s.t !== "") {
    return null;
  }
  const to = s.k;
  const text = s.$ === "Pict" ? s.x : spans_text(s.x);
  const label = (text === to ? "" : text.trim()) || (to.split("/").pop() ?? "");
  if (store_file(to)) {
    return { $: "file", label, to };
  }
  if (s.$ === "Pict") {
    return media_kind(to) === "image" ? { $: "picture", label, to } : null;
  }
  if (MON.test(to)) {
    return /^@./.test(label) ? { $: "mon", label: label.slice(1), to } : null;
  }
  if (SUBMON.test(to)) {
    return /^\S+$/.test(label) ? { $: "submon", label, to } : null;
  }
  if (SKILL.test(to)) {
    return "/skill" + label === to ? { $: "skill", label: label.slice(1), to } : null;
  }
  return PAGE.test(to) ? { $: "link", label, to } : null;
}
