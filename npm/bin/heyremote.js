#!/usr/bin/env node
// Launcher for HeyRemote, which is a Python tool. Runs the installed `heyremote` command,
// or tells you how to install it.
const { spawnSync } = require("child_process");

const args = process.argv.slice(2);
const win = process.platform === "win32";

function found(cmd, cmdArgs) {
  const r = spawnSync(cmd, cmdArgs, { stdio: "ignore" });
  return !r.error && r.status === 0;
}

function run(cmd, cmdArgs) {
  // No shell: arguments are passed to the program exactly as typed.
  const r = spawnSync(cmd, cmdArgs, { stdio: "inherit" });
  if (r.error) {
    console.error(r.error.message);
    process.exit(1);
  }
  process.exit(r.status === null ? 1 : r.status);
}

const exe = win ? "heyremote.exe" : "heyremote";
if (found(exe, ["--version"])) run(exe, args);
for (const py of win ? ["py", "python"] : ["python3", "python"]) {
  if (found(py, ["-c", "import heyremote"])) run(py, ["-m", "heyremote", ...args]);
}

console.error(
  "\nHeyRemote is a Python tool. Install it with:\n\n" +
    "  pip install heyremote\n\n" +
    "then run `heyremote`. Needs Python 3.10+.\n" +
    "More: https://github.com/itsHarshDabas/HeyRemote\n"
);
process.exit(1);
