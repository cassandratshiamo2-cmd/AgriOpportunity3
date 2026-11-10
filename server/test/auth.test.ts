import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import express from 'express';

import type { AuthRepository, AuthUser } from '../src/routes/auth.js';
import type { SafeUser } from '../src/services/auth-service.js';
import { errorHandler } from '../src/middleware/error-handler.js';

process.env.DOTENV_CONFIG_PATH = resolve(
  process.cwd(),
  'test',
  '.env.not-loaded-by-auth-tests',
);
process.env.DOTENV_CONFIG_QUIET = 'true';
process.env.ACCESS_TOKEN_SECRET = 'test-only-secret-value-with-at-least-32-bytes';
process.env.ACCESS_TOKEN_ISSUER = 'https://auth-test.example.invalid';
process.env.ACCESS_TOKEN_AUDIENCE = 'agri-opportunity-test';
process.env.ACCESS_TOKEN_TTL = '15m';
process.env.WEB_ORIGIN = 'https://web-test.example.invalid';
process.env.WEB_ADDITIONAL_ORIGINS = 'https://web-preview-test.example.invalid';
process.env.WEB_COOKIE_SAME_SITE = 'lax';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test';

const { createAuthRouter } = await import('../src/routes/auth.js');
const { webCors } = await import('../src/middleware/web-cors.js');
const {
  hashPassword,
  hashRefreshToken,
  verifyPassword,
} = await import('../src/services/auth-service.js');

const testUserId = 'c0a80101-0000-4000-8000-000000000001';
const validPassword = 'correct-horse-battery-staple';

interface TestHarness {
  baseUrl: string;
  repository: AuthRepository;
  storedUsers: Map<string, AuthUser>;
  storedProfiles: Map<string, { fullName: string; privacyConsentAt: Date; privacyNoticeVersion: string }>;
  storedSessions: Map<string, { userId: string; expiresAt: Date; revokedAt?: Date }>;
  loginDiagnostics: Array<{
    stage: string;
    correlationId: string;
    errorName: string;
    errorCode?: string;
  }>;
  findByIdCalls: () => number;
}

async function createHarness(
  context: TestContext,
  tokenCreator?: (user: SafeUser) => Promise<string>,
): Promise<TestHarness> {
  const storedUsers = new Map<string, AuthUser>();
  const storedProfiles = new Map<string, { fullName: string; privacyConsentAt: Date; privacyNoticeVersion: string }>();
  const storedSessions = new Map<string, { userId: string; expiresAt: Date; revokedAt?: Date }>();
  const revokedTokens = new Set<string>();
  const loginDiagnostics: TestHarness['loginDiagnostics'] = [];
  let findByIdCallCount = 0;

  const repository: AuthRepository = {
    async createUser(email, passwordHash, profile) {
      if (storedUsers.has(email)) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }

      const user: AuthUser = {
        id: testUserId,
        email,
        role: 'user',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        passwordHash,
      };
      storedUsers.set(email, user);
      storedProfiles.set(email, profile);
      if (profile.refreshTokenHash) {
        storedSessions.set(profile.refreshTokenHash, {
          userId: user.id,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
      }
      return {
        id: user.id,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
      };
    },

    async findUserByEmail(email) {
      return storedUsers.get(email);
    },

    async findUserById(userId): Promise<SafeUser | undefined> {
      findByIdCallCount += 1;
      const user = [...storedUsers.values()].find((candidate) => candidate.id === userId);
      if (!user) return undefined;

      return {
        id: user.id,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
      };
    },
    async isTokenRevoked(tokenId) {
      return revokedTokens.has(tokenId);
    },
    async revokeToken(tokenId) {
      revokedTokens.add(tokenId);
    },
    async createSession(userId, tokenHash, expiresAt) {
      storedSessions.set(tokenHash, { userId, expiresAt });
    },
    async rotateSession(oldTokenHash, newTokenHash, expiresAt) {
      const current = storedSessions.get(oldTokenHash);
      if (!current || current.revokedAt || current.expiresAt <= new Date()) return undefined;
      current.revokedAt = new Date();
      storedSessions.set(newTokenHash, { userId: current.userId, expiresAt });
      return current.userId;
    },
    async logoutSession(userId, tokenId, _expiresAt, tokenHash) {
      const session = storedSessions.get(tokenHash);
      if (!session || session.userId !== userId || session.revokedAt) return false;
      session.revokedAt = new Date();
      revokedTokens.add(tokenId);
      return true;
    },
  };

  const app = express();
  app.use(webCors);
  app.use(express.json());
  app.use(
    '/api/auth',
    createAuthRouter(repository, (diagnostic) => {
      loginDiagnostics.push(diagnostic);
    }, tokenCreator),
  );
  app.use(errorHandler);

  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;
  context.after(
    () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => {
          if (error) rejectClose(error);
          else resolveClose();
        });
      }),
  );

  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    repository,
    storedUsers,
    storedProfiles,
    storedSessions,
    loginDiagnostics,
    findByIdCalls: () => findByIdCallCount,
  };
}

