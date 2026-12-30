import { ProviderError } from "../providers/provider-error.js";
import type { EmbeddingsProvider } from "./embeddings.provider.js";
import { EMBEDDING_DIMENSION } from "./local-model-manifest.js";
import type { LocalEmbeddingModelLoader, LocalModelRuntime } from "./local-model-loader.js";

const DEFAULT_EMBEDDINGS_TIMEOUT_MS = 10_000;

interface LocalEmbeddingsProviderOptions {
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
    const vectors = await this.runInference(runtime, [text]);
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
    const vectors = await this.runInference(runtime, [...texts]);
    if (vectors.length !== texts.length) {
      throw new ProviderError("invalid_vector");
    }
    const validated: (readonly number[])[] = [];
    for (let index = 0; index < texts.length; index += 1) {
      if (!Object.hasOwn(vectors, index)) {
        throw new ProviderError("invalid_vector");
      }
      validated.push(validateVector(vectors[index]));
    }
    return validated;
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

  let hasNonZeroFloat32Component = false;
  for (let index = 0; index < EMBEDDING_DIMENSION; index += 1) {
    if (!Object.hasOwn(vector, index)) {
      throw new ProviderError("invalid_vector");
    }
    const value: unknown = vector[index];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new ProviderError("invalid_vector");
    }
    const float32Value = Math.fround(value);
    if (!Number.isFinite(float32Value)) {
      throw new ProviderError("invalid_vector");
    }
    if (float32Value !== 0) {
      hasNonZeroFloat32Component = true;
    }
  }

  if (!hasNonZeroFloat32Component) {
    throw new ProviderError("invalid_vector");
  }
  return vector as readonly number[];
}
