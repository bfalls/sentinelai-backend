"""Exercise automatic intent selection with competing synthetic observations."""

import os
import re
from uuid import uuid4

import httpx


SIGNALS = [
    {"type": "weather", "description": "Synthetic weather: 7 C, west wind, light rain."},
    {"type": "air_traffic", "description": "One synthetic aircraft, TESTFLT42, at 6,500 feet."},
    {"type": "aprs", "description": "One synthetic packet from TEST-7: status check complete."},
]

CASES = [
    (
        "What do the supplied observations say about temperature, rain, and wind at the park?",
        "WEATHER_IMPACT",
        r"\b(?:rain|precipitation)\b",
    ),
    (
        "What nearby aircraft is in the supplied flight observation and what is its altitude?",
        "AIR_ACTIVITY_ANALYSIS",
        r"\bTESTFLT42\b",
    ),
    (
        "What did the test APRS station report in the supplied radio packet?",
        "RADIO_SIGNAL_ACTIVITY_ANALYSIS",
        r"\bTEST-7\b",
    ),
]


def main() -> None:
    base_url = os.getenv("API_BASE_URL", "http://127.0.0.1:8000")
    api_key = os.getenv("SENTINELAI_TEST_API_KEY")
    headers = {"X-Sentinel-API-Key": api_key} if api_key else None
    failures = []
    mission_id = f"synthetic-e2e-{uuid4()}"

    with httpx.Client(base_url=base_url, headers=headers, timeout=60) as client:
        for question, expected_intent, evidence in CASES:
            response = client.post(
                "/api/v1/analysis/mission",
                json={
                    "mission_id": mission_id,
                    "mission_metadata": {"question": question},
                    "signals": [{"type": "REQUEST_INFO", "description": question}, *SIGNALS],
                    "notes": "Synthetic park survey with weather, aircraft, and radio observations.",
                },
            )
            response.raise_for_status()
            result = response.json()
            summary = result["summary"]
            answer = " ".join([summary, *result["risks"], *result["recommendations"]])
            matches_topic = re.search(evidence, summary, re.IGNORECASE)
            mentions_flight = re.search(
                r"\b(?:TESTFLT42|nearby aircraft|nearby flights|ADS-B)\b", answer, re.IGNORECASE
            )
            if result["intent"] != expected_intent or not matches_topic:
                failures.append(f"{expected_intent} failed the intent or summary check (got {result['intent']})")
            elif expected_intent == "WEATHER_IMPACT" and mentions_flight:
                failures.append("WEATHER_IMPACT answer discussed the competing flight observation")
            else:
                print(f"PASS {expected_intent}")

    if failures:
        raise SystemExit("\n".join(failures))


if __name__ == "__main__":
    main()