async function postJson(
  baseUrl: string,
  path: string,
  body: Record<string, unknown>,
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function postWebJson(
  baseUrl: string,
  path: string,
  body: Record<string, unknown>,
  origin = 'https://web-test.example.invalid',
  includeCsrf = true,
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin,
      ...(includeCsrf ? { 'x-agri-csrf': '1' } : {}),
    },
    body: JSON.stringify(body),
  });
}

function sessionCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie);
  return setCookie.split(';', 1)[0];
}

test('registration succeeds with normalized email and a stored password hash', async (context) => {
  const harness = await createHarness(context);
  const response = await postJson(harness.baseUrl, '/api/auth/register', {
    fullName: 'New User',
    email: ' New.User@Example.com ',
    password: validPassword,
    privacyConsent: true,
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(body.user.email, 'new.user@example.com');
  assert.equal(typeof body.accessToken, 'string');
  assert.equal('passwordHash' in body.user, false);

  const storedUser = harness.storedUsers.get('new.user@example.com');
  assert.ok(storedUser?.passwordHash);
  assert.ok(storedUser.passwordHash !== validPassword, 'Password must be stored as a hash.');
  assert.equal(await verifyPassword(storedUser.passwordHash, validPassword), true);
  assert.equal(harness.storedProfiles.get('new.user@example.com')?.fullName, 'New User');
  assert.equal(harness.storedProfiles.get('new.user@example.com')?.privacyNoticeVersion, 'agrio-privacy-v1');
  assert.ok(harness.storedSessions.has(hashRefreshToken(body.refreshToken)));
});

test('registration returns the existing duplicate-email response', async (context) => {
  const harness = await createHarness(context);
  const existingHash = await hashPassword(validPassword);
  await harness.repository.createUser('existing@example.com', existingHash, {
    fullName: 'Existing User',
    privacyConsentAt: new Date(),
    privacyNoticeVersion: 'agrio-privacy-v1',
  });

  const response = await postJson(harness.baseUrl, '/api/auth/register', {
    fullName: 'Existing User',
    email: 'EXISTING@example.com',
    password: validPassword,
    privacyConsent: true,
  });

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: 'An account with this email already exists.',
  });
  assert.equal(harness.storedUsers.size, 1);
});

