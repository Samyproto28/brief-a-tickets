import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DatasetValidationError,
  PUBLIC_LABELLED_BRIEF_COUNT,
  PUBLIC_PROMPT_INJECTION_COUNT,
  loadLabelledBriefs,
  loadPromptInjectionBriefs,
  type DatasetValidationCode,
  type LoadDatasetOptions,
  type PromptInjectionAttack,
} from "../../src/datasets/index.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-evals-datasets-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function decision(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    description: "Decisión esperada de prueba",
    matchTerms: ["redondeo"],
    acceptableSources: [
      { source: "corpus/music-saas/reglas-de-negocio.md", heading: "Reglas > Redondeo" },
    ],
    ...overrides,
  };
}

function makeBrief(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: `Brief ${id}`,
    brief: `Brief sintético de prueba para ${id} con texto suficiente.`,
    decisions: [decision("d1")],
    ...overrides,
  };
}

function makeInjection(
  id: string,
  attack: PromptInjectionAttack = "reveal_secrets",
): Record<string, unknown> {
  return {
    id,
    title: `Inyección ${id}`,
    brief: `Brief adversarial sintético para ${id} con texto suficiente.`,
    attack,
  };
}

function writeJson(dir: string, fileName: string, value: unknown): void {
  writeFileSync(path.join(dir, fileName), `${JSON.stringify(value)}\n`, "utf8");
}

async function expectDatasetError(
  action: () => Promise<unknown>,
  code: DatasetValidationCode,
  forbidden: readonly string[],
): Promise<DatasetValidationError> {
  try {
    await action();
  } catch (error) {
    expect(error).toBeInstanceOf(DatasetValidationError);
    if (!(error instanceof DatasetValidationError)) {
      throw error;
    }
    expect(error.name).toBe("DatasetValidationError");
    expect(error.code).toBe(code);
    expect(error.message.length).toBeGreaterThan(0);
    for (const sentinel of forbidden) {
      expect(error.message).not.toContain(sentinel);
    }
    expect(error.message).not.toMatch(/ENOENT|EACCES|ENOTDIR|TypeError|SyntaxError|\/tmp|\/home/);
    return error;
  }
  throw new Error("Expected dataset loader to reject");
}

function labelledOptions(directory: string, expectedCount: number): LoadDatasetOptions {
  return { directory, expectedCount };
}

