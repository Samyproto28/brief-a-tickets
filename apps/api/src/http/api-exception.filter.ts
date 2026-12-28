import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import type { Response } from "express";
import type { ApiError, ApiErrorCode } from "@brief-a-tickets/contracts";
import { ApiHttpException, SAFE_ERROR_MESSAGES } from "./api-http.exception.js";

function codeForStatus(status: number): ApiErrorCode {
  switch (status) {
    case 400:
      return "BAD_REQUEST";
    case 404:
      return "NOT_FOUND";
    case 503:
      return "SERVICE_UNAVAILABLE";
    default:
      return "INTERNAL_ERROR";
  }
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    let status = 500;
    let code: ApiErrorCode = "INTERNAL_ERROR";

    if (exception instanceof ApiHttpException) {
      status = exception.getStatus();
      code = exception.code;
    } else if (exception instanceof HttpException) {
      const mappedCode = codeForStatus(exception.getStatus());
      if (mappedCode !== "INTERNAL_ERROR") {
        status = exception.getStatus();
        code = mappedCode;
      }
    }

    const body: ApiError = {
      error: {
        code,
        message: SAFE_ERROR_MESSAGES[code],
      },
    };
    response.status(status).json(body);
  }
}
