#!/bin/bash
cd "$(dirname "$0")" || exit 1
NODE_BIN="$(command -v node)"
if [ -z "$NODE_BIN" ] && [ -x "$HOME/.local/bin/node" ]; then
  NODE_BIN="$HOME/.local/bin/node"
fi
if [ -z "$NODE_BIN" ]; then
  echo "请先安装 Node.js 22 或更新版本，再打开此启动入口。"
  read -r -p "按回车退出"
  exit 1
fi
exec "$NODE_BIN" server.mjs --open
