import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import test from 'node:test';

import { errorHandler } from '../src/middleware/error-handler.js';

process.env.NODE_ENV = 'development';

test('development diagnostics include only the missing PostgreSQL column and request ID', async (context) => {
  const app = express();
  app.get('/failure', (_request, _response, next) => {
    const postgresError = Object.assign(
      new Error('column "funding_benefits" does not exist'),
      { code: '42703' },
    );
    next(new Error('Database query failed.', { cause: postgresError }));
  });
  app.use(errorHandler);

  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await listening;
  const address = server.address() as AddressInfo;

  const originalConsoleError = console.error;
  console.error = () => undefined;
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/failure`);
    const body = await response.json() as {
      error: string;
      diagnostic: {
        requestId: string;
        errorCode: string;
        missingColumn?: string;
      };
    };

    assert.equal(response.status, 500);
    assert.equal(body.error, 'An unexpected error occurred.');
    assert.match(body.diagnostic.requestId, /^[0-9a-f-]{36}$/);
    assert.equal(body.diagnostic.errorCode, '42703');
    assert.equal(body.diagnostic.missingColumn, 'funding_benefits');
    assert.equal(JSON.stringify(body).includes('does not exist'), false);
  } finally {
    console.error = originalConsoleError;
  }
});
