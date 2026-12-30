import { HttpException } from "@nestjs/common";
import type { ApiErrorCode } from "@brief-a-tickets/contracts";

export interface ApiErrorDefinition {
  readonly status: number;
  readonly message: string;
}

const API_ERROR_DEFINITIONS: Record<ApiErrorCode, ApiErrorDefinition> = {
  BAD_REQUEST: { status: 400, message: "Bad request" },
  UNAUTHORIZED: { status: 401, message: "Unauthorized" },
  NOT_FOUND: { status: 404, message: "Not found" },
  PAYLOAD_TOO_LARGE: { status: 413, message: "Payload too large" },
  RATE_LIMITED: { status: 429, message: "Rate limited" },
  PROVIDER_ERROR: { status: 502, message: "Provider error" },
  GENERATION_INVALID: { status: 502, message: "Generation invalid" },
  SERVICE_UNAVAILABLE: { status: 503, message: "Service unavailable" },
  GENERATION_DISABLED: { status: 503, message: "Generation disabled" },
  INTERNAL_ERROR: { status: 500, message: "Internal server error" },
};

const CANONICAL_ERROR_CODES_BY_STATUS: Readonly<Record<number, ApiErrorCode>> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  404: "NOT_FOUND",
  413: "PAYLOAD_TOO_LARGE",
  429: "RATE_LIMITED",
  500: "INTERNAL_ERROR",
  502: "PROVIDER_ERROR",
  503: "SERVICE_UNAVAILABLE",
};

export function apiErrorDefinition(code: ApiErrorCode): ApiErrorDefinition {
  return API_ERROR_DEFINITIONS[code];
}

export function apiErrorCodeForStatus(status: number): ApiErrorCode | undefined {
  return CANONICAL_ERROR_CODES_BY_STATUS[status];
}

export class ApiHttpException extends HttpException {
  readonly code: ApiErrorCode;

  constructor(code: ApiErrorCode) {
    const definition = API_ERROR_DEFINITIONS[code];
    super(definition.message, definition.status);
    this.code = code;
  }
}
