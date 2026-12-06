const { spawnSync } = require("node:child_process");
const { existsSync } = require("node:fs");
const { join, resolve } = require("node:path");

const [tool, ...args] = process.argv.slice(2);
const windows = process.platform === "win32";
const venv = join(__dirname, "..", ".venv");
const venvPython = windows ? join(venv, "Scripts", "python.exe") : join(venv, "bin", "python");
const python = existsSync(venvPython) ? venvPython : windows ? "python" : "python3";

function findBash() {
  if (!windows) {
    return "bash";
  }
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  const gitPath = git.stdout?.trim();
  const bash = gitPath && resolve(gitPath, "../../../bin/bash.exe");
  if (!bash || !existsSync(bash)) {
    console.error("Install Git for Windows and make git available on PATH.");
    process.exit(1);
  }
  return bash;
}

if (!["python", "bash"].includes(tool) || !args.length) {
  console.error("Usage: node scripts/run.cjs <python|bash> <arguments>");
  process.exit(1);
}

const executable = tool === "python" ? python : findBash();
const result = spawnSync(executable, args, {
  stdio: "inherit",
  env: { ...process.env, SENTINEL_PYTHON: python.replaceAll("\\", "/") },
});
if (result.error) {
  console.error(result.error.message);
}
process.exitCode = result.status ?? 1;
