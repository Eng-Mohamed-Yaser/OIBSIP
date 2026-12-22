import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';
import { AppError } from '../shared/errors/app-error.js';
import { env } from '../config/env.js';

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: 'Request validation failed',
      data: { issues: error.issues.map(({ path, message }) => ({ path, message })) }
    });
    return;
  }

  if (error instanceof AppError) {
    res.status(error.statusCode).json({ success: false, message: error.message, data: { code: error.code } });
    return;
  }

  logger.error({ err: error }, 'Unhandled request error');
  res.status(500).json({
    success: false,
    message: 'Internal server error',
    data: env.NODE_ENV === 'development' && error instanceof Error ? { detail: error.message } : null
  });
};
