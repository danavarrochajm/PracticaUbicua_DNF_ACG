#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SKETCH="$SCRIPT_DIR/smart_chessboard_mqtt"
arduino-cli compile --build-path "${TMPDIR:-/tmp}/beetle-esp32c6-build" --fqbn esp32:esp32:dfrobot_beetle_esp32c6:CDCOnBoot=cdc,PartitionScheme=huge_app "$SKETCH"
