import { Controller, HttpCode, Inject, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { generationRequestSchema, type GenerationResponse } from "@brief-a-tickets/contracts";
import { ApiHttpException } from "../http/api-http.exception.js";
import { GenerationService } from "./generation.service.js";

@Controller("api/generations")
export class GenerationsController {
  constructor(@Inject(GenerationService) private readonly generation: GenerationService) {}

  @Post()
  @HttpCode(200)
  async generate(@Req() request: Request): Promise<GenerationResponse> {
    const parsed = generationRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ApiHttpException("BAD_REQUEST");
    }

    return this.generation.generate(parsed.data.brief);
  }
}
