import { ProviderError } from "../providers/provider-error.js";
import type {
  LlmProvider,
  LlmRequest,
  LlmResult,
  LlmUsage,
  PromptMessage,
} from "./llm.provider.js";

const OPENROUTER_CHAT_COMPLETIONS_URL = "https://openrouter.ai/api/v1/chat/completions";
const RETRY_BACKOFF_MS = 250;

export type LlmFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface OpenRouterLlmProviderOptions {
  readonly apiKey: string | undefined;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxOutputTokens: number;
  readonly reasoningMaxTokens?: number;
  readonly fetchImpl?: LlmFetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

type RetryableFailureReason = "http_error" | "timeout";

type AttemptOutcome =
  | { readonly kind: "success"; readonly result: LlmResult }
  | { readonly kind: "retryable"; readonly reason: RetryableFailureReason };

export class OpenRouterLlmProvider implements LlmProvider {
  private readonly apiKey: string | undefined;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxOutputTokens: number;
  private readonly reasoningMaxTokens: number | undefined;
  private readonly fetchImpl: LlmFetch | undefined;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: OpenRouterLlmProviderOptions) {
    if (
      options.reasoningMaxTokens !== undefined &&
      (!Number.isSafeInteger(options.reasoningMaxTokens) || options.reasoningMaxTokens <= 0)
    ) {
      throw new RangeError("reasoningMaxTokens must be a positive safe integer");
    }
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.timeoutMs = options.timeoutMs;
    this.maxOutputTokens = options.maxOutputTokens;
    this.reasoningMaxTokens = options.reasoningMaxTokens;
    this.fetchImpl = options.fetchImpl;
    this.sleep = options.sleep ?? defaultSleep;
  }

  async generate(request: LlmRequest): Promise<LlmResult> {
    const apiKey = this.apiKey?.trim();
    if (!apiKey) {
      throw new ProviderError("http_error");
    }

    const body = buildRequestBody(
      request,
      this.model,
      this.maxOutputTokens,
      this.reasoningMaxTokens,
    );
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    };
    const fetchImpl: LlmFetch = this.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));

    let outcome = await this.runAttempt(fetchImpl, headers, body);
    if (outcome.kind === "success") {
      return outcome.result;
    }

    await this.sleep(RETRY_BACKOFF_MS);
    outcome = await this.runAttempt(fetchImpl, headers, body);
    if (outcome.kind === "success") {
      return outcome.result;
    }

    throw new ProviderError(outcome.reason);
  }

  private async runAttempt(
    fetchImpl: LlmFetch,
    headers: Record<string, string>,
    body: string,
  ): Promise<AttemptOutcome> {
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new ProviderError("timeout"));
      }, this.timeoutMs);
    });

    try {
      return await Promise.race([
        this.performAttempt(fetchImpl, headers, body, controller, () => timedOut),
        timeout,
      ]);
    } catch (error) {
      if (timedOut) {
        return { kind: "retryable", reason: "timeout" };
      }
      if (error instanceof ProviderError) {
        throw error;
      }
      throw new ProviderError("http_error");
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  private async performAttempt(
    fetchImpl: LlmFetch,
    headers: Record<string, string>,
    body: string,
    controller: AbortController,
    hasTimedOut: () => boolean,
  ): Promise<AttemptOutcome> {
    let response: Response;
    try {
      response = await fetchImpl(OPENROUTER_CHAT_COMPLETIONS_URL, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      });
    } catch {
      if (hasTimedOut()) {
        return { kind: "retryable", reason: "timeout" };
      }
      throw new ProviderError("http_error");
    }

    const status = response.status;
    if (status === 429 || (status >= 500 && status <= 599)) {
      return { kind: "retryable", reason: "http_error" };
    }
    if (status < 200 || status > 299) {
      throw new ProviderError("http_error");
    }

    let envelope: unknown;
    try {
      if (typeof response.text === "function") {
        const raw = await response.text();
        try {
          envelope = JSON.parse(raw) as unknown;
        } catch {
          throw new ProviderError("invalid_response");
        }
      } else if (typeof response.json === "function") {
        try {
          envelope = (await response.json()) as unknown;
        } catch {
          throw new ProviderError("invalid_response");
        }
      } else {
        throw new ProviderError("invalid_response");
      }
    } catch (error) {
      if (hasTimedOut()) {
        return { kind: "retryable", reason: "timeout" };
      }
      if (error instanceof ProviderError) {
        throw error;
      }
      throw new ProviderError("http_error");
    }

    if (hasTimedOut()) {
      return { kind: "retryable", reason: "timeout" };
    }

    try {
      return { kind: "success", result: parseCompletionEnvelope(envelope) };
    } catch (error) {
      if (hasTimedOut()) {
        return { kind: "retryable", reason: "timeout" };
      }
      if (error instanceof ProviderError) {
        throw error;
      }
      throw new ProviderError("invalid_response");
    }
  }
}

function buildRequestBody(
  request: LlmRequest,
  model: string,
  configuredMaxOutputTokens: number,
  reasoningMaxTokens: number | undefined,
): string {
  const requestMaxOutputTokens =
    Number.isSafeInteger(request.maxOutputTokens) && request.maxOutputTokens > 0
      ? request.maxOutputTokens
      : configuredMaxOutputTokens;
  const maxTokens = Math.min(requestMaxOutputTokens, configuredMaxOutputTokens);
  const messages = request.messages.map((message: PromptMessage) => ({
    role: message.role,
    content: message.content,
  }));

  return JSON.stringify({
    model,
    messages,
    max_tokens: maxTokens,
    ...(reasoningMaxTokens !== undefined ? { reasoning: { max_tokens: reasoningMaxTokens } } : {}),
  });
}

function parseCompletionEnvelope(envelope: unknown): LlmResult {
  if (!isRecord(envelope) || !Array.isArray(envelope.choices)) {
    throw new ProviderError("invalid_response");
  }

  const firstChoice: unknown = envelope.choices[0];
  if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) {
    throw new ProviderError("invalid_response");
  }

  const content = firstChoice.message.content;
  if (typeof content !== "string") {
    throw new ProviderError("invalid_response");
  }

  const usage = parseUsage(envelope.usage);
  return usage === undefined ? { text: content } : { text: content, usage };
}

function parseUsage(usage: unknown): LlmUsage | undefined {
  if (!isRecord(usage)) {
    return undefined;
  }

  const inputTokens = isNonNegativeFiniteNumber(usage.prompt_tokens)
    ? usage.prompt_tokens
    : undefined;
  const outputTokens = isNonNegativeFiniteNumber(usage.completion_tokens)
    ? usage.completion_tokens
    : undefined;

  if (inputTokens === undefined && outputTokens === undefined) {
    return undefined;
  }

  const mapped: { inputTokens?: number; outputTokens?: number } = {};
  if (inputTokens !== undefined) {
    mapped.inputTokens = inputTokens;
  }
  if (outputTokens !== undefined) {
    mapped.outputTokens = outputTokens;
  }
  return mapped;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
