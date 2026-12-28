import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import { provideAppConfig, type AppConfig } from "./config/index.js";
import { LazyPrisma } from "./database/index.js";
import { HealthController } from "./health/health.controller.js";
import { HealthService } from "./health/health.service.js";
import { StatusController } from "./status/status.controller.js";
import { StatusService } from "./status/status.service.js";

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [StatusController, HealthController],
      providers: [provideAppConfig(config), StatusService, LazyPrisma, HealthService],
    };
  }
}
