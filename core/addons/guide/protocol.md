What `monland.ts` does for you, for an addon without it, in any way you like. The topic manifest has `addon.json`; its `main` is run with Monland's own Bun.

`main.ts`: one JSON message a line, Monland's on stdin, yours on stdout. Never print anything else to stdout; use console.error. End when stdin ends.

```ts
const send = (msg: object) => process.stdout.write(JSON.stringify(msg) + "\n");
let settings: Record<string, unknown> = {};

for await (const line of console) {
  const msg = JSON.parse(line);
  if (msg.$ === "hello" || msg.$ === "settings") settings = msg.settings;
  if (msg.$ === "hello") send({ $: "ready" });
  if (msg.$ === "ping") send({ $: "pong" });
  if (msg.$ === "stop") process.exit(0);
  if (msg.$ === "call") send({ $: "result", id: msg.id, out: { text: settings.word + ", " + msg.input.who + "!", fail: false } });
}
```

Answer `ping` while a call works: don't await a long call in that loop.

Monland sends (ignore what you don't know):

- `hello { protocol, data, settings, saved, user, old? }`: first. data is your own folder, where you start; keep your files there. What is large or changes all the time goes in `nobackup/` in it, which Monland's update leaves out of its backup. saved: the names of the secrets you keep. user: `{ languages, zone }`, the user's languages, the best first (none if not known), and time zone, by the device they last opened Monland on. old, only for an addon that `adopts` a table: its rows, each `{ mon, submon?, row }`, those of a mon or submon that is gone left out. They come once, and again at the next start if you ended before `ready`, or if an earlier Monland changed them since. So keep them before you say `ready`, and so that the same row twice is kept once.
- `settings { settings, saved, user }`: the user changed them, removed a saved secret, or has another language or time zone.
- `call { id, tool, input, mon, submon?, folders, until? }`, answered with `result`; tool: a command's or an app call's name too; until: only for those two, the time to answer it by, in ms since 1970; folders: the mon's own on this computer, its scratch folder, which its submons share, and the files of its chat; `cancel { id }`: that call is off.
- `act { card, action, values, press? }`: a button on a card was pressed; press is an id of this one press, for `screen`. `next { card }`: someone waits for its live picture, newer than the last you sent: send one `frame` as soon as there is one. `input { card, n, inputs }`: what the user did on frame n, in order; drop it if the page has moved since. `size { card, size: { width, height } }`: a phone fills its screen with the live picture and has this much room for it, so draw it in that shape; size null: no longer.
- `answer { id, ok, value?, uses?, runs?, why? }`: to a request of yours.
- `mons { mons }`: once you are ready, and as they change: each mon and its submons (topic put). Experimental.
- `link { id, mon, by, starts }`, answered with `linked`; `run { submon, key, run, at, status, result?, why? }`: for an addon whose `addon.json` has `starts` (topic starts). Experimental.
- `ping`, `stop { why }`: you have 5 seconds.

You send:

- `ready`, once you take calls (within 30 seconds). `pong`.
- `notice { text }`: a line for the user under your name in Settings, such as what is missing on their computer; null takes it away.
- `result { id, out: { text, fail, imgs?: [{ type, data }], exit?, say? } }`, data in base64; say: from an app call for the user's press, what goes to the mon as their message; exit: for a command that failed, 10 to 99, or 3 if its time was over.
- `linked { id, out }`: out is `{ links: [{ key, label, mark?, text? }] }`, one for each of the starts and in their order, `{ no }`, or null when you can't say. Experimental.
- Requests, each with an `id` of your own, which the `answer` has (a wrong one gets ok: false and why; a wrong line without an id is only in the log):
  - `tell { id, mon, submon?, text }`: a message to a mon, which starts its turn. At most 30 an hour. A call says which mon it is from.
  - `card { id, mon, card }`: show a card in the mon's chat, or change the one with its key. `uncard { id, card, why? }`: take it away; why: a line for the user who has it open on a phone's whole screen, none when they ended it. Your cards go when your process ends: show them again after `hello` if they still matter, with the keys they had: a phone that had one open opens it again.
  - `put { id, mon, submon?, state?, waits?, text? }`: what your places draw, what waits on the user and what the mon is told (topic put). Experimental.
  - `ask { id, mon, call?, for, text, scope }`: ask the user before you do anything with a password, money, or that sends something, if the tool didn't ask already. ok is the user's yes. scope: what an "always" would hold for, such as a site. call: the call it is for, if any: the question ends with it, and its timeout stands still meanwhile.
  - `save { id, name, value, guarded }`: keep a secret, encrypted. `read { id, name, mon, call?, why }`: get it back as `value`; a guarded one asks the user first: keep passwords guarded. `forget { id, name }`.
  - `usage { id }`: what each mon and submon uses now, as `uses` (topic background has its fields); null where the computer can't tell.
  - `file { id, link }`: where the file of a `/media/` link is on this computer, as `value`, left out if there is none. Experimental.
  - `runs { id, since }`: each start and end since then of the runs of the submons you gave a link, as `runs` (topic starts). Experimental.
- `frame { card, n, type, data }`: a card's live picture (image/jpeg, image/png or image/webp, in base64), n one more each time. One for each `next`, the first at once.

A card: `{ key, title, waits?, folded?, blocks }`; waits: true when it needs the user, who is notified; folded: true for one the user may want but needn't see, which is a line with its title until they open it, and asks for its live picture only then. At most 10 cards of 64 KB in a chat. Its blocks:

- `{ $: "text", text }` in markdown; `{ $: "progress", label, done, total }`
- `{ $: "inputs", fields }`, as settings; `{ $: "buttons", buttons: [{ action, label, look: "main" | "plain" | "danger" }] }`
- `{ $: "live", width, height, takes: ["tap", "drag", "scroll", "text", "key"], spots?, run?, note?, screen? }`: places in it, and in `input`, are fractions from 0 to 1. spots: its own text fields, `{ key, kind, label, x, y, w, h, focused?, fill? }`; fill: what a password manager may put there, as HTML's autocomplete names it: "username", "current-password", "new-password" or "one-time-code". An input is `{ $: "tap", x, y, spot?, run? }`, `{ $: "drag", at: "down" | "move" | "up", x, y, touch? }`, `{ $: "scroll", x, y, dx, dy }`, `{ $: "text", text, spot?, run? }` or `{ $: "key", key, spot?, run? }`. spot: the field the user is in. run: a new one each time the user goes to a field by themself. The first input of a run is for its spot; what follows in it is for wherever the page's focus went from there, as when a page goes from box to box of a code. The picture's run is the last one the addon had as it read `focused`: none once that run's field couldn't be reached, when what is typed goes nowhere until the user goes to a field. Without it, an answer that comes late can't be told from a new one, and the user's keyboard stays where it is. A key is named as in the web's KeyboardEvent, and "Shift+Tab" is a key of its own: Tab goes to the page, and leaves the picture after as many in a row as it has fields. A scroll's dx and dy are fractions of the picture too, down and right positive. A finger that moves up or down first is a scroll where the picture takes one. One that moves sideways first is a drag, with touch: true on its down: only the addon knows whether that drags something or should scroll. note: a line shown over the picture, at the field the user is in if there is one, such as why what they type doesn't arrive. screen: `{ place, done, press?, part? }`: on a phone the card is only who needs the user, place, its texts and Open, which brings up a sheet over the chat with the picture in it, and from there the whole screen; a card that doesn't wait goes to the whole screen at once. A bar over the picture has place, such as the host of the page it shows (its end stays in view when it is long), and Done, which presses the button whose action is done. The card's other blocks but its first text stand over and under the picture. part: `{ n, x, y, w, h }`: what of the picture needs the user: the sheet shows only that, as wide as the phone. n: another one when it is something else, which the sheet then goes to, though the user has moved the picture. press: the one that `act` came with, when the user pressed a button to get this card: the phone they pressed it on opens it at once.
