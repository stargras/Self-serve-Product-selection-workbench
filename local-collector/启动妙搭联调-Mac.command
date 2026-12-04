#!/bin/bash
cd "$(dirname "$0")" || exit 1
node_bin="$(command -v node)"
if [ -z "$node_bin" ] && [ -x "$HOME/.local/bin/node" ]; then node_bin="$HOME/.local/bin/node"; fi
if [ -z "$node_bin" ]; then
  echo '需要安装 Node.js 22 或更高版本。'
  read -r -p '回车退出'
  exit 1
fi
old_config="$HOME/Downloads/罗盘采集服务_分页兼容修复_20261125/collector/.local/config.json"
if [ -z "${COLLECTOR_CONFIG:-}" ] && [ ! -f collector/.local/config.json ] && [ -f "$old_config" ]; then
  export COLLECTOR_CONFIG="$old_config"
  echo '本次使用原服务的店铺配置。'
fi
"$node_bin" collector/server.mjs --miaoda
result=$?
if [ "$result" != 0 ]; then read -r -p '回车退出'; fi
exit "$result"
