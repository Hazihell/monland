Places of its own in Monland, drawn by your React components. Experimental: they may still change, so ask before you build on them. `new` with `app` true makes a menu row and a page that work.

In `addon.json`:

```json
"app": {
  "experimental": true,
  "file": "app.tsx",
  "places": ["menu", "page"],
  "address": "herons",
  "calls": [{ "name": "count", "info": "How many herons were seen.", "input": { "type": "object" }, "rerun": true }]
}
```

`app.tsx` exports one component per place:

```tsx
import { useEffect, useState } from "react";
import type { Piece } from "./monland.ts";

function useCount(monland: Piece["monland"]): string {
  const [count, setCount] = useState("–");
  useEffect(() => void monland.call("count").then(setCount, () => {}), [monland]);
  return count;
}

export function Menu({ monland }: Piece) {
  return <div className="flex justify-between">Herons <span className="text-muted-foreground tabular-nums">{useCount(monland)}</span></div>;
}

export function Page({ monland }: Piece) {
  return <p className="text-4xl font-bold">{useCount(monland)}</p>;
}
```

The places, and the component of each:

- menu, `Menu`: a row below "Its look" in every mon's menu on a phone, and in the panel beside the chat on a wide screen. With a page, the whole row opens it, so nothing in the row can be pressed. An icon is an `<svg className="size-5">` with `stroke="currentColor"`, then a `gap-(--row-gap)`.
- page, `Page`: at `/m/<mon>/addon/<id>`, and with an `address` at `/m/<mon>/<address>`. All below it is yours too: `path` has what follows, such as "/3" or "?all=1#5", and "" for the page itself. Each path loads again, can be linked to, and takes part in back and forward. An address is one word, for one addon at a time: an addon that claims one which another that is on has is refused, saying whose it is. Monland's own words, such as memory, can't be claimed, and a later version may take one more, any you claimed too, for a page of its own: the addon then has to claim another.
- head, `Head`: what stands beside the back button over the page: an `<h1>`, then buttons if any. Without it, the addon's name. It is given the page's `path`.
- lead, `Lead`, and foot, `Foot`: what stays over and under the page while it scrolls, such as a line on what it is for, and the buttons that answer what it shows. Give null for none. They are given the page's `path`. The four are drawn apart: what they share goes in a variable of the module, read with `useSyncExternalStore`.
- beside, `beside`: for a page that is a list with a page for each item. No component but `(path) => string | null`: the path of the list the page at `path` is opened from, that same `path` for a list, null for a page that stands alone. Where there is room, the list then stays at the left with its own head and lead, as the user left it, and the page chosen from it opens at the right, each in the place of the one before. The list is given `open`, the path of the page beside it, to mark its row. Elsewhere nothing changes: one page at a time. What the list shows goes in the paths, such as `/3?done=1` for one opened from `?done=1`.
- panel, `Panel`: a part of the panel beside the chat, on a wide screen only, under the addon's name, which opens its page. The menu row isn't in the panel then.
- submon, `Submon`: a part of each submon's page, over its log; `submon` is its id. Give null when there is nothing to say.
- card, `Card`: in the chat, in place of a link to the page that a mon wrote on a line of its own, such as `[The first heron](/m/<mon>/herons/1)`; `path` says which. It is the link while the card isn't there: for null, before it is loaded, when it crashed, and with the addon off. A link the user may be looking at further up in the chat stays one until they are back at its end or scroll to it anew, so nothing they read moves. In the middle of a sentence it stays a link. The card itself isn't one: give it a button that calls `go(path)`. So tell the mons, in what your tool answers, which link to write. A long chat draws only the cards near what is in view, each anew as the user scrolls back to it: draw it from `state`, so it says how things stand now, with no call, and give a picture its height, so the chat stays still as it loads.
- settings, `Settings`: a screen at `/settings/addon/<id>`, opened from the addon's row in Settings, with paths as the page has them. For what the settings in `addon.json` can't say. It belongs to no mon: `monland.mon` is the one whose chat was open last.
- settings-head, `SettingsHead`, and settings-foot, `SettingsFoot`: what a head and a foot are to the page, for the settings screen. Without the first, the addon's name.

Also in `app`, all left out if not wanted:

