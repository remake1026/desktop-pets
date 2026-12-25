#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
version="$(node -p "require('./package.json').version")"
out="../dist"
app="$out/mac-universal/Line Puppy Studio.app"
pkg="$out/Line-Puppy-Studio-$version-macOS-universal.pkg"
export CSC_IDENTITY_AUTO_DISCOVERY=false
./node_modules/.bin/electron-builder --mac --universal --dir --publish never "$@"
codesign --verify --deep --strict "$app"
for binary in "$app/Contents/MacOS/Line Puppy Studio" "$app"/Contents/Resources/native/Mac*Listener; do
  lipo "$binary" -verify_arch arm64 x86_64
done
productbuild --component "$app" /Applications "$pkg"
pkgutil --payload-files "$pkg" | grep 'Contents/Resources/app.asar$'
