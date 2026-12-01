import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

function check(path) {
  const result = spawnSync(process.execPath, ["--check", path], { stdio: "inherit" });
  if (result.status !== 0) process.exitCode = 1;
}

check("ai-server.js");
for (const folder of ["api", "public", "server", "scripts", "test"]) {
  for (const file of readdirSync(folder, { recursive: true })) {
    if (file.endsWith(".js")) check(join(folder, file));
  }
}
