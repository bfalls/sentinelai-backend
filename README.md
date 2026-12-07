<p align="center">
  <img src="docs/sentinelai-banner.png" alt="SentinelAI for CivTAK" width="100%">
</p>

# SentinelAI Server

**AI orchestration and mission analysis service for the SentinelAI CivTAK plugin.**

This service ingests field signals, enriches them with weather and air-traffic context, and routes mission analysis requests to rule-based scoring or AI-powered intent handlers. Every request returns structured outputs that the CivTAK plugin can render as mission-aware overlays and summaries.

---

## Why SentinelAI

Modern missions generate noisy, multi-source data. The backend keeps the heavy lifting off the device and under your control:

- Centralize sensor ingestion (APRS, ADS-B, weather) and normalize context
- Enforce API-key access and auditing on every request
- Deliver structured, explainable analysis results to the plugin
- Keep model access and credentials on infrastructure you operate

---

## Key Capabilities

- **Mission status and AI analysis**
  - `/api/v1/analysis/status` returns a rule-based stability score using recent events.
  - `/api/v1/analysis/mission` builds a full mission context payload, performs intent routing, and returns summary, risks, and recommendations.
- **Intent-aware AI routing**
  - Supports explicit or auto-selected intents: `SITUATIONAL_AWARENESS`, `ROUTE_RISK_ASSESSMENT`, `WEATHER_IMPACT`, `AIRSPACE_DECONFLICTION`, `AIR_ACTIVITY_ANALYSIS`, and `RADIO_SIGNAL_ACTIVITY_ANALYSIS`.
- **Event ingestion**
  - `/api/v1/events` accepts structured mission events from the CivTAK plugin and persists them to SQLite with automatic retention cleanup.
- **Context enrichment**
  - Optional background ingestors for ADS-B tracks, weather snapshots, and APRS radio packets; results are summarized in AI prompts.
- **Operational guardrails**
  - API-key enforcement with hashed storage and peppers, request logging middleware, and optional debug AI connectivity checks.

---

## Architecture Overview

```
CivTAK Plugin (Android)
        |
        | HTTPS + API key (JSON)
        v
SentinelAI Backend (FastAPI)
        |
        | Context builders + AI / rule-based analysis
        v
Structured mission summaries and overlays
```

- **API layer:** FastAPI routers for health, event ingestion, and mission analysis.
- **Service layer:** Context builder, intent router, OpenAI client wrapper, and rule-based status engine.
- **Ingestors:** Optional background jobs for ADS-B, weather, and APRS to feed mission context.
- **Persistence:** SQLite by default (configurable via `SENTINELAI_DB_URL`) with daily retention cleanup.

---

## API Surface

- `GET /healthz` – reports liveness, the environment, and the backend version.
- `POST /api/v1/events` – store a mission event. Required fields include `event_type`; optional mission ID, description, timestamp, and metadata.
- `GET /api/v1/analysis/status` – compute a rule-based mission status using events in a configurable time window (`window_minutes`, default 60) and optional `mission_id` filter.
- `POST /api/v1/analysis/mission` – perform AI-assisted analysis. Payload accepts mission metadata, signals, notes, location, optional time window, and either a specific `intent` or automatic intent selection.
- `GET /debug/ai-test` – lightweight connectivity probe to the AI provider; only enabled when `DEBUG_AI_ENDPOINTS=true`.

All endpoints (except `/healthz`) require an API key in the `X-Sentinel-API-Key` header.

---

## Configuration

Key settings from `app/config.py` include:

- **Runtime**
  - `SENTINELAI_ENV` (default `local`), `SENTINELAI_LOG_LEVEL`, `SENTINELAI_DB_URL`, `SENTINELAI_RETENTION_DAYS`
- **API**
  - `API_BASE_URL` (used by background ingestors), `REQUIRE_API_KEY` (defaults to true in production environments)
- **OpenAI / AI**
  - The backend reads `/sentinel/openai/model` once at startup. If the parameter is unavailable or empty, it uses `OPENAI_MODEL`, then defaults to `gpt-6-luna`. The startup log records the effective model and source.
  - `OPENAI_TIMEOUT`, `DEBUG_AI_ENDPOINTS`
  - Secrets: OpenAI API key from SSM parameter `/sentinel/openai/api_key`
