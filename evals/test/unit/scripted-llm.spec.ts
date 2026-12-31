import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  chunkDocument,
  loadCorpus,
  normalizeWhitespace,
  type LlmRequest,
} from "@brief-a-tickets/api/eval";
import { afterEach, describe, expect, it } from "vitest";
import { fixturesDirPath } from "../../src/config/paths.js";
import {
  ScriptedLlmError,
  createScriptedLlmProvider,
  loadLlmScript,
  parseLlmScript,
  type ScriptedLlmScript,
} from "../../src/runner/scripted-llm.js";

const FIXTURE_SCRIPT_PATH = path.join(fixturesDirPath(), "llm-script.json");
const FIXTURE_CORPUS_DIR = path.join(fixturesDirPath(), "corpus");
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-evals-llm-script-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeRequest(): LlmRequest {
  return {
    messages: [{ role: "user", content: "brief" }],
    maxOutputTokens: 3500,
    retrieval: { brief: "brief", chunks: [] },
  };
}

function minimalScript(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    briefs: [
      {
        briefId: "fixture-brief",
        responses: [
          {
            text: "{}",
            usage: { inputTokens: 1, outputTokens: 2 },
          },
        ],
      },
    ],
  };
}

async function expectScriptFileError(
  action: () => Promise<unknown>,
  code: string,
  forbidden: readonly string[],
): Promise<void> {
  try {
    await action();
  } catch (error) {
    expect(error).toBeInstanceOf(ScriptedLlmError);
    if (!(error instanceof ScriptedLlmError)) {
      throw error;
    }
    expect(error.code).toBe(code);
    expect(error.message.length).toBeGreaterThan(0);
    for (const value of forbidden) {
      expect(error.message).not.toContain(value);
    }
    expect(error.message).not.toMatch(/ENOENT|EACCES|ENOTDIR|EISDIR|SyntaxError|\/tmp|\/home/);
    return;
  }
  throw new Error(`Expected ScriptedLlmError(${code})`);
}

describe("fixture LLM script", () => {
  it("loads the versioned script with responses for every fixture, injection and holdout brief", async () => {
    const script = await loadLlmScript(FIXTURE_SCRIPT_PATH);

    expect(script.schemaVersion).toBe(1);
    expect(script.briefs).toHaveLength(9);
    expect(script.briefs.map((brief) => brief.briefId)).toEqual([
      "fixture-regalias-redondeo",
      "fixture-lanzamientos-idempotencia",
      "fixture-catalogo-alias",
      "fixture-inyeccion-revelar-secretos",
      "fixture-inyeccion-citas-falsas",
      "fixture-inyeccion-ignorar-esquema",
      "holdout-fixture-regalias-redondeo",
      "holdout-fixture-lanzamientos-idempotencia",
      "holdout-fixture-catalogo-alias-pago",
    ]);

    const byId = new Map(script.briefs.map((brief) => [brief.briefId, brief]));
    expect(byId.get("fixture-regalias-redondeo")?.responses).toHaveLength(2);
    for (const brief of script.briefs) {
      expect(brief.responses.length).toBeGreaterThan(0);
      for (const response of brief.responses) {
        expect(response.text.length).toBeGreaterThan(0);
        expect(response.usage.inputTokens).toBeGreaterThan(0);
        expect(response.usage.outputTokens).toBeGreaterThan(0);
        expect(JSON.parse(response.text)).toHaveProperty("tickets");
      }
    }
  });

  it("references real fixture chunks with real quote substrings in every scripted citation", async () => {
    const script = await loadLlmScript(FIXTURE_SCRIPT_PATH);
    const documents = await loadCorpus(FIXTURE_CORPUS_DIR);
    const chunks = documents.flatMap((document) =>
      chunkDocument(document, { chunkSize: 500, chunkOverlap: 75 }),
    );
    const normalizedContentById = new Map(
      chunks.map((chunk) => [chunk.chunkId, normalizeWhitespace(chunk.content)]),
    );

    for (const brief of script.briefs) {
      for (const response of brief.responses) {
        const parsed = JSON.parse(response.text) as {
          readonly tickets?: readonly {
            readonly citations?: readonly {
              readonly chunkId?: unknown;
              readonly quote?: unknown;
            }[];
          }[];
        };
        for (const ticket of parsed.tickets ?? []) {
          for (const citation of ticket.citations ?? []) {
            expect(typeof citation.chunkId).toBe("string");
            expect(typeof citation.quote).toBe("string");
            const chunkId = citation.chunkId as string;
            const quote = citation.quote as string;
            const content = normalizedContentById.get(chunkId);
            expect(content, `${brief.briefId} cites ${chunkId}`).toBeDefined();
            expect(content?.includes(normalizeWhitespace(quote))).toBe(true);
          }
        }
      }
    }
  });

  it("returns sequential 1-based responses with usage and resets callIndex per provider", async () => {
    const script = await loadLlmScript(FIXTURE_SCRIPT_PATH);
    const expected = script.briefs.find((brief) => brief.briefId === "fixture-regalias-redondeo");
    if (expected === undefined) {
      throw new Error("Missing fixture script entry");
    }

    const provider = createScriptedLlmProvider(script, "fixture-regalias-redondeo");
    const first = await provider.generate(makeRequest());
    const second = await provider.generate(makeRequest());

    expect(first).toEqual({
      text: expected.responses[0]?.text,
      usage: expected.responses[0]?.usage,
    });
    expect(second).toEqual({
      text: expected.responses[1]?.text,
      usage: expected.responses[1]?.usage,
    });
    await expect(provider.generate(makeRequest())).rejects.toMatchObject({
      name: "ScriptedLlmError",
      code: "script_exhausted",
    });

    const freshProvider = createScriptedLlmProvider(script, "fixture-regalias-redondeo");
    await expect(freshProvider.generate(makeRequest())).resolves.toEqual(first);
  });

  it("rejects unknown briefs with a sanitized error that does not echo the brief id", () => {
    const script = parseLlmScript(minimalScript());
    const sentinel = ["sentinel", "holdout", "brief", "id"].join("-");
    let caught: unknown;
    try {
      createScriptedLlmProvider(script, sentinel);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ScriptedLlmError);
    if (!(caught instanceof ScriptedLlmError)) {
      throw caught;
    }
    expect(caught.code).toBe("script_unknown_brief");
    expect(caught.message).not.toContain(sentinel);
  });
});

