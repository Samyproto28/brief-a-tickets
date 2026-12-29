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
import { HealthController } from "./health/health.controller.js";
import { HealthService } from "./health/health.service.js";
import { AdminIngestController } from "./ingestion/admin-ingest.controller.js";
import { FixedWindowRateLimiter } from "./ingestion/admin-rate-limit.js";
import { IngestionService } from "./ingestion/index.js";
import { LLM_PROVIDER, createLlmProvider, type LlmProvider } from "./llm/index.js";
import { DocumentChunkRepository } from "./retrieval/index.js";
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
      controllers: [StatusController, HealthController, AdminIngestController],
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
          provide: IngestionService,
          useFactory: (appConfig: AppConfig, embeddings: EmbeddingsProvider, prisma: LazyPrisma) =>
            new IngestionService(embeddings, new DocumentChunkRepository(prisma), {
              chunkSize: appConfig.ingestion.chunkSize,
              chunkOverlap: appConfig.ingestion.chunkOverlap,
            }),
          inject: [APP_CONFIG, EMBEDDINGS_PROVIDER, LazyPrisma],
        },
      ],
    };
  }
}
