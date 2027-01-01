import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixturesDirPath } from "../../src/config/paths.js";
import {
  HOLDOUT_BRIEF_COUNT,
  HoldoutValidationError,
  holdoutDocumentSchema,
  holdoutManifestSchema,
  verifyHoldoutFiles,
  writeHoldoutManifest,
  type HoldoutValidationCode,
  type LabelledBrief,
  type VerifyHoldoutFilesOptions,
  type WriteHoldoutManifestOptions,
} from "../../src/datasets/index.js";
import {
  CHUNK_SIZES,
  CANONICAL_FRAGMENT_MIN_CODE_POINTS,
  canonicalFragmentLength,
  verifyLabelledBriefSources,
} from "../helpers/dataset-verification.js";

const FIXTURE_HOLDOUT_DIR = path.join(fixturesDirPath(), "holdout");
const FIXTURE_HOLDOUT_PATH = path.join(FIXTURE_HOLDOUT_DIR, "holdout.json");
const FIXTURE_HOLDOUT_MANIFEST_PATH = path.join(FIXTURE_HOLDOUT_DIR, "holdout.manifest.json");
const FIXTURE_CORPUS_DIR = path.join(fixturesDirPath(), "corpus");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-evals-holdout-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function serializeJson(value: unknown, pretty = true, newline = "\n"): string {
  return `${pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value)}${newline}`;
}

function writeBytes(dir: string, fileName: string, bytes: Buffer | string): string {
  const filePath = path.join(dir, fileName);
  writeFileSync(filePath, bytes);
  return filePath;
}

function writeManifestForBytes(manifestPath: string, bytes: Buffer, count = 3): void {
  writeFileSync(manifestPath, serializeJson({ count, sha256: sha256Hex(bytes) }), "utf8");
}

function decision(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    description: "Decisión esperada de prueba para Hold-out",
    matchTerms: ["redondeo half-up", "dos decimales"],
    acceptableSources: [
      {
        source: "evals/fixtures/corpus/reglas.md",
        heading:
          "Reglas de fixture — SaaS musical sintético > Liquidación de fixture > Redondeo de fixture",
        canonicalFragment: "se redondea con half-up a dos decimales",
      },
    ],
    ...overrides,
  };
}

function makeBrief(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: `Brief de prueba ${id}`,
    brief: `Brief sintético de prueba para ${id} con texto suficiente para el esquema.`,
    decisions: [decision("d1")],
    ...overrides,
  };
}

function makeHoldout(
  briefs: readonly unknown[] = [
    makeBrief("holdout-a"),
    makeBrief("holdout-b"),
    makeBrief("holdout-c"),
  ],
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return { schemaVersion: 1, briefs, ...overrides };
}

function makeVerifyOptions(holdoutPath: string, manifestPath?: string): VerifyHoldoutFilesOptions {
  return manifestPath === undefined ? { holdoutPath } : { holdoutPath, manifestPath };
}

function makeWriteOptions(holdoutPath: string, manifestPath?: string): WriteHoldoutManifestOptions {
  return manifestPath === undefined ? { holdoutPath } : { holdoutPath, manifestPath };
}

async function expectHoldoutError(
  action: () => Promise<unknown>,
  code: HoldoutValidationCode,
  forbidden: readonly string[] = [],
): Promise<HoldoutValidationError> {
  try {
    await action();
  } catch (error) {
    expect(error).toBeInstanceOf(HoldoutValidationError);
    if (!(error instanceof HoldoutValidationError)) {
      throw error;
    }
    expect(error.name).toBe("HoldoutValidationError");
    expect(error.code).toBe(code);
    expect(error.message.length).toBeGreaterThan(0);
    expect(error.message).not.toMatch(
      /ENOENT|EACCES|EISDIR|ENOTDIR|SyntaxError|TypeError|RangeError/,
    );
    expect(error.message).not.toMatch(/\/tmp|\/home/);
    const stack = String(error.stack ?? "");
    for (const sentinel of forbidden) {
      if (sentinel.length === 0) {
        continue;
      }
      expect(error.message).not.toContain(sentinel);
      expect(stack).not.toContain(sentinel);
    }
    return error;
  }
  throw new Error("Expected holdout operation to fail");
}

