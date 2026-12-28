import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { NextFunction, Request, Response } from "express";
import type { JsonLogger } from "./logger.js";

export function createHttpRequestLoggerMiddleware(
  logger: JsonLogger,
): (req: Request, res: Response, next: NextFunction) => void {
  return function httpRequestLoggerMiddleware(req: Request, res: Response, next: NextFunction) {
    const requestId = randomUUID();
    const startedAt = performance.now();

    res.on("finish", () => {
      const rawUrl = req.originalUrl || req.url;
      const path = rawUrl.split("?")[0] || "/";
      logger.info("http_request", {
        requestId,
        method: req.method,
        path,
        statusCode: res.statusCode,
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      });
    });

    next();
  };
}
