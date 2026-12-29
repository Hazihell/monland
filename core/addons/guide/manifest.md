`addon.json` (an unknown key is refused):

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
- `main` may be left out: then nothing runs, and there can be no tools, commands, app calls or `starts`.
- A tool's `input` is JSON Schema, an object. Monland checks a call's input by it; check yourself what plain types, enums and `required` don't say. `rerun`: true for one that only reads, which may run again after a crash or restart cut it. `timeout`: seconds, 600 if left out. `asks`: "password", "money" or "send" for one that does that: the user is asked before each run, so it can't be `rerun`. Always set it on such a tool, or ask yourself (topic secrets) where an "always" for a scope makes sense.
- Experimental, for a tool: `who`: ["mon"] or ["submon"] for one that only they have; both if left out. `always`: true for one that a submon has even when it is started without the mon's tools.
- Experimental: `replaces`, a list of names: tools of the submons' own, such as "WebSearch", that yours stand in for. Submons started from then on don't have them; one on Codex keeps its own.
- Experimental: `adopts`, the name of a table of Monland's own database that an earlier version kept what is now yours in. `hello` brings its rows (topic protocol).
- Every mon has each tool's `info` and `input` in its context on every turn: keep them short.
- `commands`: what a script may call, each with a `name`, `info` and `input` as a tool's, but each input a text, and none named `timeout`: `monland addon <id> <name> --<input> <text>`, or `@file` or `-` (stdin) in the text's place. They are no tools of a mon and in no mon's context. A script can call nothing of an addon that isn't here, and no one is asked before it runs, so keep out what needs the user's yes.
- `app`: its places in the app, and the address of its page (topic app).
- Experimental: `starts`, a field of yours in the submon tool, and the right to refuse a start (topic starts).
- Settings: `$` is text, number, toggle, choice (with `options`) or secret; `key`, `label`, and if wanted `info` and `def` (a secret has none).
