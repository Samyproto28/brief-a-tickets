import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import { APP_CONFIG, provideAppConfig, type AppConfig } from "./config/index.js";
import { LazyPrisma } from "./database/index.js";
import {
  EMBEDDINGS_PROVIDER,
  createEmbeddingsProvider,
  type EmbeddingsProvider,
  type LocalEmbeddingModelLoader,
} from "./embeddings/index.js";
import {
  GenerationPipeline,
  GenerationService,
  GenerationsController,
} from "./generation/index.js";
import { HealthController } from "./health/health.controller.js";
import { HealthService } from "./health/health.service.js";
import { AdminIngestController } from "./ingestion/admin-ingest.controller.js";
import { FixedWindowRateLimiter } from "./ingestion/admin-rate-limit.js";
import { IngestionService } from "./ingestion/index.js";
import { LLM_PROVIDER, createLlmProvider, type LlmProvider } from "./llm/index.js";
import { DocumentChunkRepository, RetrievalService } from "./retrieval/index.js";
import { StatusController } from "./status/status.controller.js";
import { StatusService } from "./status/status.service.js";

export interface AppModuleOptions {
  readonly llmProvider?: LlmProvider;
  readonly embeddingsProvider?: EmbeddingsProvider;
  readonly localModelLoader?: LocalEmbeddingModelLoader;
  readonly now?: () => number;
}

@Module({})
export class AppModule {
  static register(config: AppConfig, options: AppModuleOptions = {}): DynamicModule {
    const llmProvider = options.llmProvider ?? createLlmProvider(config);
    const embeddingsProvider =
      options.embeddingsProvider ?? createEmbeddingsProvider(config, options.localModelLoader);
    return {
      module: AppModule,
      controllers: [
        StatusController,
        HealthController,
        AdminIngestController,
        GenerationsController,
      ],
      providers: [
        provideAppConfig(config),
        StatusService,
        LazyPrisma,
        HealthService,
        {
          provide: LLM_PROVIDER,
          useValue: llmProvider,
        },
        {
          provide: EMBEDDINGS_PROVIDER,
          useValue: embeddingsProvider,
        },
        {
          provide: FixedWindowRateLimiter,
          useFactory: () => new FixedWindowRateLimiter(options.now),
        },
        {
          provide: DocumentChunkRepository,
          useFactory: (prisma: LazyPrisma) => new DocumentChunkRepository(prisma),
          inject: [LazyPrisma],
        },
        {
          provide: IngestionService,
          useFactory: (
            appConfig: AppConfig,
            embeddings: EmbeddingsProvider,
            repository: DocumentChunkRepository,
          ) =>
            new IngestionService(embeddings, repository, {
              chunkSize: appConfig.ingestion.chunkSize,
              chunkOverlap: appConfig.ingestion.chunkOverlap,
            }),
          inject: [APP_CONFIG, EMBEDDINGS_PROVIDER, DocumentChunkRepository],
        },
        {
          provide: RetrievalService,
          useFactory: (
            appConfig: AppConfig,
            embeddings: EmbeddingsProvider,
            repository: DocumentChunkRepository,
          ) => new RetrievalService(embeddings, repository, appConfig.retrieval.topK),
          inject: [APP_CONFIG, EMBEDDINGS_PROVIDER, DocumentChunkRepository],
        },
        {
          provide: GenerationService,
          useFactory: (appConfig: AppConfig, llm: LlmProvider, retrieval: RetrievalService) =>
            new GenerationService(
              appConfig,
              new GenerationPipeline({
                llm,
                retrieval,
                model: appConfig.llm.model,
                maxTickets: appConfig.generation.maxTickets,
                maxOutputTokens: appConfig.llm.maxOutputTokens,
              }),
            ),
          inject: [APP_CONFIG, LLM_PROVIDER, RetrievalService],
        },
      ],
    };
  }
}
