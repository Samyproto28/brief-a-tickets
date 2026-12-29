import type { RetrievedChunk } from "../retrieval/index.js";

export const LLM_PROVIDER: unique symbol = Symbol("LLM_PROVIDER");

export interface PromptMessage {
  readonly role: "system" | "user";
  readonly content: string;
}

export interface LlmUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export interface LlmRequest {
  readonly messages: readonly PromptMessage[];
  readonly maxOutputTokens: number;
  readonly retrieval: {
    readonly brief: string;
    readonly chunks: readonly RetrievedChunk[];
  };
}

export interface LlmResult {
  readonly text: string;
  readonly usage?: LlmUsage;
}

export interface LlmProvider {
  generate(request: LlmRequest): Promise<LlmResult>;
}
