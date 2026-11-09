import { jwtVerify } from 'jose';
import { eq } from 'drizzle-orm';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import { revokedTokens, users } from '../db/schema/index.js';
import { getTokenVerificationOptions, type SafeUser } from '../services/auth-service.js';
import {
  clearWebSessionCookie,
  isVerifiedWebRequest,
  readWebSessionToken,
} from './web-auth.js';

declare global {
  namespace Express {
    interface Request {
      authenticatedUser?: SafeUser;
      authenticatedTokenId?: string;
      authenticatedTokenExpiresAt?: Date;
    }
  }
}

export type UserLookup = (userId: string) => Promise<SafeUser | undefined>;
export type TokenRevocationCheck = (tokenId: string) => Promise<boolean>;

const uuidSchema = z.string().uuid();

async function findDatabaseUser(userId: string): Promise<SafeUser | undefined> {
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

async function isDatabaseTokenRevoked(tokenId: string): Promise<boolean> {
  const [revoked] = await getDatabase()
    .select({ tokenId: revokedTokens.tokenId })
    .from(revokedTokens)
    .where(eq(revokedTokens.tokenId, tokenId))
    .limit(1);
  return Boolean(revoked);
}

export function createAuthenticate(
  findUserById: UserLookup = findDatabaseUser,
  isTokenRevoked: TokenRevocationCheck = isDatabaseTokenRevoked,
): RequestHandler {
  return async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    const reject = (message: string) => {
      if (browserToken) clearWebSessionCookie(response);
      response.status(401).json({ error: message });
    };
    const authorization = request.get('authorization');
    const match = authorization?.match(/^Bearer\s+(.+)$/i);
    const browserToken = match ? undefined : readWebSessionToken(request);

    if (!match && !browserToken) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (browserToken && !isVerifiedWebRequest(request)) {
      response.status(403).json({ error: 'Request could not be verified.' });
      return;
    }

    const { key, issuer, audience } = getTokenVerificationOptions();
    let payload: Awaited<ReturnType<typeof jwtVerify>>['payload'];

    try {
      ({ payload } = await jwtVerify(match?.[1] ?? browserToken!, key, {
        algorithms: ['HS256'],
        issuer,
        audience,
      }));
    } catch {
      reject('Invalid or expired access token.');
      return;
    }

    if (
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      !payload.jti ||
      !uuidSchema.safeParse(payload.sub).success ||
      !uuidSchema.safeParse(payload.jti).success
    ) {
      reject('Invalid or expired access token.');
      return;
    }

    try {
      if (await isTokenRevoked(payload.jti)) {
        reject('Invalid or expired access token.');
        return;
      }
      const user = await findUserById(payload.sub);

      if (!user) {
        reject('Invalid or expired access token.');
        return;
      }

      request.authenticatedUser = user;
      request.authenticatedTokenId = payload.jti;
      request.authenticatedTokenExpiresAt = new Date(payload.exp * 1000);
      next();
    } catch (error: unknown) {
      next(error);
    }
  };
}

export const authenticate = createAuthenticate();
