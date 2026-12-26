#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
cli="${TEAM_CODEX:-/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex}"
node=/opt/homebrew/bin/node
root="$HOME/Library/Application Support/Engineering Team"
service=local.engineering-team.service
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$service.plist"
"$cli" --version
test -x "$node"
if [[ -f "$root/team.sqlite" ]]; then
  running=$(/usr/bin/sqlite3 "$root/team.sqlite" "select count(*) from state,json_each(state.body,'$.tasks') t where json_extract(t.value,'$.stage')='Running'")
  chats=$(/usr/bin/sqlite3 "$root/team.sqlite" "select count(*) from state,json_each(state.body,'$.chats') c where json_extract(c.value,'$.end') is null")
  if [[ "$running" != 0 || "$chats" != 0 ]]; then echo 'Wait for active runs and replies before updating.'; exit 1; fi
fi
npm run build
swiftc scripts/confirm.swift -o dist/confirm
mkdir -p "$root/market/.agents/plugins" "$root/market/plugin/.codex-plugin" "$HOME/Library/LaunchAgents"
if launchctl print "$domain/$service" >/dev/null 2>&1; then
 launchctl bootout "$domain/$service"
 for i in {1..60}; do [[ ! -S "$root/team.sock" ]] && break; sleep 0.15; done
fi
if [[ -f "$root/team.sqlite" ]]; then
 /usr/bin/sqlite3 "$root/team.sqlite" ".backup '$root/team-$(date +%Y%m%d-%H%M%S).sqlite'"
fi
mkdir -p "$root/node_modules/playwright-core"
ditto node_modules/playwright-core "$root/node_modules/playwright-core"
cp dist/confirm dist/service.cjs "$root/"
cp plugin/{icon.svg,index.html,server.cjs,.mcp.json} "$root/market/plugin/"
cp plugin/.codex-plugin/plugin.json "$root/market/plugin/.codex-plugin/"
cp .agents/plugins/marketplace.json "$root/market/.agents/plugins/"
cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$service</string>
<key>WorkingDirectory</key><string>$root</string>
<key>ProgramArguments</key><array><string>$node</string><string>$root/service.cjs</string></array>
<key>EnvironmentVariables</key><dict><key>TEAM_CODEX</key><string>$cli</string><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardErrorPath</key><string>$root/service.log</string>
</dict></plist>
PLIST
plutil -lint "$plist"
launchctl bootstrap "$domain" "$plist"
for i in {1..60}; do [[ -S "$root/team.sock" ]] && break; sleep 0.15; done
test -S "$root/team.sock" || { tail "$root/service.log"; exit 1; }
if ! "$cli" plugin marketplace list --json | grep -q '"engineering-local"'; then
 "$cli" plugin marketplace add "$root/market" --json
fi
"$cli" plugin add engineering-team@engineering-local --json
"$cli" plugin list --marketplace engineering-local --json
TEAM_CODEX="$cli" "$node" tests/host.ts
echo 'If the desktop was already open, quit the desktop app with Command-Q and reopen it before using Engineering Team. The existing extension host can retain an old server list even after a configuration reload.'