- **API key security**
  - Pepper from SSM parameter `/sentinel/api_key_pepper`; keys are stored hashed with HMAC-SHA256
- **Ingestors**
  - Weather: `ENABLE_WEATHER_INGESTOR`, `WEATHER_PROVIDER`, `WEATHER_BASE_URL`, `WEATHER_TIMEOUT`
  - ADS-B Flight Activity: `ENABLE_ADSB_INGESTOR`, `ADSB_BASE_URL`, `ADSB_TIMEOUT`, `ADSB_DEFAULT_RADIUS_NM`
  - APRS Radio Signals: `APRS_ENABLED`, `APRS_HOST`, `APRS_PORT`, `APRS_CALLSIGN`, `APRS_PASSCODE`, optional filters (`APRS_FILTER` or `APRS_FILTER_CENTER_LAT`/`_LON`/`_RADIUS_KM`)

AWS credentials/instance roles must permit `ssm:GetParameter` (with decryption) for the required secrets.

### Change the deployed OpenAI model

In the AWS console, select **US East (N. Virginia)** (`us-east-1`), open **Systems Manager → Parameter Store**, and edit `/sentinel/openai/model`. The parameter is a Standard `String`. Edits take effect at the next SentinelAI service restart or EC2 start. The `OPENAI_MODEL` entry in `/etc/sentinelai-backend.env` remains the fallback.

To restart the service while the instance is running, open **Systems Manager → Run Command → Run command**. Select `AWS-RunShellScript`, target only `i-029de0c8429f9b6b2`, paste these commands, and choose **Run**.

```bash
set -e
sudo systemctl restart sentinelai-backend.service
curl --fail --silent --show-error --retry 10 --retry-delay 1 --retry-connrefused http://127.0.0.1:8000/healthz
invocation_id=$(sudo systemctl show -p InvocationID --value sentinelai-backend.service)
sudo journalctl "_SYSTEMD_INVOCATION_ID=$invocation_id" --no-pager --grep='OpenAI model='
```

