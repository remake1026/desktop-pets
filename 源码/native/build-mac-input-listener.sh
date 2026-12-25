#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "$0")" && pwd)"
temp_dir="$(mktemp -d)"
trap 'rm -rf "$temp_dir"' EXIT

# Both helpers ship as universal binaries.
for helper in MacInputListener MacMusicListener; do
  sources=("$script_dir/$helper.swift")
  if [[ "$helper" == MacInputListener ]]; then
    sources+=("$script_dir/TypingKeycaps.swift")
  fi
  for arch in arm64 x86_64; do
    xcrun swiftc -O -target "${arch}-apple-macos12.0" -framework AppKit \
      "${sources[@]}" -o "$temp_dir/$helper-$arch"
  done
  lipo -create "$temp_dir/$helper-arm64" "$temp_dir/$helper-x86_64" -output "$temp_dir/$helper"
  chmod +x "$temp_dir/$helper"
  mv "$temp_dir/$helper" "$script_dir/$helper"
done
