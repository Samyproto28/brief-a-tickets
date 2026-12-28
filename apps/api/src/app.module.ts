import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import { provideAppConfig, type AppConfig } from "./config/index.js";
import { StatusController } from "./status/status.controller.js";
import { StatusService } from "./status/status.service.js";

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [StatusController],
      providers: [provideAppConfig(config), StatusService],
    };
  }
}
