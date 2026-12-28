import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import type { Response } from "express";
import type { ApiError, ApiErrorCode } from "@brief-a-tickets/contracts";
import {
  apiErrorCodeForStatus,
  apiErrorDefinition,
  ApiHttpException,
} from "./api-http.exception.js";

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    let code: ApiErrorCode = "INTERNAL_ERROR";

    if (exception instanceof ApiHttpException) {
      code = exception.code;
    } else if (exception instanceof HttpException) {
      code = apiErrorCodeForStatus(exception.getStatus()) ?? "INTERNAL_ERROR";
    }

    const { status, message } = apiErrorDefinition(code);
    const body: ApiError = {
      error: { code, message },
    };
    response.status(status).json(body);
  }
}
