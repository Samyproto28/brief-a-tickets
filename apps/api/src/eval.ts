// Pipeline de generación y observación opcional
export {
  GenerationPipeline,
  GenerationPipelineError,
  PROMPT_VERSION,
  buildGenerationPrompt,
  verifyCitations,
  normalizeWhitespace,
  type GenerationFailureCode,
  type GenerationObserver,
  type GenerationAttemptObservation,
  type PromptIssue,
  type RepairContext,
  type CitationChunk,
  type CitationIssue,
  type CitationVerification,
} from "./generation/index.js";

// Chunker, corpus e ingesta
export {
  chunkDocument,
  loadCorpus,
  CorpusLoadError,
  IngestionService,
  defaultCorpusSourceDir,
  resolveCorpusSourceDir,
  repoRootPath,
  resolveRepoPath,
  type ChunkerOptions,
  type ChunkDraft,
  type CorpusDocument,
} from "./ingestion/index.js";

// Retrieval y puertos de repositorio
export {
  RetrievalService,
  type ChunkSearchRepository,
  type ChunkWriteRepository,
  type ChunkRepository,
  type RetrievedChunk,
  type PersistableChunk,
  type SourceChunkGroup,
} from "./retrieval/index.js";

// Repositorio de evaluación (Prisma encapsulado en la API)
export {
  createEvaluationRepository,
  type EvaluationRepositoryHandle,
} from "./eval/evaluation-repository.js";

// Embeddings y modelo local
export {
  FakeEmbeddingsProvider,
  LocalEmbeddingsProvider,
  LazyLocalModelLoader,
  createTransformersRuntimeFactory,
  verifyLocalModelCache,
  localEmbeddingModelCacheDir,
  EMBEDDING_DIMENSION,
  LOCAL_EMBEDDING_MODEL,
  LOCAL_EMBEDDING_REVISION,
  type EmbeddingsProvider,
} from "./embeddings/index.js";

// LLM, proveedores falsos y adapter real
export {
  FakeLlmProvider,
  OpenRouterLlmProvider,
  ProviderError,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type LlmUsage,
  type PromptMessage,
  type OpenRouterLlmProviderOptions,
  type FakeLlmRespondContext,
  type FakeLlmProviderOptions,
} from "./llm/index.js";

// Defaults únicos de producto/evaluación
export { GENERATION_DEFAULTS } from "./config/env.js";
