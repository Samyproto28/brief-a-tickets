import { Controller, Get, Inject } from "@nestjs/common";
import type { StatusResponse } from "@brief-a-tickets/contracts";
import { StatusService } from "./status.service.js";

@Controller("api/status")
export class StatusController {
  constructor(@Inject(StatusService) private readonly statusService: StatusService) {}

  @Get()
  getStatus(): StatusResponse {
    return this.statusService.getStatus();
  }
}
