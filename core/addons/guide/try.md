`dev` runs a copy of the folder's files as they are, uncommitted ones too, in the user's own Monland, and again within a second of each save. Files git ignores aren't in it, as they won't be in an install. A file your code writes into the folder counts as a save, so it reloads without end: write to the working directory.

- What doesn't run doesn't replace what does. With a wrong `addon.json`, or a `main.ts` or `app.tsx` that doesn't build, the version before isn't touched; one that crashes as it starts, or isn't ready in 10 seconds, makes way for the version before, started again. `check` says which it is, and why.
- `check` takes what is saved now, so call it right after an edit. With `tool` and `input` it also runs that tool, as you: use it for a tool you don't have yet, as new ones are yours from your next turn. What it does is real: a tool that sends, sends.
- Each reload ends the process: its calls fail, and its cards go.
- It has the installed addon's settings, saved secrets and data, for real; a new addon's stay with it once it is installed. Try a change that could spoil the data on a copy of it.
- The installed version is set aside meanwhile. `install` or `update` brings an installed one back and ends dev, `update` the commit it had if its repo can't be reached; `remove` ends it too, and never touches the folder. `off` pauses it. A restart of Monland doesn't end it.
- `log` has what it wrote, and what Monland refused.

Screenshots: `check` ends with a link to a page with the addon's cards in your chat and its settings, as the user sees them. It needs no sign-in, and its buttons do nothing. Run a tool that shows a card first, then open the link in your browser at 390 px wide and at 1440 px, take a picture of each, and look at them: words cut off, a title that says little, too many fields. Show them to the user when it helps. A live picture isn't drawn there.

With an `app`, the page also has its places (topic app), drawn with what it put for you. Only calls marked `rerun` are answered there. A piece that crashes says so in its place, and the browser's console says why: nothing else can tell you, as it builds.
