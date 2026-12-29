import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import { provideAppConfig, type AppConfig } from "./config/index.js";
import { LazyPrisma } from "./database/index.js";
import {
  EMBEDDINGS_PROVIDER,
  createEmbeddingsProvider,
  type EmbeddingsProvider,
  type LocalEmbeddingModelLoader,
} from "./embeddings/index.js";
import { HealthController } from "./health/health.controller.js";
import { HealthService } from "./health/health.service.js";
import { StatusController } from "./status/status.controller.js";
import { StatusService } from "./status/status.service.js";

export interface AppModuleOptions {
  readonly embeddingsProvider?: EmbeddingsProvider;
  readonly localModelLoader?: LocalEmbeddingModelLoader;
}

@Module({})
export class AppModule {
  static register(config: AppConfig, options: AppModuleOptions = {}): DynamicModule {
    const embeddingsProvider =
      options.embeddingsProvider ?? createEmbeddingsProvider(config, options.localModelLoader);
    return {
      module: AppModule,
      controllers: [StatusController, HealthController],
      providers: [
        provideAppConfig(config),
        StatusService,
        LazyPrisma,
        HealthService,
        {
          provide: EMBEDDINGS_PROVIDER,
          useValue: embeddingsProvider,
        },
      ],
    };
  }
}
