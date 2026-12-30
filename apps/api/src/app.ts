import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import { AppModule, type AppModuleOptions } from "./app.module.js";
import type { AppConfig } from "./config/index.js";
import { ApiExceptionFilter } from "./http/api-exception.filter.js";
import { featureGateMiddleware } from "./http/feature-gate.middleware.js";
import {
  createJsonBodyErrorHandler,
  isNonJsonRequestBody,
  JSON_BODY_LIMIT_BYTES,
  parseObsTextJsonBody,
  validateUnframedJsonContentType,
} from "./http/json-body.js";
import { adminGuardMiddleware } from "./ingestion/admin-guard.middleware.js";
import { FixedWindowRateLimiter } from "./ingestion/admin-rate-limit.js";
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
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register(config, options),
    {
      bodyParser: false,
      logger: false,
    },
  );
  const logger = options.logger ?? createJsonLogger();
  const rateLimiter = app.get(FixedWindowRateLimiter);
  app.use(helmet());
  app.enableCors({
    origin: [...config.webOrigins],
    credentials: false,
  });
  app.use(createHttpRequestLoggerMiddleware(logger));
  app.use(featureGateMiddleware(config));
  app.use(adminGuardMiddleware(config, rateLimiter));
  app.use(validateUnframedJsonContentType());
  app.useBodyParser("raw", { limit: JSON_BODY_LIMIT_BYTES, type: isNonJsonRequestBody });
  app.useBodyParser("json", { limit: JSON_BODY_LIMIT_BYTES, strict: true });
  app.use(parseObsTextJsonBody());
  app.use(createJsonBodyErrorHandler());
  app.useGlobalFilters(new ApiExceptionFilter());
  return app;
}
