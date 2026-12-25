Ask the user where it should live:

- Only here: commit, then `install` with the folder's path as `url`. The folder stays its repo, so don't delete it.
- Their own GitHub repo: ask if private or public. Commit, then `gh repo create NAME --private --source=. --push` (or `--public`) in the folder, and `install` with the repo's URL; the user is asked to agree to an install from elsewhere. Before a public one, look through all its commits for secrets, personal data and paths of their computer. If `gh` isn't signed in, the user does `gh auth login` first.

An install takes the newest commit, never uncommitted files: `check` lists those. It ends dev, and the settings, saved secrets and data stay.

Later changes: `dev` on the folder, commit (and push), then `update`.
