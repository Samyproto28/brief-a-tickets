import type { NextFunction, Request, Response } from "express";
import type { IncomingMessage } from "node:http";
import type { ApiError, ApiErrorCode } from "@brief-a-tickets/contracts";
import { apiErrorDefinition } from "./api-http.exception.js";

export const JSON_BODY_LIMIT_BYTES = 16 * 1024;

interface BodyParserErrorLike {
  readonly type?: unknown;
  readonly status?: unknown;
  readonly statusCode?: unknown;
}

export function isNonJsonRequestBody(request: IncomingMessage): boolean {
  const header = request.headers["content-type"];
  const contentType = Array.isArray(header) ? header[0] : header;
  if (typeof contentType !== "string") {
    return true;
  }
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return mediaType !== "application/json";
}

function errorStatus(error: BodyParserErrorLike): number | undefined {
  if (typeof error.status === "number") {
    return error.status;
  }
  if (typeof error.statusCode === "number") {
    return error.statusCode;
  }
  return undefined;
}

function errorCodeFor(error: unknown): ApiErrorCode {
  if (typeof error !== "object" || error === null) {
    return "INTERNAL_ERROR";
  }

  const candidate = error as BodyParserErrorLike;
  const status = errorStatus(candidate);
  if (candidate.type === "entity.too.large" || status === 413) {
    return "PAYLOAD_TOO_LARGE";
  }
  if (candidate.type === "entity.parse.failed") {
    return "BAD_REQUEST";
  }
  if (status !== undefined && status >= 400 && status <= 499) {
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
