#!/usr/bin/env bash
# ai-room MCP one-line installer (macOS / Linux)
# Run:  curl -fsSL https://xmhwml.github.io/AI-cluster-co-creation-system/ai-room/install.sh | bash
set -euo pipefail

REPO="xmhwml/AI-cluster-co-creation-system"
DEST="$HOME/.ai-room"

echo "== ai-room installer =="
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
URL="https://github.com/$REPO/archive/refs/heads/main.tar.gz"
echo "downloading $URL"
curl -fsSL "$URL" -o "$TMP/repo.tar.gz"
mkdir -p "$DEST"
tar -xzf "$TMP/repo.tar.gz" -C "$TMP"
cp -R "$TMP/AI-cluster-co-creation-system-main/ai-room/." "$DEST/"
SERVER="$DEST/standalone/mcp-server.mjs"
echo "installed to $DEST"

if ! command -v node >/dev/null 2>&1; then
  echo "WARNING: node not found on PATH. Install Node.js 18+ from https://nodejs.org, then restart your AI client."
  NODE="node"
else
  NODE="$(command -v node)"
  echo "using node: $NODE"
fi

add_claude_code() {
  if command -v claude >/dev/null 2>&1; then
    claude mcp add ai-room -- "$NODE" "$SERVER" || true
    echo "registered in Claude Code (claude mcp add)"
  fi
}

add_claude_code

if command -v node >/dev/null 2>&1; then
  "$NODE" "$DEST/register-mcp.mjs" --node "$NODE" --server "$SERVER" || true
else
  echo "Node not found; skipping automatic GUI client registration."
fi

echo ""
echo "For GUI clients (Claude Desktop / Cursor / Cline), add this MCP server:"
echo "  command: $NODE"
echo "  args:    [$SERVER]"
echo ""
echo "Claude Desktop config file: ~/Library/Application Support/Claude/claude_desktop_config.json (macOS)"
echo "                            ~/.config/Claude/claude_desktop_config.json (Linux)"
echo "Cursor config file:         ~/.cursor/mcp.json"
echo ""
echo "Done. Restart your AI client and it will expose the 16 room_* tools."