- `icon`: the `d` of the `<path>` of an icon, filled, drawn in a square of 256 by 256. It stands on links to your page, in the chat and the chat box.
- `top`: true for a menu row among Monland's own places, after Running, not among the addons'. The panel's part then stands first, and its name is no link.
- `needs`: true when `?needs=1` of your page shows what waits on the user in that mon, with `<monland.Waits />` for what isn't yours. The count beside a mon's name opens it then, not Monland's "Waiting on you". In the panel, `go("?needs=1", { replace: true })` and `go("", { replace: true })` change what the panel shows and leave the chat open.
- `labels`: the name of one of your `calls`, with `rerun`, that says what a link to your page is called now, as an item's title changes after a mon wrote the link. It gets `{ paths: ["/3", "#5"] }`, up to 200 at once, and answers JSON by path: `{ "/3": { "label": "Heron", "mark": "#3" } }`; mark: a short text that stands grey before it, such as its number. Leave out a path that leads to nothing. The link then shows that, whatever the mon wrote, which stays for one left out, before the answer is there and with the addon off. It is asked again when you put a new state for that mon, and as links come into view. A name that comes while the user reads further up in the chat waits, so nothing they read moves.

What each is given:

- `state`: what your program last put for this mon with `put` (topic put), null for nothing. It comes with the chat and changes by itself, so a list or a count needs no call and is there at once, also while your program is down. On a submon's page it is that submon's. A card for a mon whose chat isn't the one open has null.
- `path`, and `submon` on a submon's page.
- `waits`: how many things wait on the user in this mon, yours and all others, but for those they answered and for checks.
- `open`, for a list only: the path of the page beside it (place beside).
- `visit`, for the page only: `{ no, back, fresh }`. no: which time in a row the page is arrived at: a link to where it is already adds one. back: this time by the browser's back or forward, so a page that jumps to what its address names can stay where it was. fresh: false while `state` may be older than what the server has.
- `monland.mon`: `{ id, name }`.
- `monland.call(name, input)` runs the function of that name in `start`'s `tools` and gives its text, or throws its error. Only the `calls` in `addon.json` can be called, each within 60 seconds. `rerun`: true for one that only reads. `press`: true for one that only the user may run (below).
- `monland.go(path, { replace, back })` opens a path of your page, or of your settings screen from there: `go("/3")`, `go("?all=1", { replace: true })`, `go("")`. replace: back skips the one left. back: goes back to where the user came from, and to the path only if they came from nowhere, such as after removing what the page shows.
- `monland.add({ path, label, name, answer })` puts a link to a path of your page in the chat box and opens the chat, for the user to send with their words. name: what stands before the label in the link, such as "Bird 3"; answer: words that go after what is typed there.
- `monland.view(picture)` opens an `<img>` of yours over the whole screen, as a picture in the chat; give the image `data-picture`. `monland.note(text)` shows the user a line that goes by itself, such as why a call failed.
- `<monland.Waits />` draws what waits on the user in this mon, but for your own waits, as "Waiting on you" does. Nothing if there is nothing.
- `<monland.Answers wait={key} />` draws the answers of a wait of yours (topic put), as "Waiting on you" does: the ready ones, the user's own words, and how it stands, such as "Sent 19:42". Monland keeps what is marked, and shows the bar with Send at the foot of your page or of the panel. Once the wait is gone, or is a check, it stays as it was until the page is left. Nothing for a wait that takes no answer, one that always was a check, or a key you never put.
- `<monland.Switch />` draws the addon's icon and name, where it comes from, and the switch that turns it off, for the top of your settings screen. Off, Monland shows it there itself.
- `<monland.Face submon={id} size={32} />` draws the face of a submon of this mon, with the ring that turns while it runs, such as beside what you keep of one you gave a link (topic starts). size: in pixels.
- `monland.open(to)` opens a mon's chat, or with `submon` that submon. to: `{ mon, submon }`, ids, such as one of what `usage()` gives (topic background). It throws at what is no id. One archived meanwhile opens too, and says that it is.
- `<monland.Markdown text={…} />` draws markdown as the chat does; `line`: one line of it, with no paragraphs.

A page with a page for each item, its title over it, and a card for the chat:

