import { Inject, Injectable } from "@nestjs/common";
import type { StatusResponse } from "@brief-a-tickets/contracts";
import { APP_CONFIG, type AppConfig } from "../config/index.js";

@Injectable()
export class StatusService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  getStatus(): StatusResponse {
    return {
      generationEnabled: this.config.flags.generationEnabled,
      demoKeyEnabled: this.config.flags.demoKeyEnabled,
      byokEnabled: this.config.flags.byokEnabled,
    };
  }
}
