#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  ping)
    base_url="${API_BASE_URL:-http://127.0.0.1:8000}"
    curl -fsS --max-time 15 "${base_url%/}/healthz"
    exit
    ;;
  adsb)
    url="https://opensky-network.org/api/states/all?lamin=42&lomin=-119&lamax=45&lomax=-115"
    ;;
  weather)
    url="https://api.open-meteo.com/v1/forecast?latitude=43.615&longitude=-116.202&current_weather=true"
    ;;
  *)
    echo "Expected ping, adsb, or weather." >&2
    exit 2
    ;;
esac

curl -fsS --max-time 15 "$url" | "${SENTINEL_PYTHON:-python3}" -m json.tool
