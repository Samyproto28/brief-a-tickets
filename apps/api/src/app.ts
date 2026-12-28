import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import helmet from "helmet";
import { AppModule } from "./app.module.js";
import type { AppConfig } from "./config/index.js";
import { ApiExceptionFilter } from "./http/api-exception.filter.js";

export type CreateAppOptions = Record<string, never>;

export async function createApp(
  config: AppConfig,
  _options: CreateAppOptions = {},
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(config), { logger: false });
  app.use(helmet());
  app.enableCors({
    origin: [...config.webOrigins],
    credentials: false,
  });
  app.useGlobalFilters(new ApiExceptionFilter());
  return app;
}
