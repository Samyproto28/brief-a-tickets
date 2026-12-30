import { Controller, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { ingestSummarySchema, type IngestSummary } from "@brief-a-tickets/contracts";
import { APP_CONFIG, type AppConfig } from "../config/index.js";
import { ApiHttpException } from "../http/api-http.exception.js";
import { ProviderError } from "../providers/provider-error.js";
import { isAuthorizedBearer } from "./admin-auth.js";
import { FixedWindowRateLimiter } from "./admin-rate-limit.js";
import { defaultCorpusSourceDir } from "./corpus-paths.js";
import { IngestionService } from "./ingestion.service.js";

@Controller("api/admin/ingest")
export class AdminIngestController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(IngestionService) private readonly ingestion: IngestionService,
    @Inject(FixedWindowRateLimiter) private readonly rateLimiter: FixedWindowRateLimiter,
  ) {}

  @Post()
  @HttpCode(200)
  async ingest(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<IngestSummary> {
    const limit = this.rateLimiter.consume(request.ip ?? "unknown");
    if (!limit.allowed) {
      response.setHeader("Retry-After", String(limit.retryAfterSeconds));
      throw new ApiHttpException("RATE_LIMITED");
    }

    if (!isAuthorizedBearer(request.headers.authorization, this.config.admin.token)) {
      throw new ApiHttpException("UNAUTHORIZED");
    }

    try {
      const summary = await this.ingestion.ingestCorpus(defaultCorpusSourceDir());
      return ingestSummarySchema.parse(summary);
    } catch (error) {
      if (error instanceof ProviderError) {
        throw new ApiHttpException("PROVIDER_ERROR");
      }
      throw new ApiHttpException("INTERNAL_ERROR");
    }
  }
}
