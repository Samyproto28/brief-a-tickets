import type { AppConfig } from "../config/index.js";
import type { EmbeddingsProvider } from "./embeddings.provider.js";
import { FakeEmbeddingsProvider } from "./fake-embeddings.provider.js";
import {
  LazyLocalModelLoader,
  createTransformersRuntimeFactory,
  type LocalEmbeddingModelLoader,
} from "./local-model-loader.js";
import { LocalEmbeddingsProvider } from "./local-embeddings.provider.js";

export function createEmbeddingsProvider(
  config: AppConfig,
  localModelLoader?: LocalEmbeddingModelLoader,
): EmbeddingsProvider {
  switch (config.embeddings.provider) {
    case "fake":
      return new FakeEmbeddingsProvider();
    case "local":
      return new LocalEmbeddingsProvider(
        localModelLoader ?? new LazyLocalModelLoader(createTransformersRuntimeFactory()),
        { timeoutMs: config.embeddings.timeoutMs },
      );
    default: {
      const unsupported: never = config.embeddings.provider;
      throw new Error(`Unsupported embeddings provider: ${String(unsupported)}`);
    }
  }
}
