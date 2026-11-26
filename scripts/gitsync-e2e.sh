#!/bin/sh
# --- github sync ---
# End-to-end check of "the vault is a Git repository" without network or a
# GitHub account: two vault folders and a local bare repository as the remote.
# 12 rounds of edits on both Macs (same notes on different lines, new notes,
# same-line collisions), syncing in alternating order; then both vaults must
# hold the same files and every edit must still exist somewhere.
# Also runs the scenario tests (first push, clean merge, conflict copy, binary
# conflict, delete/edit, offline, interrupted push, push race, existing
# remote, write lock, token never persisted).
#
#   scripts/gitsync-e2e.sh
set -eu
cd "$(dirname "$0")/../src-tauri"
cargo test --lib core::gitsync -- --nocapture --test-threads=4 2>&1 | grep -E "^(test |e2e:|test result)"
