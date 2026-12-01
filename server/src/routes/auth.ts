import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import { env } from '../config/env.js';
import { getDatabase } from '../db/client.js';
import { profiles, revokedTokens, userSessions, users } from '../db/schema/index.js';
import { createAuthenticate } from '../middleware/authenticate.js';
import {
  clearWebSessionCookie,
  getWebSessionTtl,
  requireWebRequestProtection,
  setWebSessionCookie,
} from '../middleware/web-auth.js';
import type { SafeUser } from '../services/auth-service.js';
import {
  createAccessToken,
  createRefreshToken,
  hashRefreshToken,
  hashPassword,
  verifyPassword,
} from '../services/auth-service.js';

export interface AuthUser extends SafeUser {
  passwordHash: string | null;
}

export interface AuthRepository {
  createUser(
    email: string,
    passwordHash: string,
    profile: {
      fullName: string;
      privacyConsentAt: Date;
      privacyNoticeVersion: string;
      refreshTokenHash?: string;
      role?: SafeUser['role'];
    },
  ): Promise<SafeUser>;
  findUserByEmail(email: string): Promise<AuthUser | undefined>;
  findUserById(userId: string): Promise<SafeUser | undefined>;
  createSession?(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  rotateSession?(
    oldTokenHash: string,
    newTokenHash: string,
    expiresAt: Date,
  ): Promise<string | undefined>;
  logoutSession?(
    userId: string,
    tokenId: string,
    expiresAt: Date,
    tokenHash: string,
  ): Promise<boolean>;
  isTokenRevoked?(tokenId: string): Promise<boolean>;
  revokeToken?(tokenId: string, expiresAt: Date): Promise<void>;
}

type LoginFailureStage =
  | 'database_lookup'
  | 'password_verification'
  | 'access_token_creation'
  | 'web_database_lookup'
  | 'web_password_verification'
  | 'web_access_token_creation'
  | 'web_session_cookie';

type LoginFailureDiagnostic = {
  stage: LoginFailureStage;
  correlationId: string;
  errorName: string;
  errorCode?: string;
  causes?: Array<{
    errorName: string;
    errorCode?: string;
  }>;
};

type LoginDiagnosticLogger = (diagnostic: LoginFailureDiagnostic) => void;

export type AdminRegistrationAuditEvent = {
  requestId: string;
  occurredAt: string;
  outcome:
    | 'disabled'
    | 'invalid_input'
    | 'rate_limited'
    | 'created'
    | 'duplicate_email'
    | 'failed';
  userId?: string;
};

type AdminRegistrationAuditLogger = (event: AdminRegistrationAuditEvent) => void;

export type AuthRouterOptions = {
  allowPublicAdminRegistration?: boolean;
  adminRegistrationAuditLogger?: AdminRegistrationAuditLogger;
};

const safeErrorNames = new Set([
  'AggregateError',
  'ConnectionError',
  'DatabaseError',
  'DrizzleError',
  'Error',
  'JWTExpired',
  'JWTInvalid',
  'PostgresError',
  'RangeError',
  'SyntaxError',
  'TypeError',
]);

const safeNonSqlErrorCodes = new Set([
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'ERR_SOCKET_CONNECTION_TIMEOUT',
  'ETIMEDOUT',
]);

function getSafeErrorName(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    typeof error.name === 'string' &&
    safeErrorNames.has(error.name)
  ) {
    return error.name;
  }

  return 'Error';
}

function getSafeErrorCode(error: unknown): string | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    (/^[0-9A-Z]{5}$/.test(error.code) || safeNonSqlErrorCodes.has(error.code))
  ) {
    return error.code;
  }

  return undefined;
}

function getErrorCause(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return undefined;

  const causeDescriptor = Object.getOwnPropertyDescriptor(error, 'cause');
  return causeDescriptor && 'value' in causeDescriptor ? causeDescriptor.value : undefined;
}

function getSafeErrorCauses(
  error: unknown,
): LoginFailureDiagnostic['causes'] {
  const causes: NonNullable<LoginFailureDiagnostic['causes']> = [];
  const visited = new Set<object>();
  let cause = getErrorCause(error);

  while (cause !== undefined && causes.length < 3) {
    if (typeof cause !== 'object' || cause === null || visited.has(cause)) break;
    visited.add(cause);

    const errorCode = getSafeErrorCode(cause);
    causes.push({
      errorName: getSafeErrorName(cause),
      ...(errorCode ? { errorCode } : {}),
    });
    cause = getErrorCause(cause);
  }

  return causes.length > 0 ? causes : undefined;
}

