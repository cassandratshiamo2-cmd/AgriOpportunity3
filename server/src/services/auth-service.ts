import argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';

import { env } from '../config/env.js';

export type SafeUser = {
  id: string;
  email: string;
  role: 'user' | 'admin';
  createdAt: Date;
};

const tokenSigningKey = new TextEncoder().encode(env.auth.accessTokenSecret);

export async function createAccessToken(
  user: SafeUser,
  ttl = env.auth.accessTokenTtl,
): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setJti(randomUUID())
    .setSubject(user.id)
    .setIssuer(env.auth.accessTokenIssuer)
    .setAudience(env.auth.accessTokenAudience)
    .setIssuedAt()
    .setExpirationTime(ttl)
    .sign(tokenSigningKey);
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argon2.verify(hash, password);
}

export function createRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function getTokenVerificationOptions() {
  return {
    key: tokenSigningKey,
    issuer: env.auth.accessTokenIssuer,
    audience: env.auth.accessTokenAudience,
  };
}
