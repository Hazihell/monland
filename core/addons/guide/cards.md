A card is what the user sees of an addon in the chat, for as long as its process runs.

```ts
import { hide, show, start, tell, type Call } from "./monland.ts";

start({
  tools: {
    pick: async ({ title }: { title: string }, call: Call) => {
      const key = crypto.randomUUID();
      await show(call, {
        key, title, waits: true,
        blocks: [
          { $: "text", text: "Which one?" },
          { $: "inputs", fields: [{ $: "choice", key: "size", label: "Size", options: ["S", "M", "L"], def: "M" }] },
          { $: "buttons", buttons: [{ action: "ok", label: "Pick", look: "main" }] },
        ],
      }, {
        pressed: async (action, values) => {
          await hide(key);
          await tell(call, "The user picked " + values.size + ".");
        },
      });
      return "The user has the card. End your turn: you are told what they pick.";
    },
  },
});
```

- `show` again with the same key changes the card, and keeps what it does unless you give that anew. A new question needs new action names: a second press on a button that keeps its name answers it too. `hide` takes it away. Both throw if Monland refuses.
- waits: true when it needs the user, who is notified. folded: true for one they may want but needn't see: a line with its title until they open it.
- Blocks: `text` in markdown; `progress` with `label`, `done`, `total`; `inputs`, whose fields are as settings (topic manifest); `buttons`, their `look` main, plain or danger. At most 10 cards of 64 KB in a chat.
- A press has the values of all the card's fields; a field left empty isn't in them.
- Cards go when the process ends, a reload in dev included. For one that still matters, keep what it needs in a file and show it again in `begin` (topic background).
- A live picture: a `live` block with `width`, `height` and `takes`, and beside `pressed`, `picture: async (n) => ({ type: "image/jpeg", data })`, called when someone looks and wants one newer than the last (the first at once), and `input: (inputs, n) => …`, what the user did on picture n. Give it a `screen` for a phone to fill its screen with it, with `fills: (size) => …` told the room it has. When a press brings that card, put the press, the third thing `pressed` is given, in its `screen`: the phone it was pressed on opens it at once. The topic protocol has the block's fields and the inputs.
