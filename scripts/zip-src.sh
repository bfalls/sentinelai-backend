#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec "${SENTINEL_PYTHON:-python3}" "$script_dir/zip_source.py"
