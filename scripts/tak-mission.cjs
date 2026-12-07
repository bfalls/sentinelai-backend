const { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require("node:fs");
const { request } = require("node:https");
const { randomInt } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { dirname, join, resolve } = require("node:path");

const adjectives = ["Amber", "Blue", "Bright", "Cedar", "Clear", "Copper", "Golden", "Quiet", "Silver", "Wild"];
const nouns = ["Brook", "Canyon", "Cove", "Creek", "Grove", "Hill", "Meadow", "Pond", "Ridge", "Trail"];
const guidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const scenarios = [
  {
    title: "Lost hiker search and rescue",
    markers: ["Search Trailhead", "Last Seen Point", "Reunion Station"],
    route: "Trail Search Loop",
    notes: "A hiker was last seen at the creek crossing. Check in at the Reunion Station after searching the trail.",
  },
  {
    title: "Park wildfire evacuation drill",
    markers: ["Park Entrance", "Smoke Report", "Evacuation Assembly Point"],
    route: "Park Evacuation Walk",
    notes: "Exercise smoke was reported near the ridge. The assembly point has water and a headcount station.",
  },
  {
    title: "Flood recovery and welfare check",
    markers: ["Volunteer Check-in", "Flooded Footbridge", "Relief Station"],
    route: "Relief Station Walk",
    notes: "The footbridge is closed for the exercise. Volunteers should report supply requests at the Relief Station.",
  },
];

function takRequest(config, method, path, params, body, contentType) {
  const url = new URL(`/Marti/api${path}`, config.url);
  if (url.protocol !== "https:") throw new Error("The TAK server URL must use HTTPS.");
  url.search = new URLSearchParams(params).toString();

  return new Promise((resolve, reject) => {
    const client = request(url, {
      method,
      pfx: config.pfx,
      passphrase: config.passphrase,
      ca: config.ca,
      servername: config.serverName,
      headers: body && { "Content-Type": contentType, "Content-Length": body.length },
      signal: AbortSignal.timeout(30_000),
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => resolve({ status: response.statusCode, body: Buffer.concat(chunks) }));
    });
    client.on("error", reject);
    client.end(body);
  });
}

function requireSuccess(result, action) {
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`${action} failed (HTTP ${result.status}).`);
  }
}

async function seedMission(mission, config, send, creator, resume = false) {
  const generated = spawnSync(process.execPath, [
    join(__dirname, "run.cjs"), "python", join(__dirname, "tak_mission_fixture.py"),
  ], { input: JSON.stringify(mission) });
  if (generated.status !== 0 || generated.stdout?.subarray(0, 2).toString() !== "PK") {
    throw new Error("Could not generate TAK fixture ZIP. Check that the project's Python runtime is available.");
  }
  const path = `/missions/${encodeURIComponent(mission.name)}/contents/missionpackage`;
  requireSuccess(await send(config, "PUT", path, { creatorUid: creator },
    generated.stdout, "application/zip"), "Upload test markers and route");

  if (resume) {
    const existing = await send(config, "GET", `/missions/guid/${mission.guid}`, { logs: "true" });
    requireSuccess(existing, "Check existing test notes");
    if (JSON.parse(existing.body).data?.[0]?.logs?.some((entry) => entry.content === mission.seed.notes)) return;
  }
  const entry = Buffer.from(JSON.stringify({
    entryUid: mission.guid, creatorUid: creator, missionNames: [mission.name],
    dtg: new Date().toISOString(), content: mission.seed.notes,
  }));
  requireSuccess(await send(config, "POST", "/missions/logs/entries", {}, entry,
    "application/json"), "Add test notes");
}