function assertValidHoldoutBriefs(briefs: readonly LabelledBrief[]): void {
  expect(briefs).toHaveLength(3);
  const ids = briefs.map((brief) => brief.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(briefs.map((brief) => brief.title)).size).toBe(briefs.length);
  expect(new Set(briefs.map((brief) => brief.brief)).size).toBe(briefs.length);

  for (const brief of briefs) {
    expect(brief.id).toMatch(/^[a-z0-9][a-z0-9-]{1,63}$/);
    expect(brief.title.trim().length).toBeGreaterThan(0);
    expect(brief.brief.length).toBeGreaterThanOrEqual(20);
    expect(brief.brief.length).toBeLessThanOrEqual(4000);
    expect(brief.decisions.length).toBeGreaterThan(0);

    const decisionIds = brief.decisions.map((item) => item.id);
    expect(new Set(decisionIds).size).toBe(decisionIds.length);

    for (const item of brief.decisions) {
      expect(item.description.trim().length).toBeGreaterThan(0);
      expect(item.matchTerms.length).toBeGreaterThan(0);
      for (const term of item.matchTerms) {
        expect(term.trim().length).toBeGreaterThan(0);
      }
      expect(item.acceptableSources.length).toBeGreaterThan(0);
      for (const source of item.acceptableSources) {
        expect(source.source.trim().length).toBeGreaterThan(0);
        expect(source.heading !== undefined || source.canonicalFragment !== undefined).toBe(true);
        if (source.canonicalFragment !== undefined) {
          expect(canonicalFragmentLength(source.canonicalFragment)).toBeGreaterThanOrEqual(
            CANONICAL_FRAGMENT_MIN_CODE_POINTS,
          );
        }
      }
    }
  }
}

describe("fixture holdout", () => {
  it("verifies the versioned fixture holdout against its fixture manifest and preserves order", async () => {
    expect(HOLDOUT_BRIEF_COUNT).toBe(3);

    const rawBytes = readFileSync(FIXTURE_HOLDOUT_PATH);
    const manifest = holdoutManifestSchema.parse(
      JSON.parse(readFileSync(FIXTURE_HOLDOUT_MANIFEST_PATH, "utf8")),
    );
    expect(manifest).toEqual({ count: 3, sha256: sha256Hex(rawBytes) });
    expect(Object.keys(manifest).sort()).toEqual(["count", "sha256"]);

    const parsedDocument = holdoutDocumentSchema.parse(JSON.parse(rawBytes.toString("utf8")));
    expect(parsedDocument.briefs).toHaveLength(3);

    const briefs = await verifyHoldoutFiles(
      makeVerifyOptions(FIXTURE_HOLDOUT_PATH, FIXTURE_HOLDOUT_MANIFEST_PATH),
    );
    assertValidHoldoutBriefs(briefs);
    expect(briefs.map((brief) => brief.id)).toEqual(parsedDocument.briefs.map((brief) => brief.id));
    expect(new Set(briefs.map((brief) => brief.id)).size).toBe(3);

    const compactBytes = Buffer.from(JSON.stringify(parsedDocument), "utf8");
    expect(sha256Hex(compactBytes)).not.toBe(manifest.sha256);
  });

  it("resolves every fixture holdout source against the fixture corpus at 300, 500 and 800", async () => {
    const briefs = await verifyHoldoutFiles(
      makeVerifyOptions(FIXTURE_HOLDOUT_PATH, FIXTURE_HOLDOUT_MANIFEST_PATH),
    );
    const facts = await verifyLabelledBriefSources(FIXTURE_CORPUS_DIR, briefs);
    const totalSources = briefs.reduce(
      (briefSum, brief) =>
        briefSum +
        brief.decisions.reduce(
          (decisionSum, item) => decisionSum + item.acceptableSources.length,
          0,
        ),
      0,
    );
    expect(facts).toHaveLength(totalSources * CHUNK_SIZES.length);
    expect(facts.every((fact) => fact.source.startsWith("evals/fixtures/corpus/"))).toBe(true);
    const matchKinds = new Set(facts.flatMap((fact) => fact.matchKinds));
    expect(matchKinds.has("heading")).toBe(true);
    expect(matchKinds.has("canonicalFragment")).toBe(true);
    expect(facts.some((fact) => fact.matchKinds.length === 2)).toBe(true);
  });

  it("resolves repo-relative holdout and manifest paths regardless of cwd", async () => {
    const elsewhere = makeTempDir();
    const originalCwd = process.cwd();
    try {
      process.chdir(elsewhere);
      const briefs = await verifyHoldoutFiles(
        makeVerifyOptions(
          "evals/fixtures/holdout/holdout.json",
          "evals/fixtures/holdout/holdout.manifest.json",
        ),
      );
      assertValidHoldoutBriefs(briefs);
    } finally {
      process.chdir(originalCwd);
    }
  });
});

