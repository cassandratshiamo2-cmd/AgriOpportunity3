import type { RequestHandler } from 'express';

import { env } from '../config/env.js';

export const webCors: RequestHandler = (request, response, next) => {
  const origin = request.get('origin');
  if (env.web.enabled && origin && env.web.origins.includes(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Credentials', 'true');
    response.vary('Origin');
  }

  if (request.method === 'OPTIONS') {
    if (!env.web.enabled || !origin || !env.web.origins.includes(origin)) {
      response.status(403).end();
      return;
    }

    response.setHeader(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    );
    response.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-Agri-CSRF',
    );
    response.status(204).end();
    return;
  }

  next();
};