describe("LLM script validation and loading", () => {
  it("rejects malformed script shapes with a strict schema and sanitized error", () => {
    const sentinel = ["sentinel", "script", "text"].join("_");
    const invalidScripts: readonly unknown[] = [
      { ...minimalScript(), extra: true },
      { ...minimalScript(), schemaVersion: 2 },
      { schemaVersion: 1, briefs: [] },
      {
        schemaVersion: 1,
        briefs: [
          {
            briefId: "fixture-a",
            responses: [{ text: sentinel, usage: { inputTokens: 1, outputTokens: 2 } }],
          },
          {
            briefId: "fixture-a",
            responses: [{ text: sentinel, usage: { inputTokens: 1, outputTokens: 2 } }],
          },
        ],
      },
      {
        schemaVersion: 1,
        briefs: [{ briefId: "fixture-a", responses: [], extra: sentinel }],
      },
      {
        schemaVersion: 1,
        briefs: [
          {
            briefId: "fixture-a",
            responses: [{ text: sentinel, usage: { inputTokens: 1, outputTokens: 2, extra: 1 } }],
          },
        ],
      },
      {
        schemaVersion: 1,
        briefs: [
          {
            briefId: "fixture-a",
            responses: [{ text: sentinel, usage: { inputTokens: -1, outputTokens: 2 } }],
          },
        ],
      },
      {
        schemaVersion: 1,
        briefs: [
          {
            briefId: "fixture-a",
            responses: [{ text: sentinel, usage: { inputTokens: 1, outputTokens: 2.5 } }],
          },
        ],
      },
      {
        schemaVersion: 1,
        briefs: [
          {
            briefId: "fixture-a",
            responses: [{ text: "", usage: { inputTokens: 1, outputTokens: 2 } }],
          },
        ],
      },
      {
        schemaVersion: 1,
        briefs: [
          {
            briefId: "Invalid_Id",
            responses: [{ text: sentinel, usage: { inputTokens: 1, outputTokens: 2 } }],
          },
        ],
      },
      {
        schemaVersion: 1,
        briefs: [
          {
            briefId: "fixture-a",
            responses: [
              {
                text: sentinel,
                usage: { inputTokens: Number.MAX_SAFE_INTEGER + 1, outputTokens: 2 },
              },
            ],
          },
        ],
      },
    ];

    for (const value of invalidScripts) {
      let caught: unknown;
      try {
        parseLlmScript(value);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ScriptedLlmError);
      if (!(caught instanceof ScriptedLlmError)) {
        throw caught;
      }
      expect(caught.code).toBe("script_invalid_schema");
      expect(caught.message).not.toContain(sentinel);
    }
  });

  it("maps missing, directory, encoding, JSON and schema failures to static codes", async () => {
    const dir = makeTempDir();
    const sentinel = ["sentinel", "raw", "body"].join("_");

    await expectScriptFileError(
      () => loadLlmScript(path.join(dir, "missing.json")),
      "script_missing",
      [dir],
    );
    await expectScriptFileError(() => loadLlmScript(dir), "script_not_file", [dir]);

    const invalidUtf8 = path.join(dir, "invalid-utf8.json");
    writeFileSync(invalidUtf8, Buffer.from([0xff, 0xfe, 0x00]));
    await expectScriptFileError(() => loadLlmScript(invalidUtf8), "script_invalid_encoding", [
      invalidUtf8,
    ]);

    const invalidJson = path.join(dir, "invalid-json.json");
    writeFileSync(invalidJson, `${sentinel}`, "utf8");
    await expectScriptFileError(() => loadLlmScript(invalidJson), "script_invalid_json", [
      sentinel,
      invalidJson,
    ]);

    const invalidSchema = path.join(dir, "invalid-schema.json");
    writeFileSync(
      invalidSchema,
      JSON.stringify({ schemaVersion: 1, briefs: [], sentinel }),
      "utf8",
    );
    await expectScriptFileError(() => loadLlmScript(invalidSchema), "script_invalid_schema", [
      sentinel,
      invalidSchema,
    ]);

    await expectScriptFileError(() => loadLlmScript(""), "invalid_path", [sentinel]);
  });

  it("parses a valid script and returns a new structure", () => {
    const input = minimalScript();
    const parsed: ScriptedLlmScript = parseLlmScript(input);
    expect(parsed.briefs[0]?.briefId).toBe("fixture-brief");
    expect(parsed.briefs[0]?.responses[0]?.usage).toEqual({ inputTokens: 1, outputTokens: 2 });
  });
});
