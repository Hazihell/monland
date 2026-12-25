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
- A tool's `input` is JSON Schema, an object. Monland checks a call's input by it; check yourself what plain types, enums and `required` don't say. `rerun`: true for one that only reads, which may run again after a crash or restart cut it. `timeout`: seconds, 600 if left out. `asks`: "password", "money" or "send" for one that does that: the user is asked before each run, so it can't be `rerun`. Always set it on such a tool, or ask yourself (topic secrets) where an "always" for a scope makes sense.
- Every mon has each tool's `info` and `input` in its context on every turn: keep them short.
- Settings: `$` is text, number, toggle, choice (with `options`) or secret; `key`, `label`, and if wanted `info` and `def` (a secret has none).
