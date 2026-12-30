import { Controller, HttpCode, Inject, Post } from "@nestjs/common";
import { ingestSummarySchema, type IngestSummary } from "@brief-a-tickets/contracts";
import { ApiHttpException } from "../http/api-http.exception.js";
import { ProviderError } from "../providers/provider-error.js";
import { defaultCorpusSourceDir } from "./corpus-paths.js";
import { IngestionService } from "./ingestion.service.js";

@Controller("api/admin/ingest")
export class AdminIngestController {
  constructor(@Inject(IngestionService) private readonly ingestion: IngestionService) {}

  @Post()
  @HttpCode(200)
  async ingest(): Promise<IngestSummary> {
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
