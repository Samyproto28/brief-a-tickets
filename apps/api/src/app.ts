import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import helmet from "helmet";
import { AppModule, type AppModuleOptions } from "./app.module.js";
import type { AppConfig } from "./config/index.js";
import { ApiExceptionFilter } from "./http/api-exception.filter.js";
import {
  createHttpRequestLoggerMiddleware,
  createJsonLogger,
  type JsonLogger,
} from "./logging/index.js";

export interface CreateAppOptions extends AppModuleOptions {
  logger?: JsonLogger;
}

export async function createApp(
  config: AppConfig,
  options: CreateAppOptions = {},
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(config, options), { logger: false });
  const logger = options.logger ?? createJsonLogger();
  app.use(helmet());
  app.enableCors({
    origin: [...config.webOrigins],
    credentials: false,
  });
  app.use(createHttpRequestLoggerMiddleware(logger));
  app.useGlobalFilters(new ApiExceptionFilter());
  return app;
}