Check the command output for a healthy response and the expected model with `source=SSM Parameter Store (/sentinel/openai/model)`. [AWS Run Command console guide](https://docs.aws.amazon.com/systems-manager/latest/userguide/running-commands-console.html)

---

## Authentication & Key Management

- API key header: `X-Sentinel-API-Key`
- Keys are stored in the `api_keys` table with prefix-based lookup, hashed using a pepper from SSM.
- Use `scripts/admin_api_keys.py` to create, list, or revoke keys. Example:

  ```bash
  python scripts/admin_api_keys.py create --email user@example.com --label "CivTAK device"
  python scripts/admin_api_keys.py list
  python scripts/admin_api_keys.py revoke --prefix sk_sentinel_abcd --yes
  ```

- You can also use the `npm run` command from your local computer while in the repo and pass arguments. This will run remotely on the EC2 instance:
  ```bash
  npm run ec2-sentinel-admin-api-keys -- list

  1: prefix=034bc49f email=user@example.com label=admin expires=none revoked=active
  ```

Test-only keys (`sk_test_*`) are rejected outside test environments.

---

## Ingestors

- **APRS Radio Signals**
  - Background TCP connection posts APRS packets into the event pipeline using `API_BASE_URL`.
  - Runs only when `APRS_ENABLED=true` and credentials are provided.
- **ADS-B Flight Data**
  - Fetches nearby tracks when `ENABLE_ADSB_INGESTOR=true` and a location is provided. A plain `ADSB_BASE_URL` uses the OpenSky bounding-box format.
  - The EC2 deployment uses `ADSB_BASE_URL=https://api.adsb.lol/v2/point/{lat}/{lon}/{radius}`. The radius is in nautical miles. [adsb.lol open data API](https://www.adsb.lol/docs/open-data/api)
- **Weather**
  - Pulls snapshots from Open-Meteo by default when `ENABLE_WEATHER_INGESTOR=true`.

If an ingestor is disabled or unavailable, analysis continues with whatever context is present.

---

## Running Locally

### Prerequisites
- Python 3.11+
- `pip`
- AWS credentials with access to the required SSM parameters (or set `SENTINELAI_ENV` to a non-production value and disable API-key enforcement for local testing)

### Install & Run

Run these commands from the repository root.

```bash
python3 -m venv .venv
source .venv/bin/activate

pip install -r requirements.txt  # or requirements-dev.txt for local development

uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

- OpenAPI docs: http://localhost:8000/docs
- Health check: http://localhost:8000/healthz
- Default database: `sqlite:///./sentinelai.db` (configurable via `SENTINELAI_DB_URL`)

---

## Development & Testing

- Formatting/linting: follow the existing Python style (no custom tooling required by default).
- Tests: `pytest`

```bash
pytest
```

Run `npm run api-test-live-intent` against a running backend with an OpenAI connection to test automatic weather, aircraft, and APRS classification. The test sends competing synthetic observations and checks the selected intent and the summary. Set `API_BASE_URL` for a tunnel or alternate port and `SENTINELAI_TEST_API_KEY` for a backend that requires authentication.

For live feed verification, send a mission request with a location to a backend with weather and ADS-B enabled. APRS is received in the background and stored as events. Check for a populated weather snapshot, nearby aircraft tracks, and newly received APRS events separately from the intent test. The synthetic intent test supplies its own observations so it also works in a clean test database.

### Test missions in ATAK

Create `deploy/tak-missions.local.json` once with your existing TAK connection and a certificate allowed to create and remove missions in the emulator's Data Sync group. Certificate paths are relative to the configuration file. For a local TAK API tunnel, set `serverName` to the hostname on the TAK server certificate. Set `TAK_MISSION_CERT_PASSWORD` if the PKCS#12 certificate requires a password, or use a `passphrase` field in this Git-ignored file.

```json
{
  "url": "https://127.0.0.1:18443",
  "serverName": "tak.example.com",
  "pfx": "client.p12",
  "ca": "tak-ca.pem",
  "group": "your-data-sync-group"
}
```

Keep the TAK connection available and run `npm run tak-mission-start`. The command prints a hyphenated mission name such as `Amber-Ridge`, a randomly selected rescue, wildfire, or flood exercise, and its reference coordinates. Join it in ATAK Data Sync and import the attached `<mission-name>-map.zip` data package to load the three named points and walking route. Select the mission in SentinelAI, enable **Include mission notes**, and ask for the exercise update. Select a point on the map and enable **Include markers** to test its name and coordinates. The route is visible in ATAK, and SentinelAI reads the selected point and mission notes.

- `npm run tak-mission-stop` exports a ZIP to `deploy/tmp/tak-missions` and removes the test mission from the active server list.
- `npm run tak-mission-delete` removes the current test mission and any local ZIP for it. Both commands use TAK's shallow deletion so the backend can retain shared content. Run delete before starting another mission if you want to discard the most recent archive.

On the emulator or an Android phone, open **SentinelAI Settings** and set the backend URL to `https://sentinelai.ddnsfree.com`. Enter a valid SentinelAI API key. The plugin uses HTTPS directly for analysis. ATAK uses its configured TAK Server connection for Data Sync and map traffic.

---

## Deployment

- **SentinelAI** provides the API the Android plugin uses to submit events and request analysis.
- **TAK Server** runs separately and provides CoT and Data Sync for ATAK clients.
- **Caddy** terminates HTTPS and forwards API requests to SentinelAI.
- **Dynu** keeps the deployment hostname pointed at the server's public IP address.

---

## Technology Stack

- Python 3.11+
- FastAPI
- SQLAlchemy + SQLite (or any SQLAlchemy-supported database via `SENTINELAI_DB_URL`)
- httpx for HTTP clients
- OpenAI API for AI orchestration

---

## Status

SentinelAI backend is in **active development** and suited for internal evaluations, demos, and controlled pilots.

---

## License

Apache License 2.0. See [LICENSE](LICENSE) for details.

---

## Contact

For demos, integration discussions, or questions, contact the **SentinelAI Team**.
