import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express from 'express';

process.env.DOTENV_CONFIG_PATH = 'test/.env.not-loaded-by-cors-tests';
process.env.DOTENV_CONFIG_QUIET = 'true';
process.env.NODE_ENV = 'development';
process.env.ACCESS_TOKEN_SECRET = 'test-only-secret-value-with-at-least-32-bytes';
process.env.ACCESS_TOKEN_ISSUER = 'https://cors-test.example.invalid';
process.env.ACCESS_TOKEN_AUDIENCE = 'agri-opportunity-cors-test';
process.env.ACCESS_TOKEN_TTL = '15m';
process.env.WEB_ORIGIN = 'http://localhost:8081';
process.env.WEB_ADDITIONAL_ORIGINS = 'http://127.0.0.1:8081';
process.env.WEB_COOKIE_SAME_SITE = 'lax';

const { webCors } = await import('../src/middleware/web-cors.js');
const { isVerifiedWebRequest } = await import('../src/middleware/web-auth.js');

async function startCorsServer(context: test.TestContext): Promise<string> {
  const app = express();
  app.use(webCors);
  app.get('/api/opportunities', (request, response) => {
    if (!isVerifiedWebRequest(request)) {
      response.status(403).json({ error: 'Request could not be verified.' });
      return;
    }
    response.json({
      items: [{
        id: 'fixture-opportunity',
        title: 'Fixture opportunity',
        category: 'Bursary',
      }],
    });
  });

  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await listening;
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

test('Expo web port 8081 can call the local API with credentialed CORS', async (context) => {
  const baseUrl = await startCorsServer(context);
  for (const origin of ['http://localhost:8081', 'http://127.0.0.1:8081']) {
    for (const path of [
      '/api/opportunities/recommended',
      '/api/saved-opportunities',
      '/api/opportunities?page=1&pageSize=4&sort=closingDate',
      '/api/profile',
    ]) {
      const preflight = await fetch(`${baseUrl}${path}`, {
        method: 'OPTIONS',
        headers: {
          origin,
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'x-agri-csrf',
        },
      });

      assert.equal(preflight.status, 204, `${origin} ${path}`);
      assert.equal(
        preflight.headers.get('access-control-allow-origin'),
        origin,
        `${origin} ${path}`,
      );
      assert.equal(
        preflight.headers.get('access-control-allow-credentials'),
        'true',
        `${origin} ${path}`,
      );
    }
  }

  for (const origin of ['http://localhost:8081', 'http://127.0.0.1:8081']) {
    const response = await fetch(`${baseUrl}/api/opportunities`, {
      headers: { origin, 'x-agri-csrf': '1' },
    });
    assert.equal(response.status, 200, origin);
    assert.deepEqual(await response.json(), {
      items: [{
        id: 'fixture-opportunity',
        title: 'Fixture opportunity',
        category: 'Bursary',
      }],
    });
  }
});

test('local Expo CORS rejects port 8082, arbitrary ports, and remote origins', async (context) => {
  const baseUrl = await startCorsServer(context);
  for (const origin of [
    'http://localhost:8082',
    'http://localhost:8083',
    'https://attacker.example.invalid',
  ]) {
    const response = await fetch(`${baseUrl}/api/opportunities`, {
      method: 'OPTIONS',
      headers: {
        origin,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'x-agri-csrf',
      },
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
});