function logLoginFailure(diagnostic: LoginFailureDiagnostic): void {
  console.error('Login request failed.', diagnostic);
}

function logAdminRegistrationAudit(event: AdminRegistrationAuditEvent): void {
  console.info('Administrator registration audit event.', event);
}

function createAdminRegistrationAudit(
  response: Response,
  logger: AdminRegistrationAuditLogger,
): (outcome: AdminRegistrationAuditEvent['outcome'], userId?: string) => void {
  const requestId = randomUUID();
  response.setHeader('x-request-id', requestId);
  return (outcome, userId) => logger({
    requestId,
    occurredAt: new Date().toISOString(),
    outcome,
    ...(userId ? { userId } : {}),
  });
}

const registrationPasswordMinimumLength = 8;
const invalidRegistrationMessage =
  `Enter your name, a valid email, a password of at least ${registrationPasswordMinimumLength} characters, and accept the Privacy Notice.`;

const registrationSchema = z
  .object({
    fullName: z.string().trim().min(2).max(200),
    email: z.string().trim().email().max(320),
    password: z.string().min(registrationPasswordMinimumLength).max(128),
    privacyConsent: z.literal(true),
  })
  .strict();

const loginSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(128),
  })
  .strict();

const webRegistrationSchema = registrationSchema.extend({
  rememberMe: z.boolean().optional(),
});

const webLoginSchema = loginSchema.extend({
  rememberMe: z.boolean().optional(),
});

function isUniqueViolation(error: unknown): boolean {
  const visited = new Set<object>();
  let current: unknown = error;
  while (typeof current === 'object' && current !== null && !visited.has(current)) {
    visited.add(current);
    if ('code' in current && current.code === '23505') return true;
    current = getErrorCause(current);
  }
  return false;
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown):
  | { success: true; data: T }
  | { success: false } {
  const result = schema.safeParse(body);
  return result.success ? { success: true, data: result.data } : { success: false };
}

async function findDatabaseUserById(userId: string): Promise<SafeUser | undefined> {
  const [user] = await getDatabase()
    .select({
      id: users.id,
      email: users.email,
      role: users.role,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  return user;
}

const databaseAuthRepository: AuthRepository = {
  async createUser(email, passwordHash, profile) {
    return getDatabase().transaction(async (transaction) => {
      const [user] = await transaction
        .insert(users)
        .values({
          email,
          passwordHash,
          role: profile.role ?? 'user',
          privacyConsent: true,
          privacyConsentAt: profile.privacyConsentAt,
          privacyNoticeVersion: profile.privacyNoticeVersion,
        })
        .returning({
          id: users.id,
          email: users.email,
          role: users.role,
          createdAt: users.createdAt,
        });

      if (!user) {
        throw new Error('User registration did not return a user.');
      }

      await transaction.insert(profiles).values({
        userId: user.id,
        fullName: profile.fullName,
      });
      if (profile.refreshTokenHash) {
        await transaction.insert(userSessions).values({
          userId: user.id,
          tokenHash: profile.refreshTokenHash,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
      }

      return user;
    });
  },

  async findUserByEmail(email) {
    const [user] = await getDatabase()
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        createdAt: users.createdAt,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
      .limit(1);

    return user;
  },

  findUserById: findDatabaseUserById,
  async isTokenRevoked(tokenId) {
    const [revoked] = await getDatabase()
      .select({ tokenId: revokedTokens.tokenId })
      .from(revokedTokens)
      .where(eq(revokedTokens.tokenId, tokenId))
      .limit(1);
    return Boolean(revoked);
  },
  async revokeToken(tokenId, expiresAt) {
    await getDatabase()
      .insert(revokedTokens)
      .values({ tokenId, expiresAt })
      .onConflictDoNothing();
  },
  async createSession(userId, tokenHash, expiresAt) {
    await getDatabase().insert(userSessions).values({ userId, tokenHash, expiresAt });
  },
  async rotateSession(oldTokenHash, newTokenHash, expiresAt) {
    return getDatabase().transaction(async (transaction) => {
      const [session] = await transaction
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(and(
          eq(userSessions.tokenHash, oldTokenHash),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, new Date()),
        ))
        .returning({ userId: userSessions.userId });
      if (!session) return undefined;
      await transaction.insert(userSessions).values({
        userId: session.userId,
        tokenHash: newTokenHash,
        expiresAt,
      });
      return session.userId;
    });
  },
  async logoutSession(userId, tokenId, expiresAt, tokenHash) {
    return getDatabase().transaction(async (transaction) => {
      const [session] = await transaction
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(and(
          eq(userSessions.userId, userId),
          eq(userSessions.tokenHash, tokenHash),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, new Date()),
        ))
        .returning({ id: userSessions.id });
      if (!session) return false;
      await transaction.insert(revokedTokens)
        .values({ tokenId, expiresAt })
        .onConflictDoNothing();
      return true;
    });
  },
};

function createRouteLimiter(
  windowMs: number,
  limit: number,
  message: string,
  handler?: RequestHandler,
): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: message },
    ...(handler ? { handler } : {}),
  });
}

