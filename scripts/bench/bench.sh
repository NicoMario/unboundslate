#!/bin/bash
# Generate the synthetic 25k / 50k vaults (once) and benchmark a release build.
#
#   scripts/bench/bench.sh <work-dir> [real-vault-copy ...]
#
# Needs ~3 GB in <work-dir> (vaults ~0.8 GB, indexes ~3.3 GB at peak; the 50k
# index is deleted at the end). Real vaults are only read from copies you
# pass in; the reports contain numbers, never note content.
set -euo pipefail
WORK=${1:?work dir}
shift
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
cargo build --release --manifest-path "$ROOT/src-tauri/Cargo.toml" --bin unboundslate-mcp
TARGET=${CARGO_TARGET_DIR:-$ROOT/src-tauri/target}
mkdir -p "$WORK/bin" "$WORK/config"
cp "$TARGET/release/unboundslate-mcp" "$WORK/bin/unboundslate-mcp"
BIN="$WORK/bin/unboundslate-mcp"
[ -d "$WORK/g25k" ] || python3 "$HERE/gen_vault.py" "$WORK/g25k" 25000 --rows 5000
[ -d "$WORK/g50k" ] || python3 "$HERE/gen_vault.py" "$WORK/g50k" 50000 --rows 5000
export UNBOUNDSLATE_CACHE_DIR="$WORK/cache" UNBOUNDSLATE_CONFIG_DIR="$WORK/config" UNBOUNDSLATE_LOG=error
for v in "$@" "$WORK/g25k" "$WORK/g50k"; do
  name=$(basename "$v")
  python3 "$HERE/run_bench.py" --bin "$BIN" --vault "$v" --cold --label "$name" --config-dir "$WORK/config" > "$WORK/bench-$name.json"
  extra=(--incremental 50 --recall 50)
  case "$v" in "$WORK"/g*) ;; *) extra=(--verify-links --incremental 100 --recall 100) ;; esac
  "$BIN" check --vault "$v" "${extra[@]}" > "$WORK/check-$name.json"
  echo "$name: $WORK/bench-$name.json $WORK/check-$name.json"
done
index=$("$BIN" storage --vault "$WORK/g50k" | python3 -c 'import json, sys; print(json.load(sys.stdin)["index"])')
rm -f "$index" "$index-wal" "$index-shm"