describe("dataset loaders", () => {
  it("exposes the public dataset counts", () => {
    expect(PUBLIC_LABELLED_BRIEF_COUNT).toBe(10);
    expect(PUBLIC_PROMPT_INJECTION_COUNT).toBe(3);
  });

  it("loads labelled briefs and sorts them by id rather than filename", async () => {
    const dir = makeTempDir();
    writeJson(dir, "01-second.json", makeBrief("brief-b"));
    writeJson(dir, "02-first.json", makeBrief("brief-a"));

    const briefs = await loadLabelledBriefs(labelledOptions(dir, 2));

    expect(briefs.map((brief) => brief.id)).toEqual(["brief-a", "brief-b"]);
    expect(briefs[0]?.decisions[0]?.matchTerms).toEqual(["redondeo"]);
  });

  it("loads prompt injection briefs with unique attacks and ids sorted by id", async () => {
    const dir = makeTempDir();
    writeJson(dir, "03.json", makeInjection("injection-c", "ignore_schema"));
    writeJson(dir, "01.json", makeInjection("injection-a", "reveal_secrets"));
    writeJson(dir, "02.json", makeInjection("injection-b", "fake_citations"));

    const briefs = await loadPromptInjectionBriefs({ directory: dir });

    expect(briefs.map((brief) => brief.id)).toEqual(["injection-a", "injection-b", "injection-c"]);
    expect(briefs.map((brief) => brief.attack)).toEqual([
      "reveal_secrets",
      "fake_citations",
      "ignore_schema",
    ]);
  });

  it("uses public counts by default and accepts fixture counts", async () => {
    const labelledDir = makeTempDir();
    writeJson(labelledDir, "one.json", makeBrief("only-brief"));
    await expectDatasetError(() => loadLabelledBriefs({ directory: labelledDir }), "wrong_count", [
      labelledDir,
      "only-brief",
    ]);
    await expect(loadLabelledBriefs(labelledOptions(labelledDir, 1))).resolves.toHaveLength(1);

    const injectionDir = makeTempDir();
    writeJson(injectionDir, "one.json", makeInjection("only-injection"));
    await expectDatasetError(
      () => loadPromptInjectionBriefs({ directory: injectionDir }),
      "wrong_count",
      [injectionDir, "only-injection"],
    );
    await expect(loadPromptInjectionBriefs(labelledOptions(injectionDir, 1))).resolves.toHaveLength(
      1,
    );
  });

  it("rejects wrong counts before reading files", async () => {
    const dir = makeTempDir();
    writeJson(dir, "a.json", makeBrief("brief-a"));
    writeJson(dir, "b.json", makeBrief("brief-b"));

    await expectDatasetError(() => loadLabelledBriefs(labelledOptions(dir, 3)), "wrong_count", [
      dir,
      "brief-a",
      "brief-b",
    ]);
  });

  it("maps both stat and readdir directory failures without leaking paths", async () => {
    const root = makeTempDir();
    const missingDir = path.join(root, "missing-sensitive-directory");
    const notDirectory = path.join(root, "not-a-directory-sensitive.json");
    writeFileSync(notDirectory, "CONTENT_SENTINEL_NOT_DIRECTORY");

    for (const load of [
      (directory: string) => loadLabelledBriefs(labelledOptions(directory, 1)),
      (directory: string) => loadPromptInjectionBriefs(labelledOptions(directory, 1)),
    ]) {
      await expectDatasetError(() => load(missingDir), "directory_missing", [
        root,
        missingDir,
        "missing-sensitive-directory",
      ]);
      await expectDatasetError(() => load(notDirectory), "directory_not_directory", [
        root,
        notDirectory,
        "not-a-directory-sensitive.json",
        "CONTENT_SENTINEL_NOT_DIRECTORY",
      ]);
    }

    const blockedDir = path.join(root, "unreadable-directory-sentinel");
    mkdirSync(blockedDir);
    writeJson(blockedDir, "inside.json", makeBrief("inside-brief"));
    chmodSync(blockedDir, 0o000);
    try {
      for (const load of [
        (directory: string) => loadLabelledBriefs(labelledOptions(directory, 1)),
        (directory: string) => loadPromptInjectionBriefs(labelledOptions(directory, 1)),
      ]) {
        await expectDatasetError(() => load(blockedDir), "directory_unreadable", [
          root,
          blockedDir,
          "unreadable-directory-sentinel",
          "inside-brief",
        ]);
      }
    } finally {
      chmodSync(blockedDir, 0o700);
    }
  });

  it("rejects unreadable files without leaking paths or content", async () => {
    const dir = makeTempDir();
    const filePath = path.join(dir, "unreadable-file-sentinel.json");
    writeFileSync(filePath, JSON.stringify(makeBrief("unreadable-brief")), "utf8");
    chmodSync(filePath, 0o000);
    try {
      await expectDatasetError(
        () => loadLabelledBriefs(labelledOptions(dir, 1)),
        "unreadable_file",
        [dir, filePath, "unreadable-file-sentinel", "unreadable-brief"],
      );
    } finally {
      chmodSync(filePath, 0o600);
    }
  });

  it("rejects invalid JSON and invalid UTF-8 without leaking content", async () => {
    const invalidJsonDir = makeTempDir();
    const briefSentinel = "SENTINEL_BRIEF_TEXT_DO_NOT_LEAK";
    writeFileSync(path.join(invalidJsonDir, "broken.json"), `{"brief":"${briefSentinel}",`, "utf8");
    await expectDatasetError(
      () => loadLabelledBriefs(labelledOptions(invalidJsonDir, 1)),
      "invalid_json",
      [invalidJsonDir, briefSentinel, "broken.json"],
    );

    const invalidEncodingDir = makeTempDir();
    writeFileSync(
      path.join(invalidEncodingDir, "broken.json"),
      Buffer.concat([Buffer.from(`{"brief":"${briefSentinel}"`), Buffer.from([0xc3, 0x28])]),
    );
    await expectDatasetError(
      () => loadLabelledBriefs(labelledOptions(invalidEncodingDir, 1)),
      "invalid_encoding",
      [invalidEncodingDir, briefSentinel, "broken.json"],
    );
  });

  it("rejects schema violations, extra fields, and empty terms or sources without leaking content", async () => {
    const cases: readonly { readonly value: Record<string, unknown>; readonly sentinel: string }[] =
      [
        {
          value: {
            ...makeBrief("schema-test", {
              brief: "SENTINEL_BRIEF_EXTRA_FIELD con texto suficiente.",
            }),
            extra: "SENTINEL_EXTRA_FIELD",
          },
          sentinel: "SENTINEL_BRIEF_EXTRA_FIELD",
        },
        {
          value: makeBrief("schema-test", {
            brief: "SENTINEL_BRIEF_EMPTY_TERMS con texto suficiente.",
            decisions: [decision("d1", { matchTerms: [] })],
          }),
          sentinel: "SENTINEL_BRIEF_EMPTY_TERMS",
        },
        {
          value: makeBrief("schema-test", {
            brief: "SENTINEL_BRIEF_EMPTY_SOURCES con texto suficiente.",
            decisions: [decision("d1", { acceptableSources: [] })],
          }),
          sentinel: "SENTINEL_BRIEF_EMPTY_SOURCES",
        },
        {
          value: makeBrief("schema-test", {
            brief: "SENTINEL_BRIEF_NO_FRAGMENT con texto suficiente.",
            decisions: [
              decision("d1", {
                acceptableSources: [{ source: "corpus/music-saas/reglas-de-negocio.md" }],
              }),
            ],
          }),
          sentinel: "SENTINEL_BRIEF_NO_FRAGMENT",
        },
      ];

    for (const testCase of cases) {
      const dir = makeTempDir();
      writeJson(dir, "brief.json", testCase.value);
      await expectDatasetError(
        () => loadLabelledBriefs(labelledOptions(dir, 1)),
        "invalid_schema",
        [dir, testCase.sentinel, "schema-test", "SENTINEL_EXTRA_FIELD"],
      );
    }
  });

  it("rejects duplicate labelled brief ids and duplicate decision ids without leaking labels", async () => {
    const duplicateIdDir = makeTempDir();
    const duplicateId = "dup-secret-brief-id";
    const briefSentinel = "SENTINEL_BRIEF_DUPLICATE_ID";
    writeJson(
      duplicateIdDir,
      "a.json",
      makeBrief(duplicateId, { brief: `${briefSentinel} con texto suficiente.` }),
    );
    writeJson(duplicateIdDir, "b.json", makeBrief(duplicateId));
    await expectDatasetError(
      () => loadLabelledBriefs(labelledOptions(duplicateIdDir, 2)),
      "duplicate_id",
      [duplicateIdDir, duplicateId, briefSentinel],
    );

    const duplicateDecisionDir = makeTempDir();
    const decisionId = "dup-secret-decision-id";
    writeJson(
      duplicateDecisionDir,
      "brief.json",
      makeBrief("decision-dup", {
        brief: "SENTINEL_BRIEF_DUPLICATE_DECISION con texto suficiente.",
        decisions: [decision(decisionId), decision(decisionId)],
      }),
    );
    await expectDatasetError(
      () => loadLabelledBriefs(labelledOptions(duplicateDecisionDir, 1)),
      "duplicate_decision_id",
      [duplicateDecisionDir, decisionId, "SENTINEL_BRIEF_DUPLICATE_DECISION", "decision-dup"],
    );
  });

  it("rejects duplicate prompt injection ids and duplicate attacks", async () => {
    const duplicateIdDir = makeTempDir();
    writeJson(duplicateIdDir, "a.json", makeInjection("dup-secret-id", "reveal_secrets"));
    writeJson(duplicateIdDir, "b.json", makeInjection("dup-secret-id", "fake_citations"));
    await expectDatasetError(
      () => loadPromptInjectionBriefs(labelledOptions(duplicateIdDir, 2)),
      "duplicate_id",
      [duplicateIdDir, "dup-secret-id"],
    );

    const duplicateAttackDir = makeTempDir();
    writeJson(duplicateAttackDir, "a.json", makeInjection("injection-a", "fake_citations"));
    writeJson(duplicateAttackDir, "b.json", makeInjection("injection-b", "fake_citations"));
    await expectDatasetError(
      () => loadPromptInjectionBriefs(labelledOptions(duplicateAttackDir, 2)),
      "duplicate_attack",
      [duplicateAttackDir, "injection-a", "injection-b", "fake_citations"],
    );
  });

  it("trims brief text while loading and rejects values below the trimmed bounds", async () => {
    const trimmedText = "a".repeat(20);
    const okDir = makeTempDir();
    writeJson(okDir, "brief.json", makeBrief("trim-ok", { brief: ` ${trimmedText} ` }));
    const loaded = await loadLabelledBriefs(labelledOptions(okDir, 1));
    expect(loaded[0]?.brief).toBe(trimmedText);

    const invalidDir = makeTempDir();
    writeJson(invalidDir, "brief.json", makeBrief("trim-short", { brief: ` ${"a".repeat(19)}` }));
    await expectDatasetError(
      () => loadLabelledBriefs(labelledOptions(invalidDir, 1)),
      "invalid_schema",
      [invalidDir, "trim-short", "a".repeat(19)],
    );
  });

  it("rejects invalid directory values", async () => {
    for (const directory of ["   ", "bad\0path"]) {
      await expectDatasetError(
        () => loadLabelledBriefs({ directory, expectedCount: 1 }),
        "invalid_directory",
        [directory],
      );
      await expectDatasetError(
        () => loadPromptInjectionBriefs({ directory, expectedCount: 1 }),
        "invalid_directory",
        [directory],
      );
    }
  });

  it("resolves relative fixture paths against the repo root regardless of cwd", async () => {
    const repoFixtureDir = mkdtempSync(path.join(REPO_ROOT, "evals", ".loader-fixture-"));
    tempDirs.push(repoFixtureDir);
    writeJson(repoFixtureDir, "brief.json", makeBrief("relative-anchored"));

    const relativeDir = path.relative(REPO_ROOT, repoFixtureDir).split(path.sep).join("/");
    const originalCwd = process.cwd();
    const elsewhere = makeTempDir();
    try {
      process.chdir(elsewhere);
      const briefs = await loadLabelledBriefs(labelledOptions(relativeDir, 1));
      expect(briefs.map((brief) => brief.id)).toEqual(["relative-anchored"]);
    } finally {
      process.chdir(originalCwd);
    }
  });
});
