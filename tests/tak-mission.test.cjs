const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { existsSync, mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const { runMission } = require("../scripts/tak-mission.cjs");

test("archives and removes only the test mission created by the CLI", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "tak-mission-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = { url: "https://tak.example.test", group: "test-members" };
  const guid = "12345678-abcd-1234-abcd-123456789abc";
  const calls = [];
  let exportStatus = 503;

  const send = async (_, method, path, params, body, contentType) => {
    calls.push({ method, path, params, body, contentType });
    if (method === "PUT" && !body) return { status: 201, body: Buffer.from(JSON.stringify({ data: [{ guid }] })) };
    if (path.endsWith("/archive")) return { status: exportStatus, body: Buffer.from("PK fixture") };
    return { status: 200 };
  };

  await runMission("start", config, directory, send);
  assert.match(calls[0].path, /^\/missions\/[A-Za-z]+-[A-Za-z]+$/);
  assert.equal(calls[0].params.group, "test-members");
  assert.match(calls[0].params.description, /Reference location: 39\./);
  assert.equal(calls[1].path, `${calls[0].path}/contents/missionpackage`);
  assert.equal(calls[1].contentType, "application/zip");
  const inspect = spawnSync(process.execPath, [join(__dirname, "../scripts/run.cjs"), "python", "-c", `
from io import BytesIO
from sys import stdin
from xml.etree import ElementTree as ET
from zipfile import ZipFile
with ZipFile(BytesIO(stdin.buffer.read())) as upload:
    attachment, = upload.namelist()
    assert attachment.startswith("contents/") and attachment.endswith("-map.zip")
    package = upload.read(attachment)
with ZipFile(BytesIO(package)) as archive:
    contents = ET.fromstring(archive.read("MANIFEST/manifest.xml")).findall("./Contents/Content")
    events = [ET.fromstring(archive.read(content.attrib["zipEntry"])) for content in contents]
    assert [event.attrib["type"] for event in events] == ["a-u-G"] * 3 + ["b-m-r"]
    assert all(event.find("./detail/contact").get("callsign") for event in events)
    assert len(events[-1].findall("./detail/link")) == 3
`], { input: calls[1].body });
  assert.equal(inspect.status, 0, inspect.stderr.toString());
  assert.equal(calls[2].path, "/missions/logs/entries");
  assert.equal(JSON.parse(calls[2].body).entryUid, guid);
  assert.ok(JSON.parse(calls[2].body).content.length > 0);
  await assert.rejects(runMission("stop", config, directory, send), /Export mission archive failed/);
  assert.ok(calls.every((call) => call.method !== "DELETE"));

  exportStatus = 200;
  await runMission("stop", config, directory, send);
  const archive = join(directory, `${guid}.zip`);
  assert.ok(existsSync(archive));
  assert.deepEqual(calls.at(-1).params, { guid, creatorUid: "sentinelai-test", deepDelete: "false" });

  await runMission("delete", config, directory, send);
  assert.equal(existsSync(archive), false);
  assert.equal(existsSync(join(directory, "current.json")), false);
});