async function runMission(action, config, directory, send = takRequest) {
  if (!["start", "stop", "delete"].includes(action)) throw new Error("Use start, stop, or delete.");
  const url = new URL(config.url);
  if (url.protocol !== "https:") throw new Error("The TAK server URL must use HTTPS.");
  const server = `${url.origin}${config.serverName ? ` (${config.serverName})` : ""}`;
  mkdirSync(directory, { recursive: true });
  const statePath = join(directory, "current.json");
  const lockPath = join(directory, "command.lock");
  try {
    writeFileSync(lockPath, `${process.pid}\n`, { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error("A TAK mission command is already running. If it was interrupted, check command.lock before removing it.");
  }

  const creator = "sentinelai-test";
  const save = (state) => {
    writeFileSync(`${statePath}.tmp`, JSON.stringify(state), { mode: 0o600 });
    renameSync(`${statePath}.tmp`, statePath);
  };

  try {
    const current = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : null;
    if (action === "start") {
      const finishStart = async (mission, resume) => {
        try {
          await seedMission(mission, config, send, creator, resume);
        } catch (error) {
          throw new Error(`${mission.name} was created, but seeding did not complete: ${error.message} Run npm run tak-mission-start to retry or npm run tak-mission-delete to remove it.`);
        }
        save({ ...mission, seedPending: false });
        return `Started ${mission.name} (${mission.seed.title}). Join it in ATAK Data Sync. Test location: ${mission.seed.center.join(", ")}.`;
      };
      if (current?.seedPending && !current.stopped && current.server === server && guidPattern.test(current.guid)) {
        return await finishStart(current, true);
      }
      if (current && !current.stopped) throw new Error(`Stop or delete ${current.name} before starting another mission.`);
      const seed = {
        ...scenarios[randomInt(scenarios.length)],
        timestamp: new Date().toISOString().replace("Z", "+00:00"),
        center: [39.75, -104.97].map((coordinate) => Number((coordinate + randomInt(-10, 11) / 10000).toFixed(4))),
      };
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const name = `${adjectives[randomInt(adjectives.length)]}-${nouns[randomInt(nouns.length)]}`;
        let result;
        try {
          result = await send(config, "PUT", `/missions/${encodeURIComponent(name)}`, {
            creatorUid: creator,
            group: config.group,
            defaultRole: "MISSION_SUBSCRIBER",
            description: `Synthetic test mission. ${seed.title}. Reference location: ${seed.center.join(", ")}. The north gate is open.`,
          });
        } catch (error) {
          throw new Error(`Could not confirm whether TAK created ${name}: ${error.message}`);
        }
        if (result.status === 409) continue;
        requireSuccess(result, "Create mission");
        const guid = JSON.parse(result.body).data?.[0]?.guid;
        if (!guidPattern.test(guid)) throw new Error(`TAK created ${name} but did not return a valid mission ID.`);
        const mission = { name, guid, server, stopped: false, seed, seedPending: true };
        save(mission);
        return await finishStart(mission, false);
      }
      throw new Error("Could not find an unused two-word mission name. Run the command again.");
    }

    if (!current || current.server !== server || !guidPattern.test(current.guid)) {
      throw new Error("No locally tracked test mission matches this TAK server. Start one with npm run tak-mission-start.");
    }
    const archivePath = join(directory, `${current.guid}.zip`);
    if (action === "stop" && !existsSync(archivePath)) {
      requireSuccess(await send(config, "GET", `/missions/guid/${current.guid}`), "Find test mission");
      const archive = await send(config, "GET", `/missions/${encodeURIComponent(current.name)}/archive`);
      requireSuccess(archive, "Export mission archive");
      if (archive.body.subarray(0, 2).toString() !== "PK") throw new Error("TAK did not return a ZIP archive.");
      writeFileSync(`${archivePath}.tmp`, archive.body, { mode: 0o600 });
      renameSync(`${archivePath}.tmp`, archivePath);
    }

    if (!current.stopped) {
      const removed = await send(config, "DELETE", "/missions", {
        guid: current.guid, creatorUid: creator, deepDelete: "false",
      });
      if (removed.status !== 404) requireSuccess(removed, "Remove test mission");
    }

    if (action === "stop") {
      save({ ...current, stopped: true });
      return `Stopped ${current.name}. Archive saved to ${archivePath}.`;
    }
    rmSync(archivePath, { force: true });
    rmSync(statePath);
    return `Deleted ${current.name} and its local test archive.`;
  } finally {
    rmSync(lockPath);
  }
}

async function main() {
  const action = process.argv[2];
  const local = resolve(__dirname, "../deploy");
  const settingsPath = resolve(process.env.TAK_MISSION_CONFIG || join(local, "tak-missions.local.json"));
  if (!existsSync(settingsPath)) throw new Error("Create deploy/tak-missions.local.json once. See the TAK test mission setup in README.md.");
  const config = JSON.parse(readFileSync(settingsPath, "utf8"));
  if (!config.url || !config.pfx || !config.ca || !config.group) {
    throw new Error("Set url, pfx, ca, and group in the TAK mission configuration.");
  }
  const directory = dirname(settingsPath);
  config.pfx = readFileSync(resolve(directory, config.pfx));
  config.ca = readFileSync(resolve(directory, config.ca));
  config.passphrase = process.env.TAK_MISSION_CERT_PASSWORD ?? config.passphrase;
  console.log(await runMission(action, config, join(local, "tmp", "tak-missions")));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { runMission };
