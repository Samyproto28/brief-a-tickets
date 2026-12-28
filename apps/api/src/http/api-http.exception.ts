import { HttpException } from "@nestjs/common";
import type { ApiErrorCode } from "@brief-a-tickets/contracts";

export const SAFE_ERROR_MESSAGES: Record<ApiErrorCode, string> = {
  BAD_REQUEST: "Bad request",
  NOT_FOUND: "Not found",
  SERVICE_UNAVAILABLE: "Service unavailable",
  INTERNAL_ERROR: "Internal server error",
};

export class ApiHttpException extends HttpException {
  readonly code: ApiErrorCode;

  constructor(status: number, code: ApiErrorCode) {
    super(SAFE_ERROR_MESSAGES[code], status);
    this.code = code;
  }
}
