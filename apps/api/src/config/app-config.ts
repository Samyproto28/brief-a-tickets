import type { Provider } from "@nestjs/common";
import type { AppConfig } from "./env.js";

export const APP_CONFIG: unique symbol = Symbol("APP_CONFIG");

function freezeConfig(config: AppConfig): AppConfig {
  Object.freeze(config.flags);
  Object.freeze(config.llm);
  Object.freeze(config.embeddings);
  Object.freeze(config.ingestion);
  Object.freeze(config.retrieval);
  Object.freeze(config.generation);
  Object.freeze(config.admin);
  Object.freeze(config.database);
  Object.freeze(config.webOrigins);
  return Object.freeze(config);
}

export function provideAppConfig(config: AppConfig): Provider {
  return {
    provide: APP_CONFIG,
    useValue: freezeConfig(config),
  };
}
