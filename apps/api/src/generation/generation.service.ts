import type { GenerationResponse } from "@brief-a-tickets/contracts";
import type { AppConfig } from "../config/index.js";
import { ApiHttpException } from "../http/api-http.exception.js";
import { GenerationPipelineError, type GenerationPipeline } from "./generation.pipeline.js";

export class GenerationService {
  constructor(
    private readonly config: AppConfig,
    private readonly pipeline: GenerationPipeline,
  ) {}

  async generate(brief: string): Promise<GenerationResponse> {
    if (this.config.flags.generationEnabled === false) {
      throw new ApiHttpException("GENERATION_DISABLED");
    }

    try {
      return await this.pipeline.generate(brief);
    } catch (error) {
      if (error instanceof GenerationPipelineError) {
        throw new ApiHttpException(error.code);
      }
      throw error;
    }
  }
}
