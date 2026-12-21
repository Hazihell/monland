# Glossary

- **Monhive**: the product. The CLI is `monhive`.
- **Mon**: one of your agents, with one chat that never ends. In code: an agent (`Agent`, `Team`).
- **Instructions for all mons**: the owner's one text that every mon's system prompt carries, not a submon's. In code: the rules (`Team.rules`, `/api/rules`, the settings tool's `rules`).
- **Submon**: a worker a mon starts for one task with its `subagent` tool. In code: a subagent, kept as a session (`Session`) that a holder runs.
- **Lead**: a submon started with the subagent and schedule tools of its own (the `subagent` tool's `subagents` option): it starts workers, submons whose results and its schedules each start its next run; its workers start none. In code: a session whose job has `lead`, and its workers' `parent`.
