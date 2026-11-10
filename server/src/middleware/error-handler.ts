import type { ErrorRequestHandler } from 'express';
import { randomUUID } from 'node:crypto';

function getErrorDetails(error: unknown): {
  errorName: string;
  errorCode?: string;
  missingColumn?: string;
} {
  const errorName = typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      typeof error.name === 'string'
    ? error.name.slice(0, 80)
    : 'Error';
  const visited = new Set<object>();
  let current = error;
  let errorCode: string | undefined;
  let missingColumn: string | undefined;
  for (let depth = 0; depth < 3 && typeof current === 'object' &&
      current !== null && !visited.has(current); depth += 1) {
    visited.add(current);
    if (
      'code' in current &&
      typeof current.code === 'string' &&
      /^[0-9A-Z]{5}$/.test(current.code)
    ) {
      errorCode = current.code;
    }
    if (errorCode === '42703' && 'message' in current &&
        typeof current.message === 'string') {
      const match = /column\s+"([A-Za-z_][A-Za-z0-9_$]*)"\s+does not exist/i
        .exec(current.message);
      if (match) missingColumn = match[1];
    }
    if (errorCode && (errorCode !== '42703' || missingColumn)) break;
    current = 'cause' in current ? current.cause : undefined;
  }

  return {
    errorName,
    ...(errorCode ? { errorCode } : {}),
    ...(missingColumn ? { missingColumn } : {}),
  };
}

export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, _next) => {
  if (response.headersSent) return;

  const requestId = randomUUID();
  const diagnostic = {
    requestId,
    ...getErrorDetails(error),
  };
  if (process.env.NODE_ENV !== 'production') {
    console.error('Request failed.', {
      ...diagnostic,
      method: request.method,
      path: request.path,
    });
    response.status(500).json({
      error: 'An unexpected error occurred.',
      diagnostic,
    });
    return;
  }

  console.error('Request failed due to an internal server error.', { requestId });
  response.status(500).json({ error: 'An unexpected error occurred.' });
};
