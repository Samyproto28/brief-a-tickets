import { HttpException } from "@nestjs/common";
import type { ApiErrorCode } from "@brief-a-tickets/contracts";

export interface ApiErrorDefinition {
  readonly status: number;
  readonly message: string;
}

const API_ERROR_DEFINITIONS: Record<ApiErrorCode, ApiErrorDefinition> = {
  BAD_REQUEST: { status: 400, message: "Bad request" },
  NOT_FOUND: { status: 404, message: "Not found" },
  SERVICE_UNAVAILABLE: { status: 503, message: "Service unavailable" },
  INTERNAL_ERROR: { status: 500, message: "Internal server error" },
};

export function apiErrorDefinition(code: ApiErrorCode): ApiErrorDefinition {
  return API_ERROR_DEFINITIONS[code];
}

export function apiErrorCodeForStatus(status: number): ApiErrorCode | undefined {
  return (Object.keys(API_ERROR_DEFINITIONS) as ApiErrorCode[]).find(
    (code) => API_ERROR_DEFINITIONS[code].status === status,
  );
}

export class ApiHttpException extends HttpException {
  readonly code: ApiErrorCode;

  constructor(code: ApiErrorCode) {
    const definition = API_ERROR_DEFINITIONS[code];
    super(definition.message, definition.status);
    this.code = code;
  }
}
