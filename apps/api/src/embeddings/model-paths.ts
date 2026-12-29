import path from "node:path";
import { fileURLToPath } from "node:url";

const EMBEDDINGS_MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

export function apiPackageRoot(): string {
  return path.resolve(EMBEDDINGS_MODULE_DIR, "..", "..");
}

export function localEmbeddingModelCacheDir(): string {
  return path.join(apiPackageRoot(), ".cache", "embeddings");
}
