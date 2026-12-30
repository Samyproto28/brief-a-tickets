import type { NextFunction, Request, Response } from "express";
import type { ApiError, ApiErrorCode } from "@brief-a-tickets/contracts";
import type { AppConfig } from "../config/index.js";
import { apiErrorDefinition } from "./api-http.exception.js";

interface FeatureGate {
  readonly isEnabled: (config: AppConfig) => boolean;
  readonly disabledCode: ApiErrorCode;
}

export const ADMIN_INGEST_ROUTE_KEY = "POST /api/admin/ingest";

const FEATURE_GATES: ReadonlyMap<string, FeatureGate> = new Map<string, FeatureGate>([
  [
    "POST /api/generations",
    {
      isEnabled: (config) => config.flags.generationEnabled,
      disabledCode: "GENERATION_DISABLED",
    },
  ],
  [
    ADMIN_INGEST_ROUTE_KEY,
    {
      isEnabled: (config) => config.flags.adminIngestEnabled,
      disabledCode: "NOT_FOUND",
    },
  ],
]);

function normalizePath(rawPath: string): string {
  const withoutTrailingSlashes = rawPath.replace(/\/+$/, "");
  return (withoutTrailingSlashes.length === 0 ? "/" : withoutTrailingSlashes).toLowerCase();
}

export function routeKeyForRequest(request: Request): string {
  const method = typeof request.method === "string" ? request.method.toUpperCase() : "";
  const path = normalizePath(typeof request.path === "string" ? request.path : "");
  return `${method} ${path}`;
}

export function featureGateMiddleware(
  config: AppConfig,
): (req: Request, res: Response, next: NextFunction) => void {
  return function featureGate(req, res, next): void {
    const gate = FEATURE_GATES.get(routeKeyForRequest(req));

    if (gate === undefined || gate.isEnabled(config)) {
      next();
      return;
    }

    const { status, message } = apiErrorDefinition(gate.disabledCode);
    const body: ApiError = {
      error: { code: gate.disabledCode, message },
    };
    res.status(status).json(body);
  };
}
