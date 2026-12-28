import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const payload = exception instanceof HttpException ? exception.getResponse() : null;

    let message: string | string[] = 'Internal server error';
    let error = 'Internal Server Error';
    // Structured HttpException payloads (e.g. CSV import / bulk assignment reports)
    // may attach extra fields that clients need alongside the standard envelope.
    const extra: Record<string, unknown> = {};

    if (typeof payload === 'string') {
      message = payload;
    } else if (payload && typeof payload === 'object') {
      const body = payload as Record<string, unknown>;
      if (Array.isArray(body.message)) {
        message = body.message as string[];
      } else if (typeof body.message === 'string') {
        message = body.message;
      }
      if (typeof body.error === 'string') {
        error = body.error;
      } else {
        error = HttpStatus[status] ?? error;
      }
      for (const [key, value] of Object.entries(body)) {
        if (key !== 'message' && key !== 'error' && key !== 'statusCode') {
          extra[key] = value;
        }
      }
    }

    if (status >= 500) {
      this.logger.error(`${request.method} ${request.url}`, exception instanceof Error ? exception.stack : String(exception));
    }

    response.status(status).json({
      ...extra,
      statusCode: status,
      message,
      error,
      timestamp: new Date().toISOString(),
      path: request.url,
    });
  }
}
