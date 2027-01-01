import type { AppConfig } from "../config/index.js";
import { FakeLlmProvider } from "./fake-llm.provider.js";
import type { LlmProvider } from "./llm.provider.js";
import { OpenRouterLlmProvider, type LlmFetch } from "./openrouter-llm.provider.js";

interface LlmProviderDependencies {
  readonly fetchImpl?: LlmFetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

export function createLlmProvider(
  config: AppConfig,
  dependencies: LlmProviderDependencies = {},
): LlmProvider {
  switch (config.llm.provider) {
    case "fake":
      return new FakeLlmProvider({ maxTickets: config.generation.maxTickets });
    case "openrouter":
      return new OpenRouterLlmProvider({
        apiKey: config.llm.apiKeyDemo,
        model: config.llm.model,
        timeoutMs: config.llm.timeoutMs,
        maxOutputTokens: config.llm.maxOutputTokens,
        ...(config.llm.reasoningMaxTokens !== undefined
          ? { reasoningMaxTokens: config.llm.reasoningMaxTokens }
          : {}),
        fetchImpl: dependencies.fetchImpl,
        sleep: dependencies.sleep,
      });
    default: {
      const unsupported: never = config.llm.provider;
      throw new Error(`Unsupported LLM provider: ${String(unsupported)}`);
    }
  }
}
