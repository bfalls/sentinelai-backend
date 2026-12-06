const { readFileSync } = require("node:fs");

const [target, action] = process.argv[2].split("-");
const response = JSON.parse(readFileSync(0, "utf8"));
const { Status: status, Output: output, Error: error } = response ?? {};
const taky = target === "taky";
const service = taky ? "Taky" : "SentinelAI backend";
const check = process.stdout.isTTY && !process.env.NO_COLOR ? "\x1b[32m✓\x1b[0m" : "✓";
const warning = "⚠️";
const failure = "❌";

if (target === "ec2") {
  const instance = "SentinelAI EC2 instance";
  if (!response) {
    console.error(failure + " " + instance + " state unavailable.");
    process.exitCode = 1;
  } else if (action === "status") {
    console.log((response === "running" ? check : warning) + " " + instance + " is " + response + ".");
  } else {
    console.log(check + " " + instance + " " + action + " requested. State is " + response + ".");
  }
} else if (status !== "Success") {
  const waiting = ["Pending", "InProgress", "Delayed"].includes(status);
  const result = waiting ? "is still pending" : "failed";
  console.error((waiting ? warning : failure) + " " + service + " " + action + " " + result + " (" + status + ").");
  for (const details of [output, error]) {
    if (details?.trim()) {
      console.error(details.trim());
    }
  }
  process.exitCode = 1;
} else if (action === "status") {
  const [details, health] = output.split(/\r?\nHealth=/, 2);
  const fields = Object.fromEntries(
    details.split(/\s+/).filter((field) => field.includes("=")).map((field) => field.split("=", 2)),
  );
  const active = (taky ? fields.State : fields.ActiveState) || "unknown";
  const running = active === (taky ? "running" : "active");
  const missing = fields.LoadState === "not-found";
  const failed = missing || active === "failed" || active === "dead";
  const substate = fields.SubState && fields.SubState !== active ? " (" + fields.SubState + ")" : "";
  console.log((failed ? failure : running ? check : warning) + " " + service + " is " + active + substate);

  if (taky) {
    const policy = fields.RestartPolicy || "unknown";
    const automatic = ["always", "unless-stopped"].includes(policy);
    console.log("  " + (automatic ? check : warning) + " Restart policy " + policy);
  } else {
    const load = fields.LoadState || "unknown";
    const boot = fields.UnitFileState || "unknown";
    console.log("  " + (load === "loaded" ? check : failure) + " Unit " + load);
    console.log("  " + (boot === "enabled" ? check + " Starts at boot" : warning + " Boot setting " + boot));
    if (running) {
      let version;
      try {
        version = JSON.parse(health || "null")?.version;
      } catch {
        // A failed health check can return a partial response.
      }
      console.log(typeof version === "string" && version.trim()
        ? "     Version " + version
        : "  " + warning + " Version unavailable");
    }
  }
  const pid = taky ? fields.PID : fields.MainPID;
  if (Number(pid) > 0) {
    console.log("     PID " + pid);
  }

  process.exitCode = missing ? 4 : running ? 0 : 3;
} else {
  const completed = { start: "started", stop: "stopped", restart: "restarted" };
  console.log(check + " " + service + " " + completed[action] + ".");
}
