#!/bin/bash
set -euo pipefail
cli="${TEAM_CODEX:-/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex}"
service=local.engineering-team.service
domain="gui/$(id -u)"
if launchctl print "$domain/$service" >/dev/null 2>&1; then launchctl bootout "$domain/$service"; fi
rm -f "$HOME/Library/LaunchAgents/$service.plist"
"$cli" plugin remove engineering-team@engineering-local --json
"$cli" plugin marketplace remove engineering-local --json
echo "Retained team history and Git worktrees in $HOME/Library/Application Support/Engineering Team"
