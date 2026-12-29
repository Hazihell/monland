An addon is a git repo with an `addon.json` (what it is) and a `main.ts` (what it does), which Monland runs as a process on the server's computer, as the user. It is no sandbox: it can do what the user can.

1. Ask. Before you write anything, tell the user in a few lines what they will see (tools you get, cards, places in the app, settings) and what it will access (files, sites, accounts, secrets). Wait for their yes.
2. Build. `new` with `folder`, in the work folder of the server's computer; the folder's name is the addon's id. What it makes works as it is: a tool, a setting, and `monland.ts`, the library that talks to Monland, so `main.ts` has only the feature. With `app` true it also has a row in the mon menu and a page.
3. Try. `dev` with that `folder` runs it live in the user's Monland, and again at each save. After each change, `check` it, with `tool` and `input` to run a tool of it too. Topic try.
4. Keep. Once the user is happy with it, ask where it should live, and install it from there. Topic keep.

To change one that is installed, `dev` on a clone of its repo, then keep it the same way.

Read a topic when you need it:

- manifest: `addon.json`: tools, their input, commands for scripts, settings.
- tools: a tool's or a command's code: its input, the calling mon, pictures, being stopped, settings.
- cards: something on screen in the chat, with fields, buttons or a live picture.
- app: places of its own in the app, in React: a page with addresses, a row in the menu, a part beside the chat, a card for a link, a settings screen. Experimental.
- put: what those places draw, what waits on the user, and a text a mon is told, kept by mon and submon. Experimental.
- starts: a field of yours in the submon tool, a say in each submon that starts, and word of its runs. Experimental.
- secrets: passwords, money, sending things: asking the user, and keeping a secret.
- background: work of its own, messages to a mon, files it keeps, starting and stopping.
- try: dev, check and screenshots.
- keep: install, the user's own GitHub repo, updates.
- packages: npm packages and type checks.
- protocol: the raw messages, for an addon without `monland.ts`.
