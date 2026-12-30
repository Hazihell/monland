#!/bin/bash
set -eu
R=/rig
B=http://127.0.0.1:8788
HOSTS="api.anthropic.com claude.com platform.claude.com console.anthropic.com mcp-proxy.anthropic.com claude.ai api.openai.com auth.openai.com chatgpt.com"
mkdir -p $R/logs
up() { for _ in $(seq 300); do grep -q "$2" "$R/logs/$1" 2> /dev/null && return; sleep 0.2; done; echo "$1: no \"$2\" in 60 s"; tail -20 "$R/logs/$1"; exit 1; }

for lock in $(cd /src && ls bun.lock addons/*/bun.lock); do
  cmp -s /src/$lock /deps/$lock || { echo "$lock changed since the image was built: build it again"; exit 1; }
done
rm -rf /app && mkdir /app
tar -C /src --exclude=node_modules --exclude=./.git -cf - . | tar -C /app -xf -
ln -s /deps/node_modules /app/node_modules
for own in /deps/addons/*/node_modules; do ln -s "$own" "/app${own#/deps}"; done
(cd /app && bun run ui > $R/logs/ui.log 2>&1)

SAN="subjectAltName=DNS:${HOSTS// /,DNS:}"
if ! grep -qxsF "$SAN" $R/certs/san.ext; then
  rm -rf $R/certs && mkdir -p $R/certs && cd $R/certs
  openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 365 -subj "/CN=Monland test rig" 2> /dev/null
  openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=fake" 2> /dev/null
  echo "$SAN" > san.ext
  openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 365 -extfile san.ext -out server.pem 2> /dev/null
  cd /
fi
grep -qxF "127.0.0.1 $HOSTS" /etc/hosts || echo "127.0.0.1 $HOSTS" >> /etc/hosts

bun /app/testing/fake/claude.ts /deps/node_modules/@anthropic-ai/claude-agent-sdk-*/claude /usr/local/bin/claude 7-1
setsid bun /app/testing/fake/server.ts $R/certs > $R/logs/fake.log 2>&1 &
up fake.log "fake up"

if [ ! -f ~/.monland/config.json ]; then
  mkdir -p ~/.monland ~/.claude
  echo '{ "vendors": "claude-sub,claude-api,openai-sub,openai-api", "default_model": "claude-sub:latest-sonnet:low:slow", "summary_model": "claude-sub:latest-haiku:low:slow" }' > ~/.monland/config.json
  echo '{ "anthropic": "sk-ant-api03-rig-fake-key", "openai": "sk-proj-rig-fake-key" }' > ~/.monland/keys.json
  echo '{"claudeAiOauth":{"accessToken":"sk-ant-oat01-rig-fake","refreshToken":"sk-ant-ort01-rig-fake","expiresAt":4102444800000,"scopes":["user:inference","user:profile","user:sessions:claude_code","user:mcp_servers"],"subscriptionType":"max"}}' > ~/.claude/.credentials.json
  monland serve chatgpt login > $R/logs/chatgpt-login.log
fi

setsid monland serve 8788 > $R/logs/serve.log 2>&1 &
up serve.log "^monland: serving"

mkdir -p $R/box/.config/monland $R/box/work
[ -f $R/box/.config/monland/device.json ] || echo '{ "name": "box", "work": "/rig/box/work" }' > $R/box/.config/monland/device.json
HOME=$R/box MONLAND_DIR=$R/box/.monland setsid monland device $B > $R/logs/device.log 2>&1 &
up device.log "auth?t=\|^monland device"
if grep -q "auth?t=" $R/logs/device.log; then
  code=$(monland serve login | grep -o '[0-9]\{6\}' | head -1)
  curl -s -o /dev/null -c $R/jar --data-urlencode "code=$code" $B/auth
  owner() { curl -s -b $R/jar -H "sec-fetch-mode: navigate" -H "sec-fetch-dest: document" "$@"; }
  page=$(owner "$B$(grep -o '/auth?t=[^ ]*' $R/logs/device.log)")
  field() { grep -o "name=\"$1\" value=\"[^\"]*" <<< "$page" | cut -d'"' -f4; }
  code=$(grep -o '^  [0-9]\{3\} [0-9]\{3\}$' $R/logs/device.log | tr -d ' ')
  owner -o /dev/null --data-urlencode "request=$(field request)" --data-urlencode "key=$(field key)" --data-urlencode "pick=$code" $B/auth
  up device.log "^monland device"
fi

echo "rig up: server $B, device box, fake models; logs in $R/logs"
trap "exit 0" TERM
sleep infinity & wait
