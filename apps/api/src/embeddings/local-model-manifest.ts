export const EMBEDDING_DIMENSION = 384 as const;
export const LOCAL_EMBEDDING_MODEL = "ibm-granite/granite-embedding-97m-multilingual-r2";
export const LOCAL_EMBEDDING_LICENSE = "Apache-2.0";
export const LOCAL_EMBEDDING_REVISION = "d0638e6c9b1f30388df3fd3187951b547c422883";
export const LOCAL_EMBEDDING_QUANTIZATION = "q8" as const;
export const LOCAL_EMBEDDING_ARCHITECTURE = "ModernBertModel";
export const LOCAL_EMBEDDING_POOLING = "cls" as const;
export const LOCAL_EMBEDDING_ONNX_FILE = "onnx/model_quint8_avx2.onnx";
export const LOCAL_EMBEDDING_ONNX_CACHE_FILE = "onnx/model_quantized.onnx";

export interface LocalModelFile {
  readonly path: string;
  readonly cachePath: string;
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
      path: "1_Pooling/config.json",
      cachePath: "1_Pooling/config.json",
      sha256: "8bc5c9a40814fcf48d2fbe7cfeff4bee6736c3c2a823ba0ce098985c59d12ab7",
      bytes: 313,
    }),
    Object.freeze({
      path: "config.json",
      cachePath: "config.json",
      sha256: "de948b0bdc6f356afad7a84b276d8dd7e7fe10fb9add1bb5e610621c28e41ebc",
      bytes: 1216,
    }),
    Object.freeze({
      path: "config_sentence_transformers.json",
      cachePath: "config_sentence_transformers.json",
      sha256: "93a59cbc7d82a47a7148719d9b21c0f2f111121e495b3918143184f4cd0ea25e",
      bytes: 283,
    }),
    Object.freeze({
      path: LOCAL_EMBEDDING_ONNX_FILE,
      cachePath: LOCAL_EMBEDDING_ONNX_CACHE_FILE,
      sha256: "a6022dd8220ea6f6595562a1328ee216f4a94faa55362f2f4747c80f1e78772e",
      bytes: 98247878,
    }),
    Object.freeze({
      path: "special_tokens_map.json",
      cachePath: "special_tokens_map.json",
      sha256: "013787ee251ff611722479197c00853b62113ad303cb0a36524231783c676c69",
      bytes: 871,
    }),
    Object.freeze({
      path: "tokenizer.json",
      cachePath: "tokenizer.json",
      sha256: "4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f",
      bytes: 25301672,
    }),
    Object.freeze({
      path: "tokenizer_config.json",
      cachePath: "tokenizer_config.json",
      sha256: "6ed69389e30a8ecabfce2f9ebcdf0c908b34056f24d994340f2f216521c057d5",
      bytes: 12860,
    }),
  ]),
}) satisfies LocalModelManifest;
