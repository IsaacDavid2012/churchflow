#!/bin/bash
# One-time setup: makes the ServeSync booth helper start automatically when this Mac logs in.
DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node)"
if [ -z "$NODE" ]; then echo "Node.js not found. Install from https://nodejs.org then run this again."; exit 1; fi
PLIST="$HOME/Library/LaunchAgents/art.creativeclicks.servesync-bridge.plist"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>art.creativeclicks.servesync-bridge</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/bridge-server.js</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
PL
launchctl unload "$PLIST" 2>/dev/null
launchctl load "$PLIST"
echo "Done. The booth helper now starts automatically and stays running."
