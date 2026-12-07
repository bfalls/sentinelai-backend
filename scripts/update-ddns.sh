#!/usr/bin/bash
set -euo pipefail

python3 - <<'PY'
import base64
import http.client
import ipaddress
import subprocess
import urllib.parse
import urllib.request

hostname = "sentinelai.ddnsfree.com"
metadata = "http://169.254.169.254/latest/"

try:
    token_request = urllib.request.Request(
        metadata + "api/token", method="PUT",
        headers={"X-aws-ec2-metadata-token-ttl-seconds": "60"},
    )
    with urllib.request.urlopen(token_request, timeout=5) as response:
        token = response.read().decode()
    ip_request = urllib.request.Request(
        metadata + "meta-data/public-ipv4", headers={"X-aws-ec2-metadata-token": token},
    )
    with urllib.request.urlopen(ip_request, timeout=5) as response:
        address = ipaddress.IPv4Address(response.read().decode().strip())

    credentials = [
        subprocess.check_output(
            ["aws", "ssm", "get-parameter", "--region", "us-east-1", "--name", name,
             "--with-decryption", "--query", "Parameter.Value", "--output", "text"],
            text=True, timeout=15,
        ).rstrip("\r\n")
        for name in ("DYNU_USERNAME", "DYNU_PASSWORD")
    ]
    authorization = base64.b64encode(":".join(credentials).encode()).decode()
    query = urllib.parse.urlencode({"hostname": hostname, "myip": address, "myipv6": "no"})
    connection = http.client.HTTPSConnection("api.dynu.com", timeout=10)
    connection.request("GET", "/nic/update?" + query, headers={
        "Authorization": "Basic " + authorization, "User-Agent": "SentinelAI DDNS/1.0",
    })
    response = connection.getresponse()
    parts = response.read(100).decode().split()
except (OSError, ValueError, subprocess.SubprocessError, http.client.HTTPException) as error:
    raise SystemExit(f"DDNS update error: {type(error).__name__}") from None

if response.status != 200:
    raise SystemExit(f"DDNS update failed with HTTP {response.status}")
if not parts or parts[0] not in {"good", "nochg"}:
    raise SystemExit("Dynu rejected the hostname update")
print(f"{hostname} points to {address} ({parts[0]})")
PY