```tsx
import type { Piece } from "./monland.ts";

type Bird = { id: number; name: string };

const birds = (state: unknown) => (state ?? []) as Bird[];
const at = ({ state, path }: Piece) => birds(state).find((b) => "/" + b.id === path);

export function Head(piece: Piece) {
  return <h1>{at(piece)?.name ?? "Birds"}</h1>;
}

export function Page(piece: Piece) {
  const { monland, state, path } = piece;
  return path === "" ? <ul>{birds(state).map((b) => <li key={b.id}><button onClick={() => monland.go("/" + b.id)}>{b.name}</button></li>)}</ul> : <p>{at(piece)?.name ?? "This bird is gone."}</p>;
}

export function Card(piece: Piece) {
  const bird = at(piece);
  return bird === undefined ? null : <div className="flex items-center justify-between rounded-3xl border border-border bg-card p-4">{bird.name}<button onClick={() => piece.monland.go(piece.path)}>Open</button></div>;
}
```

Call `open`, `go` and `add` only from the user's press, never by themselves. One exception: `go` with `replace`, as a page opens at an address that another path of yours stands for. In a preview they do nothing.

A call for the user's press, such as an approval: `"press": true` in its `calls`. It runs only when the user themself pressed or clicked in your part of the app, or pressed Done on a wait of yours (topic put). A mon, a submon, a tool, a script and `monland.call` with no press are refused, and so is a press on another addon's part. One press is for one call, the first, made at once: `onClick={() => monland.call("keep", { id })}`, with nothing awaited before. Use a real button, also in a dialog: the keyboard on a row of a menu, a select or a switch isn't heard as a press, nor is a press on what is no button, link, label or field and has no such `role`, or on anything inside a closed shadow root. A press on what came, moved under the finger or was uncovered less than 0.6 seconds before is refused, as it was meant for what stood there. A second press at once is refused too, when its input is another or the first pressed something else. Enter or Space counts only where the focus has been for 0.6 seconds, or where the user's own key or press took it, and the letters of a user who types on start the 0.6 seconds again. When the user was writing in the chat, another field of Monland's own or another addon, Enter and Space count in yours only once the user went there by their own click, tap or Tab, also after the browser's Back to a page of yours. So don't take the focus from a field the user may be typing in. Whatever such a call fails with, Monland tells the user, and `call` throws it: you have nothing to do. But Monland can't tell what the words beside a button mean. A button that stays while those words change is the same button to it. One drawn anew is a new button each time, so on a page that rebuilds its buttons a press within 0.6 seconds of that is refused. So where a page shows one question after the other, or rebuilds its buttons, name on the button itself, or on the label of a tick box, what a press on it does, and to which version: `<button data-press={"pay/" + id + "/" + version}>`. A press less than 0.6 seconds after that name changed is refused, and a button drawn anew in its place under the same name takes a press at once. So each step, row and button needs a name of its own; a React `key`, or a `data-press` on what is around the button, is no name for it. The function can answer `{ text, say }`: say goes to the mon as the user's own message, once what they pressed for is kept. Show what a press will do where it is pressed, and take the id of the very version shown as input, so that what is approved is what was read. What it can't stop is what acts as the user: a harmful addon, whose code runs in the app's page and on the server's computer, and a mon with a shell there or with a browser the user is signed in to.

- A row is drawn each time the menu opens, so give what isn't there yet its place, or the menu jumps. Ask again and again only while it is in view and `document.visibilityState` is "visible".
- Looks: Tailwind's classes, written whole in the code, with Monland's colors: `background`, `foreground`, `muted`, `muted-foreground`, `primary`, `destructive`, `success`, `border`, `act-ink` for words and icons that want the user, and `dim` for lines as strong as an empty tick box's. They follow light and dark by themselves. A line is `border border-border`: `border` alone is black or white. They work only inside your piece and in what its Base UI parts pop up.
- `react`, `cn`, `class-variance-authority` and each part of Base UI (`@base-ui/react/progress`) are Monland's own, with no package to add. Other packages are built in. One file comes out of it, so no `.css` or picture can be imported: put a picture in as an `<svg>`.
- It runs in the app's page, with the user's sign-in, and is no sandbox. One that crashes disappears alone; one that never ends a loop freezes the page until the user opens `/settings` and turns it off.
