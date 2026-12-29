export const EMBEDDING_DIMENSION = 384 as const;
export const LOCAL_EMBEDDING_MODEL = "Xenova/multilingual-e5-small";
export const LOCAL_EMBEDDING_LICENSE = "MIT";
export const LOCAL_EMBEDDING_REVISION = "761b726dd34fb83930e26aab4e9ac3899aa1fa78";
export const LOCAL_EMBEDDING_QUANTIZATION = "q8" as const;
export const LOCAL_EMBEDDING_ONNX_FILE = "onnx/model_quantized.onnx";

export interface LocalModelFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface LocalModelManifest {
  readonly model: string;
  readonly revision: string;
  readonly license: string;
  readonly quantization: "q8";
  readonly dimension: 384;
  readonly files: readonly LocalModelFile[];
}

export const LOCAL_EMBEDDING_MANIFEST = Object.freeze({
  model: LOCAL_EMBEDDING_MODEL,
  revision: LOCAL_EMBEDDING_REVISION,
  license: LOCAL_EMBEDDING_LICENSE,
  quantization: LOCAL_EMBEDDING_QUANTIZATION,
  dimension: EMBEDDING_DIMENSION,
  files: Object.freeze([
    Object.freeze({
      path: "config.json",
      sha256: "cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1",
      bytes: 658,
    }),
    Object.freeze({
      path: LOCAL_EMBEDDING_ONNX_FILE,
      sha256: "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193",
      bytes: 118308185,
    }),
    Object.freeze({
      path: "special_tokens_map.json",
      sha256: "d05497f1da52c5e09554c0cd874037a083e1dc1b9cfd48034d1c717f1afc07a7",
      bytes: 167,
    }),
    Object.freeze({
      path: "tokenizer.json",
      sha256: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
      bytes: 17082730,
    }),
    Object.freeze({
      path: "tokenizer_config.json",
      sha256: "a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b",
      bytes: 443,
    }),
  ]),
}) satisfies LocalModelManifest;