test('login succeeds with a valid password and returns safe user information', async (context) => {
  const harness = await createHarness(context);
  const passwordHash = await hashPassword(validPassword);
  await harness.repository.createUser('login@example.com', passwordHash, {
    fullName: 'Login User',
    privacyConsentAt: new Date(),
    privacyNoticeVersion: 'agrio-privacy-v1',
  });

  const response = await postJson(harness.baseUrl, '/api/auth/login', {
    email: 'LOGIN@example.com',
    password: validPassword,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.user.email, 'login@example.com');
  assert.equal(typeof body.accessToken, 'string');
  assert.equal(typeof body.refreshToken, 'string');
  assert.equal('passwordHash' in body.user, false);

  const currentUser = await fetch(`${harness.baseUrl}/api/auth/me`, {
    headers: { authorization: `Bearer ${body.accessToken}` },
  });
  assert.equal(currentUser.status, 200);
  assert.equal((await currentUser.json()).user.email, 'login@example.com');
});

test('mobile refresh rotates a session and rejects reuse of the old refresh token', async (context) => {
  const harness = await createHarness(context);
  const registration = await postJson(harness.baseUrl, '/api/auth/register', {
    fullName: 'Session User',
    email: 'session@example.com',
    password: validPassword,
    privacyConsent: true,
  });
  const original = await registration.json();

  const refreshed = await postJson(harness.baseUrl, '/api/auth/refresh', {
    refreshToken: original.refreshToken,
  });
  const rotated = await refreshed.json();
  assert.equal(refreshed.status, 200);
  assert.notEqual(rotated.refreshToken, original.refreshToken);
  assert.equal(typeof rotated.accessToken, 'string');

  const reuse = await postJson(harness.baseUrl, '/api/auth/refresh', {
    refreshToken: original.refreshToken,
  });
  assert.equal(reuse.status, 401);
});

test('native logout revokes both access and refresh tokens', async (context) => {
  const harness = await createHarness(context);
  const registration = await postJson(harness.baseUrl, '/api/auth/register', {
    fullName: 'Logout User',
    email: 'logout@example.com',
    password: validPassword,
    privacyConsent: true,
  });
  const session = await registration.json();
  const logout = await fetch(`${harness.baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${session.accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  });
  assert.equal(logout.status, 204);

  const currentUser = await fetch(`${harness.baseUrl}/api/auth/me`, {
    headers: { authorization: `Bearer ${session.accessToken}` },
  });
  assert.equal(currentUser.status, 401);
  const refresh = await postJson(harness.baseUrl, '/api/auth/refresh', {
    refreshToken: session.refreshToken,
  });
  assert.equal(refresh.status, 401);
});

test('login rejects an incorrect password with the generic response', async (context) => {
  const harness = await createHarness(context);
  const passwordHash = await hashPassword(validPassword);
  await harness.repository.createUser('login@example.com', passwordHash, {
    fullName: 'Login User',
    privacyConsentAt: new Date(),
    privacyNoticeVersion: 'agrio-privacy-v1',
  });

  const response = await postJson(harness.baseUrl, '/api/auth/login', {
    email: 'login@example.com',
    password: 'incorrect-password',
  });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Invalid email or password.' });
});

test('login database failures log only safe diagnostic fields', async (context) => {
  const harness = await createHarness(context);
  harness.repository.findUserByEmail = async () => {
    throw new Error('sensitive wrapper detail', {
      cause: Object.assign(new Error('sensitive database detail'), { code: '08006' }),
    });
  };

  const response = await postJson(harness.baseUrl, '/api/auth/login', {
    email: 'login@example.com',
    password: validPassword,
  });

  assert.equal(response.status, 500);
  const errorBody = await response.json();
  assert.equal(errorBody.error, 'An unexpected error occurred.');
  assert.equal(errorBody.diagnostic.errorCode, '08006');
  assert.match(errorBody.diagnostic.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(JSON.stringify(errorBody).includes('sensitive database detail'), false);
  const [diagnostic] = harness.loginDiagnostics;
  assert.equal(diagnostic.stage, 'database_lookup');
  assert.match(diagnostic.correlationId, /^[0-9a-f-]{36}$/);
  assert.equal(response.headers.get('x-request-id'), diagnostic.correlationId);
  assert.equal(diagnostic.errorName, 'Error');
  assert.equal(diagnostic.errorCode, undefined);
  assert.deepEqual(diagnostic.causes, [{ errorName: 'Error', errorCode: '08006' }]);
  assert.equal(JSON.stringify(diagnostic).includes('sensitive wrapper detail'), false);
  assert.equal(JSON.stringify(diagnostic).includes('sensitive database detail'), false);
});

test('login password-verification failures log only safe diagnostic fields', async (context) => {
  const harness = await createHarness(context);
  await harness.repository.createUser('login@example.com', 'invalid-password-hash', {
    fullName: 'Login User',
    privacyConsentAt: new Date(),
    privacyNoticeVersion: 'agrio-privacy-v1',
  });

  const response = await postJson(harness.baseUrl, '/api/auth/login', {
    email: 'login@example.com',
    password: validPassword,
  });

  assert.equal(response.status, 500);
  const errorBody = await response.json();
  assert.equal(errorBody.error, 'An unexpected error occurred.');
  assert.equal(typeof errorBody.diagnostic.errorName, 'string');
  assert.equal(JSON.stringify(errorBody).includes('invalid-password-hash'), false);
  const [diagnostic] = harness.loginDiagnostics;
  assert.equal(diagnostic.stage, 'password_verification');
  assert.match(diagnostic.correlationId, /^[0-9a-f-]{36}$/);
  assert.equal(response.headers.get('x-request-id'), diagnostic.correlationId);
  assert.equal(typeof diagnostic.errorName, 'string');
  assert.equal(JSON.stringify(diagnostic).includes('invalid-password-hash'), false);
});

test('login token-creation failures log only safe diagnostic fields', async (context) => {
  const harness = await createHarness(context, async () => {
    throw Object.assign(new Error('sensitive token creation detail'), {
      code: 'TOKEN_SECRET',
    });
  });
  const passwordHash = await hashPassword(validPassword);
  await harness.repository.createUser('login@example.com', passwordHash, {
    fullName: 'Login User',
    privacyConsentAt: new Date(),
    privacyNoticeVersion: 'agrio-privacy-v1',
  });

  const response = await postJson(harness.baseUrl, '/api/auth/login', {
    email: 'login@example.com',
    password: validPassword,
  });

  assert.equal(response.status, 500);
  const errorBody = await response.json();
  assert.equal(errorBody.error, 'An unexpected error occurred.');
  assert.match(errorBody.diagnostic.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(JSON.stringify(errorBody).includes('sensitive token creation detail'), false);
  const [diagnostic] = harness.loginDiagnostics;
  assert.equal(diagnostic.stage, 'access_token_creation');
  assert.match(diagnostic.correlationId, /^[0-9a-f-]{36}$/);
  assert.equal(response.headers.get('x-request-id'), diagnostic.correlationId);
  assert.equal(diagnostic.errorName, 'Error');
  assert.equal(diagnostic.errorCode, undefined);
  assert.equal(JSON.stringify(diagnostic).includes('sensitive token creation detail'), false);
  assert.equal(JSON.stringify(diagnostic).includes('TOKEN_SECRET'), false);
});

test('GET /me rejects a missing token without looking up a user', async (context) => {
  const harness = await createHarness(context);
  const response = await fetch(`${harness.baseUrl}/api/auth/me`);

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Authentication required.' });
  assert.equal(harness.findByIdCalls(), 0);
});

test('GET /me rejects an invalid token without looking up a user', async (context) => {
  const harness = await createHarness(context);
  const response = await fetch(`${harness.baseUrl}/api/auth/me`, {
    headers: { authorization: 'Bearer not-a-valid-token' },
  });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    error: 'Invalid or expired access token.',
  });
  assert.equal(harness.findByIdCalls(), 0);
});

test('web registration sets an HttpOnly Secure session cookie without returning a token', async (context) => {
  const harness = await createHarness(context);
  const response = await postWebJson(
    harness.baseUrl,
    '/api/auth/web/register',
    {
      email: 'web.user@example.com',
      fullName: 'Web User',
      password: validPassword,
      privacyConsent: true,
      rememberMe: false,
    },
  );
  const body = await response.json();
  const cookie = response.headers.get('set-cookie') ?? '';

  assert.equal(response.status, 201);
  assert.equal(body.user.email, 'web.user@example.com');
  assert.equal('accessToken' in body, false);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\/api/);
  assert.doesNotMatch(cookie, /Max-Age=/);
  assert.equal(
    response.headers.get('access-control-allow-origin'),
    'https://web-test.example.invalid',
  );
  assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
});

test('web Remember me creates a persistent cookie bounded by its web token TTL', async (context) => {
  const harness = await createHarness(context);
  const response = await postWebJson(
    harness.baseUrl,
    '/api/auth/web/register',
    {
      email: 'remembered@example.com',
      fullName: 'Remembered User',
      password: validPassword,
      privacyConsent: true,
      rememberMe: true,
    },
  );

  assert.equal(response.status, 201);
  assert.match(response.headers.get('set-cookie') ?? '', /Max-Age=604800/);
});

test('web session restoration and logout use the HttpOnly cookie', async (context) => {
  const harness = await createHarness(context);
  const registration = await postWebJson(
    harness.baseUrl,
    '/api/auth/web/register',
    {
      email: 'browser.session@example.com',
      fullName: 'Browser User',
      password: validPassword,
      privacyConsent: true,
      rememberMe: true,
    },
  );
  const cookie = sessionCookie(registration);
  const browserHeaders = {
    origin: 'https://web-test.example.invalid',
    'x-agri-csrf': '1',
    cookie,
  };

  const currentUser = await fetch(`${harness.baseUrl}/api/auth/me`, {
    headers: browserHeaders,
  });
  assert.equal(currentUser.status, 200);
  assert.equal((await currentUser.json()).user.email, 'browser.session@example.com');

  const previewCurrentUser = await fetch(`${harness.baseUrl}/api/auth/me`, {
    headers: {
      ...browserHeaders,
      origin: 'https://web-preview-test.example.invalid',
    },
  });
  assert.equal(previewCurrentUser.status, 200);
  assert.equal((await previewCurrentUser.json()).user.email, 'browser.session@example.com');

  const logout = await fetch(`${harness.baseUrl}/api/auth/web/logout`, {
    method: 'POST',
    headers: {
      origin: 'https://web-test.example.invalid',
      'x-agri-csrf': '1',
      cookie,
    },
  });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('set-cookie') ?? '', /Max-Age=0/);
});

test('web login accepts shared accounts from both explicitly approved origins', async (context) => {
  const harness = await createHarness(context);
  const passwordHash = await hashPassword(validPassword);
  await harness.repository.createUser('shared.account@example.com', passwordHash, {
    fullName: 'Shared Account',
    privacyConsentAt: new Date(),
    privacyNoticeVersion: 'agrio-privacy-v1',
  });

  for (const origin of [
    'https://web-test.example.invalid',
    'https://web-preview-test.example.invalid',
  ]) {
    const response = await postWebJson(
      harness.baseUrl,
      '/api/auth/web/login',
      {
        email: 'SHARED.ACCOUNT@example.com',
        password: validPassword,
        rememberMe: false,
      },
      origin,
    );
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.user.email, 'shared.account@example.com');
    assert.equal('accessToken' in body, false);
    assert.match(response.headers.get('set-cookie') ?? '', /HttpOnly/);
    assert.match(response.headers.get('set-cookie') ?? '', /Secure/);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
  }
});

test('web session restoration clears invalid cookies without exposing token details', async (context) => {
  const harness = await createHarness(context);
  const response = await fetch(`${harness.baseUrl}/api/auth/me`, {
    headers: {
      origin: 'https://web-test.example.invalid',
      'x-agri-csrf': '1',
      cookie: '__Secure-agriopportunity_session=not-a-valid-token',
    },
  });

  assert.equal(response.status, 401);
  assert.match(response.headers.get('set-cookie') ?? '', /Max-Age=0/);
  assert.deepEqual(await response.json(), {
    error: 'Invalid or expired access token.',
  });
});

test('web authentication rejects untrusted origins and missing CSRF headers', async (context) => {
  const harness = await createHarness(context);
  const allowedAdditionalOrigin = await postWebJson(
    harness.baseUrl,
    '/api/auth/web/login',
    { email: 'user@example.com', password: validPassword },
    'https://web-preview-test.example.invalid',
  );
  assert.equal(allowedAdditionalOrigin.status, 401);

  const untrustedOrigin = await postWebJson(
    harness.baseUrl,
    '/api/auth/web/login',
    { email: 'user@example.com', password: validPassword },
    'https://attacker.example.invalid',
  );
  assert.equal(untrustedOrigin.status, 403);

  const missingCsrf = await postWebJson(
    harness.baseUrl,
    '/api/auth/web/login',
    { email: 'user@example.com', password: validPassword },
    'https://web-test.example.invalid',
    false,
  );
  assert.equal(missingCsrf.status, 403);

  const invalidCsrf = await fetch(`${harness.baseUrl}/api/auth/web/login`, {
    method: 'POST',
    headers: {
      origin: 'https://web-test.example.invalid',
      'content-type': 'application/json',
      'x-agri-csrf': 'invalid',
    },
    body: JSON.stringify({ email: 'user@example.com', password: validPassword }),
  });
  assert.equal(invalidCsrf.status, 403);
});

test('web CORS allows configured origins only and handles credentialed preflight', async (context) => {
  const harness = await createHarness(context);
  const allowedPreflight = await fetch(`${harness.baseUrl}/api/auth/web/login`, {
    method: 'OPTIONS',
    headers: {
      origin: 'https://web-test.example.invalid',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type,x-agri-csrf',
    },
  });

  assert.equal(allowedPreflight.status, 204);
  assert.equal(
    allowedPreflight.headers.get('access-control-allow-origin'),
    'https://web-test.example.invalid',
  );
  assert.equal(allowedPreflight.headers.get('access-control-allow-credentials'), 'true');
  assert.match(
    allowedPreflight.headers.get('access-control-allow-headers') ?? '',
    /X-Agri-CSRF/i,
  );

  const allowedAdditionalPreflight = await fetch(
    `${harness.baseUrl}/api/auth/web/login`,
    {
      method: 'OPTIONS',
      headers: {
        origin: 'https://web-preview-test.example.invalid',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type,x-agri-csrf',
      },
    },
  );
  assert.equal(allowedAdditionalPreflight.status, 204);
  assert.equal(
    allowedAdditionalPreflight.headers.get('access-control-allow-origin'),
    'https://web-preview-test.example.invalid',
  );
  assert.equal(
    allowedAdditionalPreflight.headers.get('access-control-allow-credentials'),
    'true',
  );

  const rejectedPreflight = await fetch(`${harness.baseUrl}/api/auth/web/login`, {
    method: 'OPTIONS',
    headers: { origin: 'https://attacker.example.invalid' },
  });
  assert.equal(rejectedPreflight.status, 403);
  assert.equal(rejectedPreflight.headers.get('access-control-allow-origin'), null);
});
