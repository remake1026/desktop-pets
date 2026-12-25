#!/bin/zsh
set -eu
DEMO_ROOT="${0:A:h}"
DEMO_EXECUTABLE="$DEMO_ROOT/源码/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if [[ ! -x "$DEMO_EXECUTABLE" ]]; then
  print "找不到 Demo 运行环境，请在 源码 文件夹运行 npm ci 后重试。"
  read -r "?按回车关闭…"
  exit 1
fi
unset ELECTRON_RUN_AS_NODE
mkdir -p "$DEMO_ROOT/.demo-data"
exec "$DEMO_EXECUTABLE" "$DEMO_ROOT/源码" --demo >>"$DEMO_ROOT/.demo-data/demo.log" 2>&1
