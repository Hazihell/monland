#!/bin/bash
# The test suite (`bun run test [path ...]`), in namespaces of its own: no
# network, so no real model is ever called (the fake models answer as the
# vendors' hosts), its own processes, ports, /etc/hosts and home, on a
# tmpfs gone with it, and no systemd, so submons' holders run
# detached.
set -eu
cd "$(dirname "$0")/.."
NS=(unshare --user --map-root-user --mount --net --pid --fork --mount-proc)
if [ "${MONLAND_TEST_DIR:-}" = "" ] || [ $$ != 1 ]; then
  "${NS[@]}" true 2> /dev/null || {
    echo "The suite runs in a user namespace of its own: this system refuses them to unprivileged users (on Ubuntu: sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0)." >&2
    exit 1
  }
  MONLAND_TEST_DIR=$(mktemp -d -t monland-test.XXXXXX)
  trap 'rmdir "$MONLAND_TEST_DIR"' EXIT
  export MONLAND_TEST_DIR MONLAND_TEST_BUN="${MONLAND_TEST_BUN:-$(bun -e "console.log(process.execPath)")}"
  export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
  "${NS[@]}" "$0" "$@"
  exit
fi

T=$MONLAND_TEST_DIR
mount -t tmpfs -o mode=700 tmpfs "$T"
ip link set lo up
# no process here has a number as low as those a test makes up
echo 300 > /proc/sys/kernel/ns_last_pid
HOSTS="api.anthropic.com claude.com platform.claude.com console.anthropic.com mcp-proxy.anthropic.com claude.ai api.openai.com auth.openai.com chatgpt.com"
# the fake push service, on an address outside the server's networks (TEST-NET-3)
PUSH=push.example.net
ip addr add 203.0.113.7/32 dev lo
printf '127.0.0.1 localhost %s\n203.0.113.7 %s\n' "$HOSTS" "$PUSH" > "$T/hosts"
mount --bind "$T/hosts" /etc/hosts

for dir in /var/spool/cron /etc/cron.d; do
  [ ! -d "$dir" ] || mount -t tmpfs tmpfs "$dir"
done

mkdir -p "$T/certs" "$T/bin" "$T/home" "$T/run" "$T/tmp"
(
  cd "$T/certs"
  openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 2 -subj "/CN=Monland tests" 2> /dev/null
  openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=fake" 2> /dev/null
  echo "subjectAltName=DNS:${HOSTS// /,DNS:},DNS:$PUSH" > san.ext
  openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile san.ext -out server.pem 2> /dev/null
)
ln -s "$MONLAND_TEST_BUN" "$T/bin/bun"
# the Claude Code the pinned Agent SDK was built for, as the one installed
PATH="$T/bin:$PATH" bun testing/fake/claude.ts "$PWD"/node_modules/@anthropic-ai/claude-agent-sdk-*/claude "$T/bin/claude" 7-1
[ -x "$T/bin/claude" ] || { echo "No Claude Code in node_modules: run bun install." >&2; exit 1; }
# its program is read here, outside any test's time limit: from a busy disk that takes over 10 s
cat "$PWD"/node_modules/@anthropic-ai/claude-agent-sdk-*/claude > /dev/null
# the caller's word to Claude Code to send less: the suite checks what it sends;
# the mark of the Monland command it's run from: a test that ends the unit of
# that mark would end the suite; it and the other marks of a mon's command, as
# `monland serve login` is refused in one; and the caller's CA for Codex, which Codex
# takes before the suite's own. And one time zone: `bun test` runs in UTC, what
# it starts would run in the computer's, and their days would change apart
unset DBUS_SESSION_BUS_ADDRESS MONLAND_HOLD MONLAND_MON MONLAND_SUBMON MONLAND_COMMAND CODEX_TOOL_CALL_ID CODEX_CA_CERTIFICATE DO_NOT_TRACK DISABLE_TELEMETRY DISABLE_ERROR_REPORTING
export TZ=UTC PATH="$T/bin:$PATH" HOME="$T/home" MONLAND_DIR="$T/home/.monland" XDG_RUNTIME_DIR="$T/run" XDG_CONFIG_HOME="$T/home/.config" XDG_DATA_HOME="$T/home/.local/share" XDG_CACHE_HOME="$T/home/.cache" NODE_EXTRA_CA_CERTS="$T/certs/ca.pem" TMPDIR="$T/tmp"

if [ ! -f ui/dist/files.ts ] || [ -n "$(find ui/src lib protocol ui/index.html vite.config.ts -newer ui/dist/files.ts -print -quit)" ]; then
  bun run ui > "$T/ui.log" 2>&1 || { cat "$T/ui.log"; exit 1; }
fi

bun testing/fake/server.ts "$T/certs" > "$T/fake.log" 2>&1 &
for _ in $(seq 100); do grep -q "fake up" "$T/fake.log" && break; sleep 0.05; done
grep -q "fake up" "$T/fake.log" || { cat "$T/fake.log"; exit 1; }

# as many tests at once as cores, at most 4 of a file's: each lifecycle
# test starts a server, holders and Claude Code, and more at once stretch
# every one of them toward the whole run's length
bun test --parallel=$(( ($(nproc) + 3) / 4 )) --max-concurrency 4 --timeout 30000 "${@:-testing/}"