export function createAuthRouter(
  repository: AuthRepository = databaseAuthRepository,
  diagnosticLogger: LoginDiagnosticLogger = logLoginFailure,
  tokenCreator: typeof createAccessToken = createAccessToken,
  options: AuthRouterOptions = {},
): Router {
  const router = Router();
  const allowPublicAdminRegistration =
    options.allowPublicAdminRegistration ?? env.publicAdminRegistrationEnabled;
  const adminRegistrationAuditLogger =
    options.adminRegistrationAuditLogger ?? logAdminRegistrationAudit;
  const authenticate = createAuthenticate(
    repository.findUserById,
    repository.isTokenRevoked,
  );
  const requireWebProtection = requireWebRequestProtection();
  const registrationLimiter = createRouteLimiter(
    60 * 60 * 1000,
    5,
    'Too many registration attempts. Please try again later.',
  );
  const adminRegistrationLimiter = createRouteLimiter(
    60 * 60 * 1000,
    5,
    'Too many administrator registration attempts. Please try again later.',
    (_request, response) => {
      const audit = createAdminRegistrationAudit(response, adminRegistrationAuditLogger);
      audit('rate_limited');
      response.status(429).json({
        error: 'Too many administrator registration attempts. Please try again later.',
      });
    },
  );
  const loginLimiter = createRouteLimiter(
    15 * 60 * 1000,
    10,
    'Too many sign-in attempts. Please try again later.',
  );

  const registerMobileAccount: RequestHandler = async (request, response, next) => {
      const input = parseBody(registrationSchema, request.body);
      if (!input.success) {
        response.status(400).json({
          error: invalidRegistrationMessage,
        });
        return;
      }

      const email = input.data.email.toLowerCase();

      try {
        const passwordHash = await hashPassword(input.data.password);
        const refreshToken = createRefreshToken();
        const user = await repository.createUser(email, passwordHash, {
          fullName: input.data.fullName,
          privacyConsentAt: new Date(),
          privacyNoticeVersion: 'agrio-privacy-v1',
          refreshTokenHash: hashRefreshToken(refreshToken),
          role: 'user',
        });
        const accessToken = await createAccessToken(user);
        response.status(201).json({ user, accessToken, refreshToken });
      } catch (error: unknown) {
        if (isUniqueViolation(error)) {
          response.status(409).json({ error: 'An account with this email already exists.' });
          return;
        }

        next(error);
      }
    };

  router.post('/register', registrationLimiter, registerMobileAccount);

  router.get('/admin-registration-status', (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.status(200).json({ enabled: allowPublicAdminRegistration });
  });

  const registerMobileAdministrator: RequestHandler = async (request, response, next) => {
    const audit = createAdminRegistrationAudit(response, adminRegistrationAuditLogger);
    if (!allowPublicAdminRegistration) {
      audit('disabled');
      response.status(404).json({ error: 'Administrator registration is disabled.' });
      return;
    }

    const input = parseBody(registrationSchema, request.body);
    if (!input.success) {
      audit('invalid_input');
      response.status(400).json({
        error: invalidRegistrationMessage,
      });
      return;
    }

    const email = input.data.email.toLowerCase();
    let createdUserId: string | undefined;

    try {
      const passwordHash = await hashPassword(input.data.password);
      const refreshToken = createRefreshToken();
      const user = await repository.createUser(email, passwordHash, {
        fullName: input.data.fullName,
        privacyConsentAt: new Date(),
        privacyNoticeVersion: 'agrio-privacy-v1',
        refreshTokenHash: hashRefreshToken(refreshToken),
        role: 'admin',
      });
      createdUserId = user.id;
      if (user.role !== 'admin') {
        throw new Error('Administrator registration did not return an administrator account.');
      }

      const accessToken = await tokenCreator(user);
      audit('created', user.id);
      response.status(201).json({ user, accessToken, refreshToken });
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        audit('duplicate_email');
        response.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      audit('failed', createdUserId);
      next(error);
    }
  };

  router.post('/admin/register', adminRegistrationLimiter, registerMobileAdministrator);

  router.post('/login', loginLimiter, async (request, response, next) => {
    const input = parseBody(loginSchema, request.body);
    if (!input.success) {
      response.status(400).json({ error: 'A valid email and password are required.' });
      return;
    }

    const correlationId = randomUUID();
    response.setHeader('x-request-id', correlationId);
    let stage: LoginFailureStage = 'database_lookup';

    try {
      const user = await repository.findUserByEmail(input.data.email.toLowerCase());

      stage = 'password_verification';
      if (
        !user ||
        !user.passwordHash ||
        !(await verifyPassword(user.passwordHash, input.data.password))
      ) {
        response.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const { passwordHash: _passwordHash, ...safeUser } = user;
      stage = 'access_token_creation';
      const accessToken = await tokenCreator(safeUser);
      if (!repository.createSession) {
        throw new Error('Persistent mobile sessions are not configured.');
      }
      const refreshToken = createRefreshToken();
      await repository.createSession(
        safeUser.id,
        hashRefreshToken(refreshToken),
        new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      );
      response.status(200).json({ user: safeUser, accessToken, refreshToken });
    } catch (error: unknown) {
      const errorCode = getSafeErrorCode(error);
      const causes = getSafeErrorCauses(error);
      diagnosticLogger({
        stage,
        correlationId,
        errorName: getSafeErrorName(error),
        ...(errorCode ? { errorCode } : {}),
        ...(causes ? { causes } : {}),
      });
      next(error);
    }
  });

  const registerWebAccount: RequestHandler = async (request, response, next) => {
      const input = parseBody(webRegistrationSchema, request.body);
      if (!input.success) {
        response.status(400).json({ error: 'A valid email and password are required.' });
        return;
      }

      const email = input.data.email.toLowerCase();
      const rememberMe = input.data.rememberMe ?? false;

      try {
        const passwordHash = await hashPassword(input.data.password);
        const user = await repository.createUser(email, passwordHash, {
          fullName: input.data.fullName,
          privacyConsentAt: new Date(),
          privacyNoticeVersion: 'agrio-privacy-v1',
          role: 'user',
        });
        const accessToken = await tokenCreator(
          user,
          getWebSessionTtl(rememberMe),
        );
        setWebSessionCookie(response, accessToken, rememberMe);
        response.status(201).json({ user });
      } catch (error: unknown) {
        if (isUniqueViolation(error)) {
          response.status(409).json({
            error: 'An account with this email already exists.',
          });
          return;
        }

        next(error);
      }
    };

  router.post(
    '/web/register',
    requireWebProtection,
    registrationLimiter,
    registerWebAccount,
  );

  const registerWebAdministrator: RequestHandler = async (request, response, next) => {
    const audit = createAdminRegistrationAudit(response, adminRegistrationAuditLogger);
    if (!allowPublicAdminRegistration) {
      audit('disabled');
      response.status(404).json({ error: 'Administrator registration is disabled.' });
      return;
    }

    const input = parseBody(webRegistrationSchema, request.body);
    if (!input.success) {
      audit('invalid_input');
      response.status(400).json({
        error: invalidRegistrationMessage,
      });
      return;
    }

    const email = input.data.email.toLowerCase();
    const rememberMe = input.data.rememberMe ?? false;
    let createdUserId: string | undefined;

    try {
      const passwordHash = await hashPassword(input.data.password);
      const user = await repository.createUser(email, passwordHash, {
        fullName: input.data.fullName,
        privacyConsentAt: new Date(),
        privacyNoticeVersion: 'agrio-privacy-v1',
        role: 'admin',
      });
      createdUserId = user.id;
      if (user.role !== 'admin') {
        throw new Error('Administrator registration did not return an administrator account.');
      }

      const accessToken = await tokenCreator(user, getWebSessionTtl(rememberMe));
      setWebSessionCookie(response, accessToken, rememberMe);
      audit('created', user.id);
      response.status(201).json({ user });
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        audit('duplicate_email');
        response.status(409).json({
          error: 'An account with this email already exists.',
        });
        return;
      }

      audit('failed', createdUserId);
      next(error);
    }
  };

  router.post(
    '/web/admin/register',
    requireWebProtection,
    adminRegistrationLimiter,
    registerWebAdministrator,
  );

  router.post(
    '/web/login',
    requireWebProtection,
    loginLimiter,
    async (request, response, next) => {
      const input = parseBody(webLoginSchema, request.body);
      if (!input.success) {
        response.status(400).json({ error: 'A valid email and password are required.' });
        return;
      }

      const correlationId = randomUUID();
      response.setHeader('x-request-id', correlationId);
      response.locals.requestId = correlationId;
      let stage: LoginFailureStage = 'web_database_lookup';
      try {
        const user = await repository.findUserByEmail(
          input.data.email.toLowerCase(),
        );

        stage = 'web_password_verification';
        if (
          !user ||
          !user.passwordHash ||
          !(await verifyPassword(user.passwordHash, input.data.password))
        ) {
          response.status(401).json({ error: 'Invalid email or password.' });
          return;
        }

        const { passwordHash: _passwordHash, ...safeUser } = user;
        const rememberMe = input.data.rememberMe ?? false;
        stage = 'web_access_token_creation';
        const accessToken = await tokenCreator(
          safeUser,
          getWebSessionTtl(rememberMe),
        );
        stage = 'web_session_cookie';
        setWebSessionCookie(response, accessToken, rememberMe);
        response.status(200).json({ user: safeUser });
      } catch (error: unknown) {
        response.locals.loginFailureStage = stage;
        const errorCode = getSafeErrorCode(error);
        const causes = getSafeErrorCauses(error);
        diagnosticLogger({
          stage,
          correlationId,
          errorName: getSafeErrorName(error),
          ...(errorCode ? { errorCode } : {}),
          ...(causes ? { causes } : {}),
        });
        next(error);
      }
    },
  );

  router.post('/refresh', loginLimiter, async (request, response, next) => {
    const input = z.object({ refreshToken: z.string().min(40).max(200) }).safeParse(request.body);
    if (!input.success || !repository.rotateSession || !repository.findUserById) {
      response.status(400).json({ error: 'Refresh token is invalid.' });
      return;
    }
    try {
      const refreshToken = createRefreshToken();
      const userId = await repository.rotateSession(
        hashRefreshToken(input.data.refreshToken),
        hashRefreshToken(refreshToken),
        new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      );
      if (!userId) {
        response.status(401).json({ error: 'Session expired. Please sign in again.' });
        return;
      }
      const user = await repository.findUserById(userId);
      if (!user) {
        response.status(401).json({ error: 'Session expired. Please sign in again.' });
        return;
      }
      response.json({ user, accessToken: await tokenCreator(user), refreshToken });
    } catch (error) {
      next(error);
    }
  });

  const respondWithAuthenticatedUser = (request: Request, response: Response) => {
    if (!request.authenticatedUser) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }

    response.status(200).json({ user: request.authenticatedUser });
  };

  router.get('/me', authenticate, respondWithAuthenticatedUser);

  const revokeAuthenticatedToken: RequestHandler = async (request, response, next) => {
    const tokenId = request.authenticatedTokenId;
    const expiresAt = request.authenticatedTokenExpiresAt;
    if (!tokenId || !expiresAt) {
      response.status(401).json({ error: 'Invalid or expired access token.' });
      return;
    }
    try {
      if (request.path === '/logout') {
        const input = z.object({ refreshToken: z.string().min(40).max(200) }).safeParse(request.body);
        if (!input.success || !repository.logoutSession || !request.authenticatedUser) {
          response.status(400).json({ error: 'Refresh token is required to end the session.' });
          return;
        }
        const revoked = await repository.logoutSession(
          request.authenticatedUser.id,
          tokenId,
          expiresAt,
          hashRefreshToken(input.data.refreshToken),
        );
        if (!revoked) {
          response.status(401).json({ error: 'Session is no longer active.' });
          return;
        }
      } else {
        if (!repository.revokeToken) {
          next(new Error('Token revocation is not configured.'));
          return;
        }
        await repository.revokeToken(tokenId, expiresAt);
      }
      if (request.path === '/web/logout') clearWebSessionCookie(response);
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  };
  router.post('/logout', authenticate, revokeAuthenticatedToken);
  router.post('/web/logout', requireWebProtection, authenticate, revokeAuthenticatedToken);

  return router;
}

export default createAuthRouter();
