#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const apiRequire = createRequire(new URL("../apps/api/package.json", import.meta.url));
const prismaCli = apiRequire.resolve("prisma/build/index.js");

const result = spawnSync(process.execPath, [prismaCli, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: {
    ...process.env,
    CHECKPOINT_DISABLE: process.env.CHECKPOINT_DISABLE || "1",
  },
});

if (result.error) {
  throw result.error;
}
if (result.signal) {
  process.kill(process.pid, result.signal);
}
process.exit(result.status ?? 1);
