import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { expectTypeOf } from "vitest";
import * as evalSurface from "../../src/eval.js";
import {
  CorpusLoadError,
  EMBEDDING_DIMENSION,
  FakeEmbeddingsProvider,
  FakeLlmProvider,
  GENERATION_DEFAULTS,
  GenerationPipeline,
  GenerationPipelineError,
  IngestionService,
  LazyLocalModelLoader,
  LOCAL_EMBEDDING_MODEL,
  LOCAL_EMBEDDING_REVISION,
  LocalEmbeddingsProvider,
  OpenRouterLlmProvider,
  PROMPT_VERSION,
  ProviderError,
  RetrievalService,
  buildGenerationPrompt,
  chunkDocument,
  createEvaluationRepository,
  createTransformersRuntimeFactory,
  defaultCorpusSourceDir,
  loadCorpus,
  localEmbeddingModelCacheDir,
  normalizeWhitespace,
  repoRootPath,
  resolveCorpusSourceDir,
  resolveRepoPath,
  verifyCitations,
  verifyLocalModelCache,
  type ChunkDraft,
  type ChunkRepository,
  type ChunkSearchRepository,
  type ChunkerOptions,
  type ChunkWriteRepository,
  type CitationChunk,
  type CitationIssue,
  type CitationVerification,
  type CorpusDocument,
  type EmbeddingsProvider,
  type EvaluationRepositoryHandle,
  type FakeLlmProviderOptions,
  type FakeLlmRespondContext,
  type GenerationAttemptObservation,
  type GenerationFailureCode,
  type GenerationObserver,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type LlmUsage,
  type OpenRouterLlmProviderOptions,
  type PersistableChunk,
  type PromptIssue,
  type PromptMessage,
  type RepairContext,
  type RetrievedChunk,
  type SourceChunkGroup,
} from "../../src/eval.js";

type ExportedTypeSurface = readonly [
  ChunkDraft,
  ChunkRepository,
  ChunkSearchRepository,
  ChunkerOptions,
  ChunkWriteRepository,
  CitationChunk,
  CitationIssue,
  CitationVerification,
  CorpusDocument,
  EmbeddingsProvider,
  EvaluationRepositoryHandle,
  FakeLlmProviderOptions,
  FakeLlmRespondContext,
  GenerationAttemptObservation,
  GenerationFailureCode,
  GenerationObserver,
  LlmProvider,
  LlmRequest,
  LlmResult,
  LlmUsage,
  OpenRouterLlmProviderOptions,
  PersistableChunk,
  PromptIssue,
  PromptMessage,
  RepairContext,
  RetrievedChunk,
  SourceChunkGroup,
];

describe("API evaluation public surface", () => {
  it("re-exports exactly the documented runtime symbols", () => {
    const runtimeExports = {
      CorpusLoadError,
      EMBEDDING_DIMENSION,
      FakeEmbeddingsProvider,
      FakeLlmProvider,
      GENERATION_DEFAULTS,
      GenerationPipeline,
      GenerationPipelineError,
      IngestionService,
      LazyLocalModelLoader,
      LOCAL_EMBEDDING_MODEL,
      LOCAL_EMBEDDING_REVISION,
      LocalEmbeddingsProvider,
      OpenRouterLlmProvider,
      PROMPT_VERSION,
      ProviderError,
      RetrievalService,
      buildGenerationPrompt,
      chunkDocument,
      createEvaluationRepository,
      createTransformersRuntimeFactory,
      defaultCorpusSourceDir,
      loadCorpus,
      localEmbeddingModelCacheDir,
      normalizeWhitespace,
      repoRootPath,
      resolveCorpusSourceDir,
      resolveRepoPath,
      verifyCitations,
      verifyLocalModelCache,
    };

    expect(Object.keys(evalSurface).sort()).toEqual(Object.keys(runtimeExports).sort());
    for (const [name, value] of Object.entries(runtimeExports)) {
      expect(evalSurface[name as keyof typeof evalSurface]).toBe(value);
    }
    expect("GenerationService" in evalSurface).toBe(false);
    expect("DocumentChunkRepository" in evalSurface).toBe(false);
    expect("AppModule" in evalSurface).toBe(false);
    expect("createApp" in evalSurface).toBe(false);
  });

  it("declares the ./eval package export while preserving main", () => {
    const packageJson = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ) as {
      readonly main?: string;
      readonly exports?: unknown;
    };

    expect(packageJson.main).toBe("dist/main.js");
    expect(packageJson.exports).toEqual({
      "./eval": {
        types: "./dist/eval.d.ts",
        import: "./dist/eval.js",
        default: "./dist/eval.js",
      },
    });
  });

  it("keeps the documented type surface and key type contracts", () => {
    const exportedTypes: ExportedTypeSurface | undefined = undefined;
    expect(exportedTypes).toBeUndefined();
    expectTypeOf<CitationChunk>().toEqualTypeOf<Pick<RetrievedChunk, "chunkId" | "content">>();
    expectTypeOf<ReturnType<typeof repoRootPath>>().toEqualTypeOf<string>();
    expectTypeOf<
      typeof GENERATION_DEFAULTS.llmModel
    >().toEqualTypeOf<"google/gemma-4-26b-a4b-it:free">();
    expectTypeOf<GenerationObserver>().toHaveProperty("observeAttempt");
    expectTypeOf<ChunkRepository>().toMatchTypeOf<ChunkSearchRepository & ChunkWriteRepository>();
  });
});
