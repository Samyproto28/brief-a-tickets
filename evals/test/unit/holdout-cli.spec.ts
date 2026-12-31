import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  runHoldoutVerifyCli,
  runHoldoutWriteCli,
  type HoldoutCliOptions,
  type HoldoutCliResult,
} from "../../src/cli/holdout-manifest.js";
import { fixturesDirPath } from "../../src/config/paths.js";
import { holdoutManifestSchema, writeHoldoutManifest } from "../../src/datasets/index.js";

const FIXTURE_HOLDOUT_DIR = path.join(fixturesDirPath(), "holdout");
const FIXTURE_HOLDOUT_PATH = path.join(FIXTURE_HOLDOUT_DIR, "holdout.json");
const FIXTURE_HOLDOUT_MANIFEST_PATH = path.join(FIXTURE_HOLDOUT_DIR, "holdout.manifest.json");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-evals-holdout-cli-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

interface Capture {
  readonly write: (text: string) => void;
  readonly text: () => string;
}

function capture(): Capture {
  const chunks: string[] = [];
  return {
    write: (text) => {
      chunks.push(text);
    },
    text: () => chunks.join(""),
  };
}

function cliOptions(manifestPath: string, stdout: Capture, stderr: Capture): HoldoutCliOptions {
  return { manifestPath, stdout: stdout.write, stderr: stderr.write };
}

function makeDecision(id: string): Record<string, unknown> {
  return {
    id,
    description: "Decisión esperada de prueba para CLI",
    matchTerms: ["redondeo half-up", "dos decimales"],
    acceptableSources: [
      {
        source: "evals/fixtures/corpus/reglas.md",
        heading:
          "Reglas de fixture — SaaS musical sintético > Liquidación de fixture > Redondeo de fixture",
        canonicalFragment: "se redondea con half-up a dos decimales",
      },
    ],
  };
}

function makeBrief(id: string, briefText?: string): Record<string, unknown> {
  return {
    id,
    title: `Brief de prueba ${id}`,
    brief: briefText ?? `Brief sintético de prueba para ${id} con texto suficiente.`,
    decisions: [makeDecision("d1")],
  };
}

function makeHoldout(sentinel: string): Record<string, unknown> {
  return {
    schemaVersion: 1,
    briefs: [
      makeBrief("holdout-a", `${sentinel} con texto suficiente para el esquema.`),
      makeBrief("holdout-b"),
      makeBrief("holdout-c"),
    ],
  };
}

