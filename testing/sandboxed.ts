// loaded before any test file (bunfig.toml)
if (process.env.MONLAND_TEST_DIR === undefined) {
  console.error("Not run: `bun test` alone would use this computer's network, processes and systemd. Run `bun run test [path ...]`.");
  process.exit(1);
}
