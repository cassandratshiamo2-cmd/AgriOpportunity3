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

test('nested PostgreSQL diagnostics log SQLSTATE and a sanitized message without returning the message', async (context) => {
  const app = express();
  app.get('/failure', (_request, _response, next) => {
    const postgresError = Object.assign(
      new Error(
        'invalid input syntax for type uuid: "person@example.invalid"; password=secret-value token=access-token params=sql-parameter',
      ),
      { code: '22P02', name: 'DatabaseError' },
    );
    next(new Error('outer wrapper', {
      cause: new Error('query wrapper', {
        cause: new Error('driver wrapper', { cause: postgresError }),
      }),
    }));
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

  const logs: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => logs.push(args);
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/failure`);
    const body = await response.json() as { diagnostic: Record<string, unknown> };
    const [logMessage, logDiagnostic] = logs[0] ?? [];
    const databaseError = (logDiagnostic as {
      databaseError: { errorName: string; sqlState: string; message: string };
    }).databaseError;

    assert.equal(response.status, 500);
    assert.equal(logMessage, 'Request failed.');
    assert.equal(databaseError.errorName, 'DatabaseError');
    assert.equal(databaseError.sqlState, '22P02');
    assert.match(databaseError.message, /invalid input syntax for type uuid/);
    for (const sensitiveValue of [
      'person@example.invalid',
      'secret-value',
      'access-token',
      'sql-parameter',
    ]) {
      assert.equal(JSON.stringify(logDiagnostic).includes(sensitiveValue), false);
      assert.equal(JSON.stringify(body).includes(sensitiveValue), false);
    }
    assert.equal(JSON.stringify(body).includes('sqlState'), false);
    assert.equal(JSON.stringify(body).includes('message'), false);
  } finally {
    console.error = originalConsoleError;
  }
});

test('development error logs include stack frames without exception messages or credentials', async (context) => {
  const app = express();
  app.get('/failure', (_request, response, next) => {
    response.locals.requestId = 'c0a80101-0000-4000-8000-000000000003';
    response.locals.loginFailureStage = 'web_password_verification';
    const error = new Error('password=do-not-log-this');
    error.stack = [
      'Error: password=do-not-log-this',
      'params: email@example.invalid,secret-value',
      '    at error-handler.test.ts:1:1',
    ].join('\n');
    next(error);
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

  const logs: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => logs.push(args);
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/failure`);
    const body = await response.json() as { diagnostic: { requestId: string } };
    const [message, diagnostic] = logs[0] ?? [];

    assert.equal(response.status, 500);
    assert.equal(response.headers.get('x-request-id'), body.diagnostic.requestId);
    assert.equal(body.diagnostic.requestId, 'c0a80101-0000-4000-8000-000000000003');
    assert.equal(message, 'Request failed.');
    assert.equal(diagnostic.requestId, body.diagnostic.requestId);
    assert.equal(diagnostic.stage, 'web_password_verification');
    assert.match(diagnostic.stackTrace, /error-handler\.test\.ts/);
    assert.match(diagnostic.stackTrace, /REDACTED database parameters/);
    assert.equal(JSON.stringify(diagnostic).includes('do-not-log-this'), false);
    assert.equal(JSON.stringify(diagnostic).includes('email@example.invalid'), false);
    assert.equal(JSON.stringify(diagnostic).includes('secret-value'), false);
  } finally {
    console.error = originalConsoleError;
  }
});

test('development diagnostics name only allowlisted database connectivity failures', async (context) => {
  const app = express();
  app.get('/failure', (_request, _response, next) => {
    next(new Error('outer error', {
      cause: new Error('Connection terminated unexpectedly'),
    }));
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

  const logs: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => logs.push(args);
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/failure`);
    const [message, diagnostic] = logs[0] ?? [];
    assert.equal(response.status, 500);
    assert.equal(message, 'Request failed.');
    assert.equal(diagnostic.failureReason, 'Database connection terminated unexpectedly.');
    assert.equal(JSON.stringify(diagnostic).includes('outer error'), false);
    assert.equal(JSON.stringify(diagnostic).includes('Connection terminated unexpectedly'), false);
  } finally {
    console.error = originalConsoleError;
  }
});

test('production logs bounded error metadata without messages or sensitive details', async (context) => {
  const app = express();
  const requestId = 'c0a80101-0000-4000-8000-000000000004';
  const sensitiveMessage =
    'column "token_id" does not exist; password=credential-sentinel token=access-token-sentinel params=sql-parameter-sentinel';
  app.get('/failure', (_request, response, next) => {
    response.locals.requestId = requestId;
    const error = Object.assign(new Error(sensitiveMessage), { code: '42703' });
    error.name = 'E'.repeat(100);
    next(error);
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

  const originalNodeEnv = process.env.NODE_ENV;
  const originalConsoleError = console.error;
  const logs: unknown[][] = [];
  process.env.NODE_ENV = 'production';
  console.error = (...args: unknown[]) => logs.push(args);
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/failure`);
    const body = await response.json();
    const [message, diagnostic] = logs[0] ?? [];

    assert.equal(response.status, 500);
    assert.deepEqual(body, { error: 'An unexpected error occurred.' });
    assert.equal(message, 'Request failed due to an internal server error.');
    assert.deepEqual(diagnostic, {
      requestId,
      errorName: 'E'.repeat(80),
      errorCode: '42703',
      missingColumn: 'token_id',
      databaseError: {
        errorName: 'Error',
        sqlState: '42703',
        message: 'column [REDACTED] does not exist; password=[REDACTED] token=[REDACTED] params=[REDACTED]',
      },
    });
    assert.equal(JSON.stringify(logs).includes(sensitiveMessage), false);
    assert.equal(JSON.stringify(logs).includes('credential-sentinel'), false);
    assert.equal(JSON.stringify(logs).includes('access-token-sentinel'), false);
    assert.equal(JSON.stringify(logs).includes('sql-parameter-sentinel'), false);
    assert.equal(JSON.stringify(body).includes('42703'), false);
    assert.equal(JSON.stringify(body).includes('token_id'), false);
  } finally {
    console.error = originalConsoleError;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
});
