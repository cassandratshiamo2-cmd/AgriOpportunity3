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

function getDevelopmentStackTrace(error: unknown): string | undefined {
  const traces: string[] = [];
  const visited = new Set<object>();
  let current: unknown = error;

  while (typeof current === 'object' && current !== null && !visited.has(current) &&
      traces.length < 3) {
    visited.add(current);
    if ('stack' in current && typeof current.stack === 'string') {
      const frames = current.stack
        .split(/\r?\n/)
        .slice(1, 13)
        .map((frame) => {
          if (/^\s*(?:params|parameters|values)\s*:/i.test(frame)) {
            return '    [REDACTED database parameters]';
          }
          return frame
            .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
            .replace(/\b(postgres(?:ql)?|https?):\/\/[^\s/@]+:[^\s/@]+@/gi, '$1://[REDACTED]@')
            .replace(
              /((?:password|token|secret|authorization|cookie|database_url|connectionstring)\s*[=:]\s*)[^\s,;]+/gi,
              '$1[REDACTED]',
            );
        });
      if (frames.length > 0) traces.push(frames.join('\n'));
    }
    current = 'cause' in current ? current.cause : undefined;
  }

  return traces.length > 0 ? traces.join('\nCaused by:\n').slice(0, 4_000) : undefined;
}

function getSafeFailureReason(error: unknown): string | undefined {
  const visited = new Set<object>();
  let current = error;
  while (typeof current === 'object' && current !== null && !visited.has(current)) {
    visited.add(current);
    if ('message' in current && typeof current.message === 'string') {
      if (/^connection terminated unexpectedly$/i.test(current.message)) {
        return 'Database connection terminated unexpectedly.';
      }
      if (/^connection terminated due to connection timeout$/i.test(current.message)) {
        return 'Database connection timed out.';
      }
    }
    current = 'cause' in current ? current.cause : undefined;
  }
  return undefined;
}

export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, _next) => {
  if (response.headersSent) return;

  const existingRequestId = response.locals.requestId ?? response.getHeader('x-request-id');
  const requestId =
    typeof existingRequestId === 'string' ? existingRequestId : randomUUID();
  if (!response.getHeader('x-request-id')) {
    response.setHeader('x-request-id', requestId);
  }
  const diagnostic = {
    requestId,
    ...getErrorDetails(error),
  };
  if (process.env.NODE_ENV !== 'production') {
    console.error('Request failed.', {
      ...diagnostic,
      ...(typeof response.locals.loginFailureStage === 'string'
        ? { stage: response.locals.loginFailureStage }
        : {}),
      ...(getSafeFailureReason(error)
        ? { failureReason: getSafeFailureReason(error) }
        : {}),
      method: request.method,
      path: request.path,
      stackTrace: getDevelopmentStackTrace(error),
    });
    response.status(500).json({
      error: 'An unexpected error occurred.',
      diagnostic,
    });
    return;
  }

  console.error('Request failed due to an internal server error.', diagnostic);
  response.status(500).json({ error: 'An unexpected error occurred.' });
};
