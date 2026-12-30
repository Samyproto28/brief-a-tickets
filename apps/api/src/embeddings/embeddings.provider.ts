export const EMBEDDINGS_PROVIDER: unique symbol = Symbol("EMBEDDINGS_PROVIDER");

export interface EmbeddingsProvider {
  embedQuery(text: string): Promise<readonly number[]>;
  embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]>;
}
