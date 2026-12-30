export type ProviderFailure =
  "http_error" | "timeout" | "invalid_response" | "model_unavailable" | "invalid_vector";

export class ProviderError extends Error {
  readonly reason: ProviderFailure;

  constructor(reason: ProviderFailure) {
    super("Provider error");
    this.name = "ProviderError";
    this.reason = reason;
  }
}