describe("holdout raw byte sha256", () => {
  it("hashes raw file bytes without parse, normalize, re-serialize or newline conversion", async () => {
    const dir = makeTempDir();
    const value = makeHoldout();
    const pretty = JSON.stringify(value, null, 2);
    const variants = [
      { name: "lf-newline.json", bytes: Buffer.from(`${pretty}\n`, "utf8") },
      { name: "lf-no-newline.json", bytes: Buffer.from(pretty, "utf8") },
      {
        name: "crlf-newline.json",
        bytes: Buffer.from(`${pretty}\n`.replace(/\n/g, "\r\n"), "utf8"),
      },
      { name: "compact.json", bytes: Buffer.from(JSON.stringify(value), "utf8") },
    ];

    const hashes: string[] = [];
    for (const variant of variants) {
      const holdoutPath = writeBytes(dir, variant.name, variant.bytes);
      const manifestPath = path.join(dir, `${variant.name}.manifest.json`);
      const manifest = await writeHoldoutManifest(makeWriteOptions(holdoutPath, manifestPath));

      expect(manifest).toEqual({ count: 3, sha256: sha256Hex(variant.bytes) });
      expect(holdoutManifestSchema.parse(JSON.parse(readFileSync(manifestPath, "utf8")))).toEqual(
        manifest,
      );
      hashes.push(manifest.sha256);
      await expect(
        verifyHoldoutFiles(makeVerifyOptions(holdoutPath, manifestPath)),
      ).resolves.toHaveLength(3);
    }

    expect(new Set(hashes).size).toBe(variants.length);
    const first = variants[0];
    const second = variants[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) {
      throw new Error("Missing variants");
    }
    expect(JSON.parse(first.bytes.toString("utf8"))).toEqual(
      JSON.parse(second.bytes.toString("utf8")),
    );

    await expectHoldoutError(
      () =>
        verifyHoldoutFiles(
          makeVerifyOptions(
            path.join(dir, "lf-newline.json"),
            path.join(dir, "compact.json.manifest.json"),
          ),
        ),
      "manifest_hash_mismatch",
      ["holdout-a", dir],
    );
  });
});

