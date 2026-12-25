#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
xcrun swiftc -D KEYCAP_TEST native/MacInputListener.swift native/TypingKeycaps.swift tests/TypingKeycapsTests.swift -o "$dir/tests"
"$dir/tests" | tee "$dir/result" | sed '/^typing-/d'
# The overlap test emits one release, then four rapid secure edits generate
# just one generic typing pulse. The live test also includes a secure edit.
expected=$'typing-down\ntyping-down\ntyping-down\ntyping-up'
expected+=$'\ntyping-down\ntyping-up'
if grep -q '^PASS: secure field suppressed' "$dir/result"; then
    for ((i=0; i<29; i++)); do
        expected+=$'\ntyping-down\ntyping-up'
    done
fi
[[ "$(grep '^typing-' "$dir/result")" == "$expected" ]]
