import { Controller, Get, Inject } from "@nestjs/common";
import type { HealthOk } from "@brief-a-tickets/contracts";
import { HealthService } from "./health.service.js";

@Controller("health")
export class HealthController {
  constructor(@Inject(HealthService) private readonly healthService: HealthService) {}

  @Get()
  check(): Promise<HealthOk> {
    return this.healthService.check();
  }
}
