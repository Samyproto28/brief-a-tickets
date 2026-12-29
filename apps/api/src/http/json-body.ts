import type { NextFunction, Request, Response } from "express";
import type { ApiError, ApiErrorCode } from "@brief-a-tickets/contracts";
import { apiErrorDefinition } from "./api-http.exception.js";

export const JSON_BODY_LIMIT_BYTES = 16 * 1024;

interface BodyParserErrorLike {
  readonly type?: unknown;
  readonly status?: unknown;
  readonly statusCode?: unknown;
}

function errorCodeFor(error: unknown): ApiErrorCode {
  if (typeof error !== "object" || error === null) {
    return "INTERNAL_ERROR";
  }

  const candidate = error as BodyParserErrorLike;
  if (candidate.type === "entity.too.large") {
    return "PAYLOAD_TOO_LARGE";
  }
  if (
    candidate.type === "entity.parse.failed" ||
    (error instanceof SyntaxError && (candidate.status === 400 || candidate.statusCode === 400))
  ) {
    return "BAD_REQUEST";
  }
  return "INTERNAL_ERROR";
}

export function createJsonBodyErrorHandler(): (
  error: unknown,
  request: Request,
  response: Response,
  next: NextFunction,
) => void {
  return function jsonBodyErrorHandler(error, _request, response, _next): void {
    const code = errorCodeFor(error);
    const { status, message } = apiErrorDefinition(code);
    const body: ApiError = { error: { code, message } };
    response.status(status).json(body);
  };
}
