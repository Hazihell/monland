An extension is a git repo with an `extension.json`, whose `main` is a TypeScript or JavaScript file. Monland runs that file with its own Bun as a process on the server's computer, as the user, and starts it again whenever it ends. Commit the repo, then install it by its full path; after a change, commit and update. `log` shows what it wrote to stderr and what Monland refused.

`extension.json` (an unknown key is refused):

```json
{
  "protocol": 1,
  "id": "greeter",
  "name": "Greeter",
  "about": "Says hello.",
  "main": "main.ts",
  "tools": [
    {
      "name": "greet",
      "info": "Greet someone. What the model reads to know when and how to call it.",
      "input": { "type": "object", "properties": { "who": { "type": "string" } }, "required": ["who"] },
      "rerun": true
    }
  ],
  "settings": [{ "$": "text", "key": "word", "label": "Greeting", "def": "Hello" }]
}
```

- id: lowercase letters, digits and dashes. Its tools are named `<id>__<name>`.
- `main` may be left out: then nothing runs, and there can be no tools.
- A tool's `input` is JSON Schema, an object. Monland checks a call's input by it; check yourself what plain types, enums and `required` don't say. `rerun`: true for one that only reads, which may run again after a crash or restart cut it. `timeout`: seconds, 600 if left out. `asks`: "password", "money" or "send" for one that does that: the user is asked before each run, so it can't be `rerun`. Always set it on such a tool, or ask yourself (`ask`) where an "always" for a scope makes sense.
- Settings: `$` is text, number, toggle, choice (with `options`) or secret; `key`, `label`, and if wanted `info` and `def` (a secret has none).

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

- `hello { protocol, data, settings, saved, user }`: first. data is your own folder, where you start; keep your files there. What is large or changes all the time goes in `nobackup/` in it, which Monland's update leaves out of its backup. saved: the names of the secrets you keep. user: `{ languages, zone }`, the user's languages, the best first (none if not known), and time zone, by the device they last opened Monland on.
- `settings { settings, saved, user }`: the user changed them, removed a saved secret, or has another language or time zone.
- `call { id, tool, input, mon, submon?, folders }`, answered with `result`; folders: the mon's own on this computer, its scratch folder, which its submons share, and the files of its chat; `cancel { id }`: that call is off.
- `act { card, action, values }`: a button on a card was pressed. `next { card }`: someone waits for its live picture, newer than the last you sent: send one `frame` as soon as there is one. `input { card, n, inputs }`: what the user did on frame n, in order; drop it if the page has moved since.
- `answer { id, ok, value?, why? }`: to a request of yours.
- `ping`, `stop { why }`: you have 5 seconds.

You send:

- `ready`, once you take calls (within 30 seconds). `pong`.
- `notice { text }`: a line for the user under your name in Settings, such as what is missing on their computer; null takes it away.
- `result { id, out: { text, fail, imgs?: [{ type, data }] } }`, data in base64.
- Requests, each with an `id` of your own, which the `answer` has (a wrong one gets ok: false and why; a wrong line without an id is only in the log):
  - `tell { id, mon, submon?, text }`: a message to a mon, which starts its turn. At most 30 an hour. A call says which mon it is from.
  - `card { id, mon, card }`: show a card in the mon's chat, or change the one with its key. `uncard { id, card }`: take it away. Your cards go when your process ends: show them again after `hello` if they still matter.
  - `ask { id, mon, call?, for, text, scope }`: ask the user before you do anything with a password, money, or that sends something, if the tool didn't ask already. ok is the user's yes. scope: what an "always" would hold for, such as a site. call: the call it is for, if any: the question ends with it, and its timeout stands still meanwhile.
  - `save { id, name, value, guarded }`: keep a secret, encrypted. `read { id, name, mon, call?, why }`: get it back as `value`; a guarded one asks the user first: keep passwords guarded. `forget { id, name }`.
- `frame { card, n, type, data }`: a card's live picture (image/jpeg, image/png or image/webp, in base64), n one more each time. One for each `next`, the first at once.

A card: `{ key, title, waits?, folded?, blocks }`; waits: true when it needs the user, who is notified; folded: true for one the user may want but needn't see, which is a line with its title until they open it, and asks for its live picture only then. At most 10 cards of 64 KB in a chat. Its blocks:

- `{ $: "text", text }` in markdown; `{ $: "progress", label, done, total }`
- `{ $: "inputs", fields }`, as settings; `{ $: "buttons", buttons: [{ action, label, look: "main" | "plain" | "danger" }] }`
- `{ $: "live", width, height, takes: ["tap", "drag", "scroll", "text", "key"], spots?, run? }`: places in it, and in `input`, are fractions from 0 to 1. spots: its own text fields, `{ key, kind, label, x, y, w, h, focused?, fill? }`; fill: what a password manager may put there, as HTML's autocomplete names it: "username", "current-password", "new-password" or "one-time-code". An input is `{ $: "tap", x, y, spot?, run? }`, `{ $: "drag", at: "down" | "move" | "up", x, y }`, `{ $: "scroll", x, y, dx, dy }`, `{ $: "text", text, spot?, run? }` or `{ $: "key", key, spot?, run? }`. spot: the field the user is in. run: a new one each time the user goes to a field by themself. The first input of a run is for its spot; what follows in it is for wherever the page's focus went from there, as when a page goes from box to box of a code. The picture's run is the last one the extension had as it read `focused`: none once that run's field couldn't be reached, when what is typed goes nowhere until the user goes to a field. Without it, an answer that comes late can't be told from a new one, and the user's keyboard stays where it is. A key is named as in the web's KeyboardEvent, and "Shift+Tab" is a key of its own: Tab goes to the page, and leaves the picture after as many in a row as it has fields. A scroll's dx and dy are fractions of the picture too, down and right positive.
