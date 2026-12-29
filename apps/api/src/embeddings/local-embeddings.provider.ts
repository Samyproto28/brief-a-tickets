import { ProviderError } from "../providers/provider-error.js";
import type { EmbeddingsProvider } from "./embeddings.provider.js";
import { EMBEDDING_DIMENSION } from "./local-model-manifest.js";
import type { LocalEmbeddingModelLoader, LocalModelRuntime } from "./local-model-loader.js";

export const DEFAULT_EMBEDDINGS_TIMEOUT_MS = 10_000;
export const QUERY_PREFIX = "query: ";
export const PASSAGE_PREFIX = "passage: ";

export interface LocalEmbeddingsProviderOptions {
  readonly timeoutMs?: number;
}

export class LocalEmbeddingsProvider implements EmbeddingsProvider {
  private readonly timeoutMs: number;

  constructor(
    private readonly loader: LocalEmbeddingModelLoader,
    options: LocalEmbeddingsProviderOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_EMBEDDINGS_TIMEOUT_MS;
  }

  async embedQuery(text: string): Promise<readonly number[]> {
    const runtime = await this.getRuntime();
    const vectors = await this.runInference(runtime, [`${QUERY_PREFIX}${text}`]);
    const vector = vectors[0];
    if (vectors.length !== 1 || vector === undefined) {
      throw new ProviderError("invalid_vector");
    }
    return validateVector(vector);
  }

  async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
    if (texts.length === 0) {
      return [];
    }
    const runtime = await this.getRuntime();
    const prefixed = texts.map((text) => `${PASSAGE_PREFIX}${text}`);
    const vectors = await this.runInference(runtime, prefixed);
    if (vectors.length !== texts.length) {
      throw new ProviderError("invalid_vector");
    }
    return vectors.map((vector) => validateVector(vector));
  }

  private async getRuntime(): Promise<LocalModelRuntime> {
    try {
      return await this.loader.getRuntime();
    } catch (error) {
      if (error instanceof ProviderError) {
        throw error;
      }
      throw new ProviderError("model_unavailable");
    }
  }

  private async runInference(
    runtime: LocalModelRuntime,
    texts: readonly string[],
  ): Promise<readonly (readonly number[])[]> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new ProviderError("timeout")), this.timeoutMs);
    });

    try {
      const result = await Promise.race([runtime.embed(texts), timeout]);
      if (!Array.isArray(result)) {
        throw new ProviderError("invalid_vector");
      }
      return result;
    } catch (error) {
      if (error instanceof ProviderError) {
        throw error;
      }
      throw new ProviderError("invalid_response");
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}

function validateVector(vector: unknown): readonly number[] {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSION) {
    throw new ProviderError("invalid_vector");
  }
  if (!vector.every((value) => typeof value === "number" && Number.isFinite(value))) {
    throw new ProviderError("invalid_vector");
  }
  return vector as readonly number[];
}
