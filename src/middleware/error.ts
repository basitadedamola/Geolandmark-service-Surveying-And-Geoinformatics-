import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../lib/http-error.js';
import { logger } from '../lib/logger.js';

interface PgError {
  code?: string;
  constraint?: string;
}

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ error: { message: `No route for ${req.method} ${req.path}` } });
}

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: { message: error.message, details: error.details } });
    return;
  }

  const pgError = error as PgError;
  if (pgError.code === '23505') {
    res.status(409).json({ error: { message: 'A record with these details already exists' } });
    return;
  }

  if (error instanceof SyntaxError && 'body' in error) {
    res.status(400).json({ error: { message: 'Request body is not valid JSON' } });
    return;
  }

  logger.error({ err: error }, 'unhandled error');
  res.status(500).json({ error: { message: 'Something went wrong on the server' } });
}
