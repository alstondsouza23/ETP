export class HttpError extends Error {
  status: number;
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, message, details);
export const unauthorized = (message = 'Authentication required') => new HttpError(401, message);
export const forbidden = (message = 'You do not have access to this resource') => new HttpError(403, message);
export const notFound = (message = 'Not found') => new HttpError(404, message);
export const conflict = (message: string, details?: unknown) => new HttpError(409, message, details);

interface PgLikeError {
  code?: string;
  message?: string;
  detail?: string;
  constraint?: string;
}

/** Translate PostgreSQL errors (including our custom AB* SQLSTATEs) to HTTP. */
export function httpFromPgError(err: unknown): HttpError | null {
  const e = err as PgLikeError;
  if (!e || typeof e.code !== 'string') return null;
  switch (e.code) {
    case 'AB409':
      return new HttpError(409, e.message ?? 'Conflict');
    case 'AB404':
      return new HttpError(404, e.message ?? 'Not found');
    case 'AB403':
      return new HttpError(403, e.message ?? 'Forbidden');
    case '23505':
      return new HttpError(409, `Duplicate value${e.constraint ? ` (${e.constraint})` : ''}`, e.detail);
    case '23503':
      return new HttpError(400, 'Referenced record does not exist', e.detail);
    case '23514':
      return new HttpError(400, `Value violates a constraint${e.constraint ? ` (${e.constraint})` : ''}`);
    case '22P02':
    case '22023':
      return new HttpError(400, 'Invalid input value');
    default:
      return null;
  }
}
