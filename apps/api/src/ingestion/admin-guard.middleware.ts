import type { NextFunction, Request, Response } from "express";
import type { ApiError, ApiErrorCode } from "@brief-a-tickets/contracts";
import type { AppConfig } from "../config/index.js";
import { apiErrorDefinition } from "../http/api-http.exception.js";
import { ADMIN_INGEST_ROUTE_KEY, routeKeyForRequest } from "../http/feature-gate.middleware.js";
import { isAuthorizedBearer } from "./admin-auth.js";
import type { FixedWindowRateLimiter } from "./admin-rate-limit.js";

export function adminGuardMiddleware(
  config: AppConfig,
  rateLimiter: FixedWindowRateLimiter,
): (req: Request, res: Response, next: NextFunction) => void {
  return function adminGuard(req, res, next): void {
    if (routeKeyForRequest(req) !== ADMIN_INGEST_ROUTE_KEY) {
      next();
      return;
    }

    if (!isAuthorizedBearer(req.headers.authorization, config.admin.token)) {
      sendError(res, "UNAUTHORIZED");
      return;
    }

    const limit = rateLimiter.consume(req.ip ?? "unknown");
    if (!limit.allowed) {
      res.setHeader("Retry-After", String(limit.retryAfterSeconds));
      sendError(res, "RATE_LIMITED");
      return;
    }

    next();
  };
}

function sendError(res: Response, code: ApiErrorCode): void {
  const { status, message } = apiErrorDefinition(code);
  const body: ApiError = { error: { code, message } };
  res.status(status).json(body);
}
