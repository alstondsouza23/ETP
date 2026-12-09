import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

import { logger } from '../config/logger.js';
import { HttpError, httpFromPgError } from '../lib/errors.js';

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation Error',
      message: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      details: err.issues,
    });
    return;
  }

  // Malformed JSON body
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Bad Request', message: 'Malformed JSON body' });
    return;
  }

  const httpErr = err instanceof HttpError ? err : httpFromPgError(err);
  if (httpErr) {
    if (httpErr.status >= 500) logger.error({ err }, 'Request failed');
    res.status(httpErr.status).json({
      error: httpErr.status === 409 ? 'Conflict' : httpErr.message,
      message: httpErr.message,
      details: httpErr.details,
    });
    return;
  }

  const status = typeof err?.status === 'number' ? err.status : 500;
  if (status >= 500) {
    logger.error({ err, path: req.path }, 'Unhandled request error');
  }
  res.status(status).json({
    error: status >= 500 ? 'Internal Server Error' : String(err?.message ?? 'Error'),
    message: status >= 500 ? 'Something went wrong on the server.' : String(err?.message ?? 'Error'),
  });
};
