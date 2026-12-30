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

function isJsonContentType(header: string | readonly string[] | undefined): boolean {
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

interface ParsedObsTextCharset {
  readonly malformed: boolean;
  readonly charset: string | undefined;
}

function isTokenCharacter(char: string): boolean {
  return TOKEN_CHARACTER.test(char);
}

function skipOws(text: string, start: number): number {
  let index = start;
  while (index < text.length && (text[index] === " " || text[index] === "\t")) {
    index += 1;
  }
  return index;
}

function readToken(text: string, start: number): { readonly value: string; readonly end: number } {
  let index = start;
  while (index < text.length && isTokenCharacter(text[index] ?? "")) {
    index += 1;
  }
  return { value: text.slice(start, index), end: index };
}

function readQuotedString(
  text: string,
  start: number,
): { readonly value: string; readonly end: number } | undefined {
  let index = start + 1;
  let value = "";
  while (index < text.length) {
    const char = text[index] ?? "";
    if (char === '"') {
      return { value, end: index + 1 };
    }
    if (char === "\\") {
      index += 1;
      if (index >= text.length) {
        return undefined;
      }
      value += text[index] ?? "";
      index += 1;
      continue;
    }
    value += char;
    index += 1;
  }
  return undefined;
}

function parseObsTextCharset(header: string): ParsedObsTextCharset {
  const separator = header.indexOf(";");
  if (separator === -1) {
    return { malformed: false, charset: undefined };
  }

  const parameters = header.slice(separator + 1);
  let index = 0;
  let charset: string | undefined;
  let hasCharset = false;

  while (index < parameters.length) {
    index = skipOws(parameters, index);
    if (index >= parameters.length) {
      break;
    }

    const name = readToken(parameters, index);
    if (name.value.length === 0) {
      return { malformed: true, charset: undefined };
    }
    index = skipOws(parameters, name.end);
    if (parameters[index] !== "=") {
      return { malformed: true, charset: undefined };
    }
    index = skipOws(parameters, index + 1);

    let value: string;
    if (parameters[index] === '"') {
      const quoted = readQuotedString(parameters, index);
      if (quoted === undefined) {
        return { malformed: true, charset: undefined };
      }
      value = quoted.value;
      index = skipOws(parameters, quoted.end);
    } else {
      const token = readToken(parameters, index);
      if (token.value.length === 0) {
        return { malformed: true, charset: undefined };
      }
      value = token.value;
      index = skipOws(parameters, token.end);
    }

    if (!hasCharset && name.value.toLowerCase() === "charset") {
      hasCharset = true;
      charset = value.toLowerCase();
    }

    if (index >= parameters.length) {
      break;
    }
    if (parameters[index] !== ";") {
      return { malformed: true, charset: undefined };
    }
    index += 1;
  }

  return { malformed: false, charset };
}

function charsetValidationError(contentType: string): Error | undefined {
  const parsedCharset = parseObsTextCharset(contentType);
  if (parsedCharset.malformed) {
    return bodyParserError(400, "entity.parse.failed");
  }
  if (parsedCharset.charset !== undefined && parsedCharset.charset !== "utf-8") {
    return bodyParserError(415, "charset.unsupported");
  }
  return undefined;
}

function hasBodyFraming(request: Request): boolean {
  return (
    request.headers["transfer-encoding"] !== undefined ||
    !Number.isNaN(Number(request.headers["content-length"]))
  );
}

function isIdentityContentEncoding(header: string | readonly string[] | undefined): boolean {
  if (header === undefined) {
    return true;
  }
  const values = typeof header === "string" ? [header] : header;
  for (const value of values) {
    const trimmed = trimOws(value);
    if (trimmed.length === 0) {
      continue;
    }
    for (const part of trimmed.split(",")) {
      if (trimOws(part).toLowerCase() !== "identity") {
        return false;
      }
    }
  }
  return true;
}

export function validateUnframedJsonContentType(): (
  request: Request,
  _response: Response,
  next: NextFunction,
) => void {
  return function validateUnframedJsonContentTypeMiddleware(request, _response, next): void {
    if (hasBodyFraming(request)) {
      next();
      return;
    }

    if (!isIdentityContentEncoding(request.headers["content-encoding"])) {
      next(bodyParserError(415, "encoding.unsupported"));
      return;
    }

    const contentType = firstHeaderValue(request.headers["content-type"]);
    if (
      contentType === undefined ||
      (!isJsonContentType(contentType) && !isObsTextJsonContentType(contentType))
    ) {
      next();
      return;
    }

    const charsetError = charsetValidationError(contentType);
    if (charsetError !== undefined) {
      next(charsetError);
      return;
    }
    next();
  };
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
    const contentType = firstHeaderValue(request.headers["content-type"]);
    if (contentType === undefined) {
      next();
      return;
    }
    const obsTextJson = isObsTextJsonContentType(contentType);
    if (!obsTextJson && !isJsonContentType(contentType)) {
      next();
      return;
    }

    const charsetError = charsetValidationError(contentType);
    if (charsetError !== undefined) {
      next(charsetError);
      return;
    }
    if (!obsTextJson) {
      next();
      return;
    }

    const rawBody: unknown = request.body;
    if (!Buffer.isBuffer(rawBody)) {
      next();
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
