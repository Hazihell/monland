Most addons need no package: they run on Bun, with its own fetch, SQLite, shell and file calls, and Node's modules.

In the folder, `BUN_BE_BUN=1 monland add NAME` adds one (Monland's program is a whole Bun). Commit `package.json` and `bun.lock`: an install gets those versions.

Type checks: `BUN_BE_BUN=1 monland add -d typescript @types/bun`, and in `tsconfig.json` `"types": ["bun"]`. From then on `check` has them too. For an `app.tsx`, add `@types/react`, and `@base-ui/react` if it uses it.