function serialize(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("holdout manifest CLI", () => {
  it("write accepts a valid holdout with an injected temp manifest and prints only the manifest", async () => {
    const dir = makeTempDir();
    const sentinel = "SENTINEL_CLI_HOLDOUT_CONTENT_04";
    const bytes = Buffer.from(serialize(makeHoldout(sentinel)), "utf8");
    const holdoutPath = path.join(dir, "holdout.json");
    const manifestPath = path.join(dir, "holdout.manifest.json");
    writeFileSync(holdoutPath, bytes);

    const stdout = capture();
    const stderr = capture();
    const result: HoldoutCliResult = await runHoldoutWriteCli(
      ["--holdout", holdoutPath],
      cliOptions(manifestPath, stdout, stderr),
    );

    const expectedManifest = { count: 3, sha256: sha256Hex(bytes) };
    expect(result).toEqual({ exitCode: 0 });
    expect(stderr.text()).toBe("");
    expect(stdout.text()).toBe(`${JSON.stringify(expectedManifest)}\n`);
    expect(stdout.text()).not.toContain(sentinel);
    expect(stdout.text()).not.toContain("holdout-a");
    expect(holdoutManifestSchema.parse(JSON.parse(readFileSync(manifestPath, "utf8")))).toEqual(
      expectedManifest,
    );
    expect(readdirSync(dir).sort()).toEqual(["holdout.json", "holdout.manifest.json"]);
  });

  it("verify accepts a valid temp holdout and the versioned fixture holdout without printing content", async () => {
    const dir = makeTempDir();
    const sentinel = "SENTINEL_CLI_VERIFY_CONTENT_04";
    const bytes = Buffer.from(serialize(makeHoldout(sentinel)), "utf8");
    const holdoutPath = path.join(dir, "holdout.json");
    const manifestPath = path.join(dir, "holdout.manifest.json");
    writeFileSync(holdoutPath, bytes);
    await writeHoldoutManifest({ holdoutPath, manifestPath });

    const stdout = capture();
    const stderr = capture();
    const result = await runHoldoutVerifyCli(
      ["--holdout", holdoutPath],
      cliOptions(manifestPath, stdout, stderr),
    );
    expect(result).toEqual({ exitCode: 0 });
    expect(stderr.text()).toBe("");
    expect(stdout.text()).toBe("Holdout manifest verified\n");
    expect(stdout.text()).not.toContain(sentinel);
    expect(stdout.text()).not.toContain("holdout-a");

    const fixtureStdout = capture();
    const fixtureStderr = capture();
    const fixtureResult = await runHoldoutVerifyCli(
      ["--holdout", FIXTURE_HOLDOUT_PATH],
      cliOptions(FIXTURE_HOLDOUT_MANIFEST_PATH, fixtureStdout, fixtureStderr),
    );
    expect(fixtureResult).toEqual({ exitCode: 0 });
    expect(fixtureStderr.text()).toBe("");
    expect(fixtureStdout.text()).toBe("Holdout manifest verified\n");
    expect(fixtureStdout.text()).not.toContain("holdout-fixture");
    expect(readFileSync(FIXTURE_HOLDOUT_PATH).length).toBeGreaterThan(0);
  });

  it("rejects malformed arguments before touching files for both commands", async () => {
    const dir = makeTempDir();
    const holdoutPath = path.join(dir, "holdout.json");
    writeFileSync(holdoutPath, serialize(makeHoldout("SENTINEL_CLI_ARGS_04")), "utf8");
    const manifestPath = path.join(dir, "never-written.manifest.json");

    const invalidArgv: readonly (readonly string[])[] = [
      [],
      ["--holdout"],
      ["--holdout="],
      [`--holdout=${holdoutPath}`],
      ["--holdout", holdoutPath, "extra"],
      ["--holdout", holdoutPath, "--holdout", holdoutPath],
      ["--unknown", holdoutPath],
      ["--manifest", manifestPath],
      ["--holdout", ""],
      ["--holdout", "   "],
      ["--holdout", "bad\0path"],
      ["--holdout", "--other"],
      ["--holdout", "-x"],
    ];
    const actions = [
      { name: "write", run: runHoldoutWriteCli },
      { name: "verify", run: runHoldoutVerifyCli },
    ] as const;

    for (const action of actions) {
      for (const argv of invalidArgv) {
        const stdout = capture();
        const stderr = capture();
        const result: HoldoutCliResult = await action.run(
          argv,
          cliOptions(manifestPath, stdout, stderr),
        );
        expect(result.exitCode).toBe(1);
        expect(stdout.text()).toBe("");
        expect(stderr.text()).toBe(
          "holdout error [invalid_arguments]: Invalid holdout command arguments\n",
        );
        expect(stderr.text()).not.toContain(dir);
        expect(stderr.text()).not.toContain("SENTINEL_CLI_ARGS_04");
        expect(existsSync(manifestPath)).toBe(false);
      }
    }
    expect(readdirSync(dir)).toEqual(["holdout.json"]);
  });

  it("fails safely on invalid holdout content without overwriting the target or leaking content", async () => {
    const dir = makeTempDir();
    const sentinel = "SENTINEL_CLI_WRITE_INVALID_04";
    const holdoutPath = path.join(dir, "holdout.json");
    writeFileSync(
      holdoutPath,
      serialize({ ...makeHoldout(sentinel), extra: "SENTINEL_CLI_EXTRA_04" }),
      "utf8",
    );
    const manifestPath = path.join(dir, "existing.manifest.json");
    const original = "SENTINEL_CLI_EXISTING_MANIFEST_04";
    writeFileSync(manifestPath, original, "utf8");

    const stdout = capture();
    const stderr = capture();
    const result = await runHoldoutWriteCli(
      ["--holdout", holdoutPath],
      cliOptions(manifestPath, stdout, stderr),
    );
    expect(result).toEqual({ exitCode: 1 });
    expect(stdout.text()).toBe("");
    expect(stderr.text()).toBe(
      "holdout error [holdout_invalid_schema]: Holdout document does not match the expected schema\n",
    );
    for (const forbidden of [sentinel, "SENTINEL_CLI_EXTRA_04", original, dir, holdoutPath]) {
      expect(stderr.text()).not.toContain(forbidden);
    }
    expect(readFileSync(manifestPath, "utf8")).toBe(original);
    expect(readdirSync(dir).sort()).toEqual(["existing.manifest.json", "holdout.json"]);

    const missingDir = makeTempDir();
    const missingHoldout = path.join(missingDir, "missing-holdout-sentinel.json");
    const missingStdout = capture();
    const missingStderr = capture();
    const missingResult = await runHoldoutWriteCli(
      ["--holdout", missingHoldout],
      cliOptions(path.join(missingDir, "absent.manifest.json"), missingStdout, missingStderr),
    );
    expect(missingResult).toEqual({ exitCode: 1 });
    expect(missingStdout.text()).toBe("");
    expect(missingStderr.text()).toBe("holdout error [holdout_missing]: Holdout file is missing\n");
    expect(missingStderr.text()).not.toContain(missingDir);
    expect(missingStderr.text()).not.toContain("missing-holdout-sentinel");
    expect(readdirSync(missingDir)).toEqual([]);
  });

  it("verify rejects a manipulated file or missing manifest with a safe exit code", async () => {
    const dir = makeTempDir();
    const sentinel = "SENTINEL_CLI_VERIFY_MANIPULATED_04";
    const bytes = Buffer.from(serialize(makeHoldout(sentinel)), "utf8");
    const holdoutPath = path.join(dir, "holdout.json");
    const manifestPath = path.join(dir, "holdout.manifest.json");
    writeFileSync(holdoutPath, bytes);
    await writeHoldoutManifest({ holdoutPath, manifestPath });

    writeFileSync(holdoutPath, Buffer.concat([bytes, Buffer.from("\n", "utf8")]));
    const stdout = capture();
    const stderr = capture();
    const result = await runHoldoutVerifyCli(
      ["--holdout", holdoutPath],
      cliOptions(manifestPath, stdout, stderr),
    );
    expect(result).toEqual({ exitCode: 1 });
    expect(stdout.text()).toBe("");
    expect(stderr.text()).toBe(
      "holdout error [manifest_hash_mismatch]: Holdout file hash does not match the manifest\n",
    );
    for (const forbidden of [sentinel, dir, holdoutPath, manifestPath, "holdout-a"]) {
      expect(stderr.text()).not.toContain(forbidden);
    }
    expect(readdirSync(dir).sort()).toEqual(["holdout.json", "holdout.manifest.json"]);

    writeFileSync(holdoutPath, bytes);
    const missingManifestStdout = capture();
    const missingManifestStderr = capture();
    const missingManifestResult = await runHoldoutVerifyCli(
      ["--holdout", holdoutPath],
      cliOptions(
        path.join(dir, "missing-manifest-sentinel.json"),
        missingManifestStdout,
        missingManifestStderr,
      ),
    );
    expect(missingManifestResult).toEqual({ exitCode: 1 });
    expect(missingManifestStdout.text()).toBe("");
    expect(missingManifestStderr.text()).toBe(
      "holdout error [manifest_missing]: Holdout manifest is missing\n",
    );
    expect(missingManifestStderr.text()).not.toContain("missing-manifest-sentinel");
  });
});