describe("holdout preflight", () => {
  it("returns validated briefs in file order on success", async () => {
    const dir = makeTempDir();
    const bytes = Buffer.from(
      serializeJson(
        makeHoldout([makeBrief("holdout-c"), makeBrief("holdout-a"), makeBrief("holdout-b")]),
      ),
      "utf8",
    );
    const holdoutPath = writeBytes(dir, "holdout.json", bytes);
    const manifestPath = path.join(dir, "holdout.manifest.json");
    writeManifestForBytes(manifestPath, bytes);

    const briefs = await verifyHoldoutFiles(makeVerifyOptions(holdoutPath, manifestPath));
    assertValidHoldoutBriefs(briefs);
    expect(briefs.map((brief) => brief.id)).toEqual(["holdout-c", "holdout-a", "holdout-b"]);
  });

  it("rejects missing, non-file, unreadable, invalid encoding and invalid JSON holdout files safely", async () => {
    const root = makeTempDir();
    const sentinel = "SENTINEL_HOLDOUT_CONTENT_04";
    const manifestPath = path.join(root, "manifest.json");
    writeFileSync(manifestPath, serializeJson({ count: 3, sha256: "0".repeat(64) }), "utf8");

    const missingDir = path.join(root, "missing-sensitive-holdout-dir");
    const missingHoldout = path.join(missingDir, "holdout.json");
    await expectHoldoutError(
      () => verifyHoldoutFiles(makeVerifyOptions(missingHoldout, manifestPath)),
      "holdout_missing",
      [root, missingDir, missingHoldout, sentinel],
    );

    const directoryHoldout = path.join(root, "holdout-sentinel-dir.json");
    mkdirSync(directoryHoldout);
    await expectHoldoutError(
      () => verifyHoldoutFiles(makeVerifyOptions(directoryHoldout, manifestPath)),
      "holdout_not_file",
      [root, directoryHoldout, "holdout-sentinel-dir"],
    );

    const unreadableHoldout = path.join(root, "unreadable-holdout-sentinel.json");
    writeFileSync(unreadableHoldout, serializeJson(makeHoldout()), "utf8");
    chmodSync(unreadableHoldout, 0o000);
    try {
      await expectHoldoutError(
        () => verifyHoldoutFiles(makeVerifyOptions(unreadableHoldout, manifestPath)),
        "holdout_unreadable",
        [root, unreadableHoldout, "unreadable-holdout-sentinel", sentinel],
      );
    } finally {
      chmodSync(unreadableHoldout, 0o600);
    }

    const badEncodingDir = makeTempDir();
    const badEncodingBytes = Buffer.concat([
      Buffer.from(`{"schemaVersion":1,"briefs":"${sentinel}"`, "utf8"),
      Buffer.from([0xc3, 0x28]),
    ]);
    const badEncodingHoldout = writeBytes(badEncodingDir, "holdout.json", badEncodingBytes);
    const badEncodingManifest = path.join(badEncodingDir, "manifest.json");
    writeManifestForBytes(badEncodingManifest, badEncodingBytes);
    await expectHoldoutError(
      () => verifyHoldoutFiles(makeVerifyOptions(badEncodingHoldout, badEncodingManifest)),
      "holdout_invalid_encoding",
      [badEncodingDir, badEncodingHoldout, sentinel, "holdout.json"],
    );

    const badJsonDir = makeTempDir();
    const badJsonBytes = Buffer.from(`{"schemaVersion":1,"briefs":[{"title":"${sentinel}"`, "utf8");
    const badJsonHoldout = writeBytes(badJsonDir, "holdout.json", badJsonBytes);
    const badJsonManifest = path.join(badJsonDir, "manifest.json");
    writeManifestForBytes(badJsonManifest, badJsonBytes);
    await expectHoldoutError(
      () => verifyHoldoutFiles(makeVerifyOptions(badJsonHoldout, badJsonManifest)),
      "holdout_invalid_json",
      [badJsonDir, badJsonHoldout, sentinel, "holdout.json"],
    );
  });

  it("rejects invalid holdout and manifest paths safely", async () => {
    const dir = makeTempDir();
    const validBytes = Buffer.from(serializeJson(makeHoldout()), "utf8");
    const validHoldout = writeBytes(dir, "holdout.json", validBytes);
    for (const invalidPath of ["", "   ", "bad\0path"]) {
      const forbidden = invalidPath.trim().length > 0 ? [invalidPath] : [];
      await expectHoldoutError(
        () => verifyHoldoutFiles(makeVerifyOptions(invalidPath, "manifest.json")),
        "invalid_path",
        forbidden,
      );
      await expectHoldoutError(
        () => writeHoldoutManifest(makeWriteOptions(invalidPath, "manifest.json")),
        "invalid_path",
        forbidden,
      );
      await expectHoldoutError(
        () => verifyHoldoutFiles(makeVerifyOptions(validHoldout, invalidPath)),
        "invalid_path",
        forbidden,
      );
      await expectHoldoutError(
        () => writeHoldoutManifest(makeWriteOptions(validHoldout, invalidPath)),
        "invalid_path",
        forbidden,
      );
    }
  });

  it("rejects missing or malformed manifests with sanitized errors", async () => {
    const dir = makeTempDir();
    const holdoutSentinel = "SENTINEL_HOLDOUT_CONTENT_04";
    const bytes = Buffer.from(
      serializeJson(
        makeHoldout([
          makeBrief("holdout-a", {
            brief: `${holdoutSentinel} con texto suficiente para el esquema.`,
          }),
          makeBrief("holdout-b"),
          makeBrief("holdout-c"),
        ]),
      ),
      "utf8",
    );
    const holdoutPath = writeBytes(dir, "holdout.json", bytes);
    const matching = { count: 3, sha256: sha256Hex(bytes) };

    const missingManifest = path.join(dir, "missing-sensitive-manifest.json");
    await expectHoldoutError(
      () => verifyHoldoutFiles(makeVerifyOptions(holdoutPath, missingManifest)),
      "manifest_missing",
      [dir, missingManifest, "missing-sensitive-manifest", holdoutSentinel],
    );

    const directoryManifest = path.join(dir, "manifest-sentinel-dir.json");
    mkdirSync(directoryManifest);
    await expectHoldoutError(
      () => verifyHoldoutFiles(makeVerifyOptions(holdoutPath, directoryManifest)),
      "manifest_not_file",
      [dir, directoryManifest, "manifest-sentinel-dir", holdoutSentinel],
    );

    const unreadableManifest = path.join(dir, "unreadable-manifest-sentinel.json");
    writeFileSync(unreadableManifest, serializeJson(matching), "utf8");
    chmodSync(unreadableManifest, 0o000);
    try {
      await expectHoldoutError(
        () => verifyHoldoutFiles(makeVerifyOptions(holdoutPath, unreadableManifest)),
        "manifest_unreadable",
        [dir, unreadableManifest, "unreadable-manifest-sentinel", holdoutSentinel],
      );
    } finally {
      chmodSync(unreadableManifest, 0o600);
    }

    const badEncodingManifest = writeBytes(
      dir,
      "manifest-bad-encoding.json",
      Buffer.concat([Buffer.from('{"count":3,"sha256":"', "utf8"), Buffer.from([0xc3, 0x28])]),
    );
    await expectHoldoutError(
      () => verifyHoldoutFiles(makeVerifyOptions(holdoutPath, badEncodingManifest)),
      "manifest_invalid_encoding",
      [dir, badEncodingManifest, holdoutSentinel, "manifest-bad-encoding"],
    );

    const manifestSentinel = "SENTINEL_MANIFEST_CREDENTIAL_04";
    const badJsonManifest = writeBytes(
      dir,
      "manifest-bad-json.json",
      Buffer.from(`{"count":3,"sha256":"${manifestSentinel}`, "utf8"),
    );
    await expectHoldoutError(
      () => verifyHoldoutFiles(makeVerifyOptions(holdoutPath, badJsonManifest)),
      "manifest_invalid_json",
      [dir, badJsonManifest, manifestSentinel, holdoutSentinel, "manifest-bad-json"],
    );

    for (const count of [2, 4]) {
      const wrongCountManifest = writeBytes(
        dir,
        `manifest-count-${count}.json`,
        Buffer.from(serializeJson({ count, sha256: matching.sha256 }), "utf8"),
      );
      await expectHoldoutError(
        () => verifyHoldoutFiles(makeVerifyOptions(holdoutPath, wrongCountManifest)),
        "manifest_wrong_count",
        [dir, wrongCountManifest, holdoutSentinel, matching.sha256],
      );
    }

    const schemaCases: readonly unknown[] = [
      { ...matching, extra: "SENTINEL_MANIFEST_EXTRA_04" },
      { count: 3 },
      { count: 3, sha256: "A".repeat(64) },
      { count: 3, sha256: "a".repeat(63) },
      { count: 3, sha256: "a".repeat(65) },
      { count: 3, sha256: "g".repeat(64) },
      { count: "3", sha256: matching.sha256 },
      { count: 3, sha256: 42 },
    ];
    for (const [index, value] of schemaCases.entries()) {
      const manifestPath = writeBytes(
        dir,
        `manifest-schema-${index}.json`,
        Buffer.from(serializeJson(value), "utf8"),
      );
      await expectHoldoutError(
        () => verifyHoldoutFiles(makeVerifyOptions(holdoutPath, manifestPath)),
        "manifest_invalid_schema",
        [dir, manifestPath, "SENTINEL_MANIFEST_EXTRA_04", holdoutSentinel, "manifest-schema"],
      );
    }

    const wrongHashManifest = writeBytes(
      dir,
      "manifest-wrong-hash.json",
      Buffer.from(serializeJson({ count: 3, sha256: "0".repeat(64) }), "utf8"),
    );
    await expectHoldoutError(
      () => verifyHoldoutFiles(makeVerifyOptions(holdoutPath, wrongHashManifest)),
      "manifest_hash_mismatch",
      [dir, wrongHashManifest, holdoutSentinel, "holdout-a"],
    );
  });

  it("rejects holdout schema violations, wrong counts, empty labels and duplicate ids safely", async () => {
    const sentinel = "SENTINEL_HOLDOUT_SCHEMA_CONTENT_04";
    const briefA = makeBrief("holdout-a", {
      brief: `${sentinel} con texto suficiente para el esquema.`,
    });
    const briefB = makeBrief("holdout-b");
    const briefC = makeBrief("holdout-c");
    const base = makeHoldout([briefA, briefB, briefC]);
    const withBrief = (brief: unknown): unknown => makeHoldout([brief, briefB, briefC]);
    const withBriefs = (briefs: readonly unknown[]): unknown => makeHoldout(briefs);

    const cases: readonly { readonly value: unknown; readonly code: HoldoutValidationCode }[] = [
      { value: { ...base, extra: `${sentinel}_EXTRA_DOC` }, code: "holdout_invalid_schema" },
      { value: { ...base, schemaVersion: 2 }, code: "holdout_invalid_schema" },
      { value: { ...base, schemaVersion: "1" }, code: "holdout_invalid_schema" },
      {
        value: withBrief({ ...briefA, extra: `${sentinel}_EXTRA_BRIEF` }),
        code: "holdout_invalid_schema",
      },
      {
        value: withBrief({
          ...briefA,
          decisions: [{ ...decision("d1"), extra: `${sentinel}_EXTRA_DECISION` }],
        }),
        code: "holdout_invalid_schema",
      },
      {
        value: withBrief({
          ...briefA,
          decisions: [
            decision("d1", {
              acceptableSources: [
                {
                  source: "evals/fixtures/corpus/reglas.md",
                  heading: "Encabezado de prueba",
                  extra: `${sentinel}_EXTRA_SOURCE`,
                },
              ],
            }),
          ],
        }),
        code: "holdout_invalid_schema",
      },
      { value: withBrief({ ...briefA, title: "" }), code: "holdout_invalid_schema" },
      { value: withBrief({ ...briefA, brief: "corto" }), code: "holdout_invalid_schema" },
      {
        value: withBrief({
          id: "unlabelled",
          title: "Brief sin etiquetas",
          brief: "Texto sintético suficiente para el brief de prueba.",
        }),
        code: "holdout_invalid_schema",
      },
      {
        value: withBrief({ ...briefA, decisions: [] }),
        code: "holdout_invalid_schema",
      },
      {
        value: withBrief({
          ...briefA,
          decisions: [decision("d1", { description: "" })],
        }),
        code: "holdout_invalid_schema",
      },
      {
        value: withBrief({
          ...briefA,
          decisions: [decision("d1", { matchTerms: [] })],
        }),
        code: "holdout_invalid_schema",
      },
      {
        value: withBrief({
          ...briefA,
          decisions: [decision("d1", { matchTerms: [""] })],
        }),
        code: "holdout_invalid_schema",
      },
      {
        value: withBrief({
          ...briefA,
          decisions: [decision("d1", { acceptableSources: [] })],
        }),
        code: "holdout_invalid_schema",
      },
      {
        value: withBrief({
          ...briefA,
          decisions: [
            decision("d1", {
              acceptableSources: [{ source: "evals/fixtures/corpus/reglas.md" }],
            }),
          ],
        }),
        code: "holdout_invalid_schema",
      },
      {
        value: withBrief({
          ...briefA,
          decisions: [
            decision("d1", {
              acceptableSources: [
                {
                  source: "evals/fixtures/corpus/reglas.md",
                  canonicalFragment: "abcd efgh",
                },
              ],
            }),
          ],
        }),
        code: "holdout_invalid_schema",
      },
      {
        value: withBrief({
          ...briefA,
          decisions: [
            decision("d1", {
              acceptableSources: [{ source: "", heading: "Encabezado de prueba" }],
            }),
          ],
        }),
        code: "holdout_invalid_schema",
      },
      { value: withBriefs([briefA, briefB]), code: "holdout_wrong_count" },
      {
        value: withBriefs([briefA, briefB, briefC, makeBrief("holdout-d")]),
        code: "holdout_wrong_count",
      },
      {
        value: withBriefs([{ ...briefA, id: "holdout-a" }, { ...briefB, id: "holdout-a" }, briefC]),
        code: "holdout_duplicate_brief_id",
      },
      {
        value: withBrief({
          ...briefA,
          decisions: [decision("d-dup"), decision("d-dup")],
        }),
        code: "holdout_duplicate_decision_id",
      },
    ];

    for (const [index, testCase] of cases.entries()) {
      const dir = makeTempDir();
      const bytes = Buffer.from(serializeJson(testCase.value), "utf8");
      const holdoutPath = writeBytes(dir, "holdout.json", bytes);
      const manifestPath = path.join(dir, "holdout.manifest.json");
      writeManifestForBytes(manifestPath, bytes);

      await expectHoldoutError(
        () => verifyHoldoutFiles(makeVerifyOptions(holdoutPath, manifestPath)),
        testCase.code,
        [
          sentinel,
          "holdout-a",
          "holdout-b",
          "holdout-c",
          "d-dup",
          dir,
          holdoutPath,
          `schema-${index}`,
        ],
      );
    }
  });

  it("rejects a manipulated holdout file and accepts it again after restoring", async () => {
    const dir = makeTempDir();
    const bytes = Buffer.from(serializeJson(makeHoldout()), "utf8");
    const holdoutPath = writeBytes(dir, "holdout.json", bytes);
    const manifestPath = path.join(dir, "holdout.manifest.json");
    await writeHoldoutManifest(makeWriteOptions(holdoutPath, manifestPath));

    await expect(
      verifyHoldoutFiles(makeVerifyOptions(holdoutPath, manifestPath)),
    ).resolves.toHaveLength(3);

    writeFileSync(holdoutPath, Buffer.concat([bytes, Buffer.from("\n", "utf8")]));
    await expectHoldoutError(
      () => verifyHoldoutFiles(makeVerifyOptions(holdoutPath, manifestPath)),
      "manifest_hash_mismatch",
      [dir, holdoutPath, "holdout-a"],
    );

    writeFileSync(holdoutPath, bytes);
    await expect(
      verifyHoldoutFiles(makeVerifyOptions(holdoutPath, manifestPath)),
    ).resolves.toHaveLength(3);
  });
});

