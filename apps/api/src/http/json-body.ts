import type { NextFunction, Request, Response } from "express";
import type { IncomingMessage } from "node:http";
import type { ApiError, ApiErrorCode } from "@brief-a-tickets/contracts";
import { apiErrorDefinition } from "./api-http.exception.js";

export const JSON_BODY_LIMIT_BYTES = 16 * 1024;

const JSON_MEDIA_TYPE = "application/json";
const TOKEN_CHARACTER = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]$/;

interface BodyParserErrorLike {
  readonly type?: unknown;
  readonly status?: unknown;
  readonly statusCode?: unknown;
}

function firstHeaderValue(header: string | readonly string[] | undefined): string | undefined {
  if (typeof header === "string") {
    return header;
  }
  return header?.[0];
}

function trimOws(value: string): string {
  return value.replace(/^[ \t]+|[ \t]+$/g, "");
}

export function isJsonContentType(header: string | readonly string[] | undefined): boolean {
  const contentType = firstHeaderValue(header);
  if (contentType === undefined) {
    return false;
  }
  const mediaType = trimOws(contentType.split(";")[0] ?? "").toLowerCase();
  return mediaType === JSON_MEDIA_TYPE;
}

export function isNonJsonRequestBody(request: IncomingMessage): boolean {
  return !isJsonContentType(request.headers["content-type"]);
}

function stripEdgeNonToken(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && !TOKEN_CHARACTER.test(value[start] ?? "")) {
    start += 1;
  }
  while (end > start && !TOKEN_CHARACTER.test(value[end - 1] ?? "")) {
    end -= 1;
  }
  return value.slice(start, end);
}

function isObsTextJsonContentType(header: string): boolean {
  const mediaType = header.split(";")[0] ?? "";
  return stripEdgeNonToken(mediaType).toLowerCase() === JSON_MEDIA_TYPE;
}

function charsetParameter(header: string): string | undefined {
  for (const segment of header.split(";").slice(1)) {
    const separator = segment.indexOf("=");
    if (separator === -1) {
      continue;
    }
    const name = trimOws(segment.slice(0, separator)).toLowerCase();
    if (name !== "charset") {
      continue;
    }
    const value = trimOws(segment.slice(separator + 1));
    const unquoted =
      value.length >= 2 && value.startsWith('"') && value.endsWith('"')
        ? value.slice(1, -1)
        : value;
    return unquoted.toLowerCase();
  }
  return undefined;
}

function firstNonJsonWhitespaceChar(text: string): string {
  const match = /^[\x20\x09\x0a\x0d]*([^\x20\x09\x0a\x0d]|$)/.exec(text);
  return match?.[1] ?? "";
}

function parseStrictJson(text: string): unknown {
  if (text.length === 0) {
    return {};
  }
  if (text[0] !== "{" && text[0] !== "[") {
    const first = firstNonJsonWhitespaceChar(text);
    if (first !== "{" && first !== "[") {
      throw new SyntaxError("Invalid JSON body");
    }
  }
  return JSON.parse(text);
}

function bodyParserError(status: number, type: string): Error {
  return Object.assign(new Error("Invalid request body"), { status, type });
}

export function parseObsTextJsonBody(): (
  request: Request,
  _response: Response,
  next: NextFunction,
) => void {
  return function obsTextJsonBodyParser(request, _response, next): void {
    const rawBody: unknown = request.body;
    if (!Buffer.isBuffer(rawBody)) {
      next();
      return;
    }
    const contentType = firstHeaderValue(request.headers["content-type"]);
    if (contentType === undefined || !isObsTextJsonContentType(contentType)) {
      next();
      return;
    }

    const charset = charsetParameter(contentType);
    if (charset !== undefined && !charset.startsWith("utf-")) {
      next(bodyParserError(415, "charset.unsupported"));
      return;
    }

    try {
      request.body = parseStrictJson(rawBody.toString("utf8"));
    } catch {
      next(bodyParserError(400, "entity.parse.failed"));
      return;
    }
    next();
  };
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
