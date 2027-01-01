// Generation pipeline and optional attempt observation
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

// Chunker, corpus and ingestion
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

// Retrieval and repository ports
export {
  RetrievalService,
  type ChunkSearchRepository,
  type ChunkWriteRepository,
  type ChunkRepository,
  type RetrievedChunk,
  type PersistableChunk,
  type SourceChunkGroup,
} from "./retrieval/index.js";

// Evaluation repository (Prisma encapsulated in the API)
export {
  createEvaluationRepository,
  type EvaluationRepositoryHandle,
} from "./eval/evaluation-repository.js";

// Embeddings and local model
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

// LLM, fake providers and real adapter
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

// Single product/evaluation defaults
export { GENERATION_DEFAULTS } from "./config/env.js";
