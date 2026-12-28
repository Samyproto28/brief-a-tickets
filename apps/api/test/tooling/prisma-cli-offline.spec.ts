import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "../../../..");
const BLOCK_PRELOAD = resolve(TEST_DIR, "../helpers/block-outbound-network.mjs");
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "brief-a-tickets-prisma-net-"));
  tempDirs.push(dir);
  return dir;
}

function testEnv(tempDir: string, logFile: string): NodeJS.ProcessEnv {
  const home = join(tempDir, "home");
  mkdirSync(home, { recursive: true });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: join(tempDir, "local-app-data"),
    APPDATA: join(tempDir, "app-data"),
    XDG_CACHE_HOME: join(tempDir, "cache"),
    npm_config_cache: join(tempDir, "npm-cache"),
    BLOCKED_NETWORK_LOG: logFile,
    NODE_OPTIONS: `--import "${BLOCK_PRELOAD.replaceAll("\\", "/")}"`,
    NO_COLOR: "1",
  };
  delete env.CHECKPOINT_DISABLE;
  delete env.npm_config_update_notifier;
  delete env.NPM_CONFIG_UPDATE_NOTIFIER;
  delete env.CI;
  return env;
}

function runTypecheck(env: NodeJS.ProcessEnv) {
  const args = ["run", "typecheck", "-w", "@brief-a-tickets/api"];
  const npmExecPath = process.env.npm_execpath;
  if (npmExecPath && basename(npmExecPath).startsWith("npm-cli")) {
    return spawnSync(process.execPath, [npmExecPath, ...args], {
      cwd: REPO_ROOT,
      env,
      encoding: "utf8",
      timeout: 60_000,
    });
  }
  const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
  return spawnSync(npmCommand, args, {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8",
    shell: process.platform === "win32",
    timeout: 60_000,
  });
}

describe("Prisma CLI network isolation", () => {
  it("runs the API typecheck script without outbound network access", async () => {
    const tempDir = makeTempDir();
    const logFile = join(tempDir, "blocked-network.log");
    const result = runTypecheck(testEnv(tempDir, logFile));

    if (result.error) {
      throw result.error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    const blocked = existsSync(logFile) ? readFileSync(logFile, "utf8").trim() : "";
    expect(blocked, `Outbound network attempts:\n${blocked}`).toBe("");
    expect(result.status, `typecheck failed:\n${result.stdout}\n${result.stderr}`).toBe(0);
  }, 60_000);
});
