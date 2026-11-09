import type { ErrorRequestHandler } from 'express';

export const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
  if (response.headersSent) return;

  console.error('Request failed due to an internal server error.');
  response.status(500).json({ error: 'An unexpected error occurred.' });
};