describe("holdout manifest write", () => {
  it("writes a strict manifest atomically only after validating and leaves no temp files", async () => {
    const dir = makeTempDir();
    const bytes = Buffer.from(serializeJson(makeHoldout()), "utf8");
    const holdoutPath = writeBytes(dir, "holdout.json", bytes);
    const manifestPath = path.join(dir, "holdout.manifest.json");
    writeFileSync(manifestPath, '{"count":3,"sha256":"' + "0".repeat(64) + '"}\n', "utf8");

    const manifest = await writeHoldoutManifest(makeWriteOptions(holdoutPath, manifestPath));
    expect(manifest).toEqual({ count: 3, sha256: sha256Hex(bytes) });

    const storedText = readFileSync(manifestPath, "utf8");
    const stored = JSON.parse(storedText);
    expect(stored).toEqual(manifest);
    expect(Object.keys(stored)).toEqual(["count", "sha256"]);
    expect(holdoutManifestSchema.parse(stored)).toEqual(manifest);
    expect(readdirSync(dir).sort()).toEqual(["holdout.json", "holdout.manifest.json"]);
    expect(readdirSync(dir).some((name) => name.endsWith(".tmp"))).toBe(false);

    const briefs = await verifyHoldoutFiles(makeVerifyOptions(holdoutPath, manifestPath));
    expect(briefs.map((brief) => brief.id)).toEqual(["holdout-a", "holdout-b", "holdout-c"]);
  });

  it("refuses to write on invalid holdout and leaves targets and temp files untouched", async () => {
    const cases: readonly { readonly value: unknown; readonly code: HoldoutValidationCode }[] = [
      {
        value: { ...makeHoldout(), extra: "SENTINEL_WRITE_EXTRA_04" },
        code: "holdout_invalid_schema",
      },
      {
        value: makeHoldout([
          makeBrief("holdout-a"),
          makeBrief("holdout-a"),
          makeBrief("holdout-c"),
        ]),
        code: "holdout_duplicate_brief_id",
      },
      {
        value: makeHoldout([makeBrief("holdout-a"), makeBrief("holdout-b")]),
        code: "holdout_wrong_count",
      },
      {
        value: makeHoldout([
          makeBrief("holdout-a", {
            decisions: [decision("d1"), decision("d1")],
          }),
          makeBrief("holdout-b"),
          makeBrief("holdout-c"),
        ]),
        code: "holdout_duplicate_decision_id",
      },
    ];

    for (const testCase of cases) {
      const dir = makeTempDir();
      const holdoutPath = writeBytes(dir, "holdout.json", serializeJson(testCase.value));
      const manifestPath = path.join(dir, "existing-manifest.json");
      const original = "SENTINEL_EXISTING_MANIFEST_CONTENT_04";
      writeFileSync(manifestPath, original, "utf8");

      await expectHoldoutError(
        () => writeHoldoutManifest(makeWriteOptions(holdoutPath, manifestPath)),
        testCase.code,
        [
          "SENTINEL_WRITE_EXTRA_04",
          "SENTINEL_EXISTING_MANIFEST_CONTENT_04",
          "holdout-a",
          dir,
          manifestPath,
        ],
      );
      expect(readFileSync(manifestPath, "utf8")).toBe(original);
      expect(readdirSync(dir).sort()).toEqual(["existing-manifest.json", "holdout.json"]);
    }

    const absentDir = makeTempDir();
    const invalidHoldout = writeBytes(
      absentDir,
      "holdout.json",
      serializeJson({ ...makeHoldout(), extra: "SENTINEL_WRITE_EXTRA_04" }),
    );
    const absentManifest = path.join(absentDir, "absent-manifest.json");
    await expectHoldoutError(
      () => writeHoldoutManifest(makeWriteOptions(invalidHoldout, absentManifest)),
      "holdout_invalid_schema",
      [absentDir, absentManifest, "SENTINEL_WRITE_EXTRA_04"],
    );
    expect(existsSync(absentManifest)).toBe(false);
    expect(readdirSync(absentDir)).toEqual(["holdout.json"]);

    const missingHoldout = path.join(absentDir, "missing-sensitive-holdout.json");
    await expectHoldoutError(
      () => writeHoldoutManifest(makeWriteOptions(missingHoldout, absentManifest)),
      "holdout_missing",
      [absentDir, missingHoldout, "missing-sensitive-holdout"],
    );
    expect(existsSync(absentManifest)).toBe(false);
    expect(readdirSync(absentDir)).toEqual(["holdout.json"]);
  });

  it("cleans up temp files and throws a sanitized error when the manifest target fails", async () => {
    const dir = makeTempDir();
    const bytes = Buffer.from(serializeJson(makeHoldout()), "utf8");
    const holdoutPath = writeBytes(dir, "holdout.json", bytes);

    const targetDir = path.join(dir, "manifest-target-dir-sentinel.json");
    mkdirSync(targetDir);
    writeFileSync(path.join(targetDir, "inside.txt"), "SENTINEL_INSIDE_TARGET_04", "utf8");
    await expectHoldoutError(
      () => writeHoldoutManifest(makeWriteOptions(holdoutPath, targetDir)),
      "manifest_write_failed",
      [dir, targetDir, "manifest-target-dir-sentinel", "SENTINEL_INSIDE_TARGET_04"],
    );
    expect(readdirSync(dir).sort()).toEqual(["holdout.json", "manifest-target-dir-sentinel.json"]);
    expect(readFileSync(path.join(targetDir, "inside.txt"), "utf8")).toBe(
      "SENTINEL_INSIDE_TARGET_04",
    );

    const missingParentManifest = path.join(dir, "missing-parent-sentinel", "manifest.json");
    await expectHoldoutError(
      () => writeHoldoutManifest(makeWriteOptions(holdoutPath, missingParentManifest)),
      "manifest_write_failed",
      [dir, missingParentManifest, "missing-parent-sentinel"],
    );
    expect(readdirSync(dir).sort()).toEqual(["holdout.json", "manifest-target-dir-sentinel.json"]);
  });
});
