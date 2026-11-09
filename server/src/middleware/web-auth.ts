import type { Request, RequestHandler } from 'express';

import { env } from '../config/env.js';

export const WEB_SESSION_COOKIE = env.web.secureCookies
  ? '__Secure-agriopportunity_session'
  : 'agriopportunity_session_dev';
const CSRF_HEADER = 'x-agri-csrf';
const CSRF_HEADER_VALUE = '1';

function requestOrigin(request: Request): string | undefined {
  const origin = request.get('origin');
  if (origin) return origin;

  const referer = request.get('referer');
  if (!referer) return undefined;

  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
}

export function requireWebRequestProtection(): RequestHandler {
  return (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    if (!env.web.enabled || env.web.origins.length === 0) {
      response.status(503).json({ error: 'Secure web authentication is not configured.' });
      return;
    }

    if (!isVerifiedWebRequest(request)) {
      response.status(403).json({ error: 'Request could not be verified.' });
      return;
    }

    next();
  };
}

export function isVerifiedWebRequest(request: Request): boolean {
  return env.web.enabled &&
    env.web.origins.includes(requestOrigin(request) ?? '') &&
    request.get(CSRF_HEADER) === CSRF_HEADER_VALUE;
}

export function readWebSessionToken(request: Request): string | undefined {
  const cookieHeader = request.get('cookie');
  if (!cookieHeader) return undefined;

  const cookiePrefix = `${WEB_SESSION_COOKIE}=`;
  const cookie = cookieHeader
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(cookiePrefix));

  if (!cookie) return undefined;

  const value = cookie.slice(cookiePrefix.length);
  try {
    return decodeURIComponent(value) || undefined;
  } catch {
    return undefined;
  }
}

function cookieAttributes(): string {
  const sameSite =
    env.web.cookieSameSite[0].toUpperCase() +
    env.web.cookieSameSite.slice(1);
  const secure = env.web.secureCookies ? '; Secure' : '';
  return `Path=/api; HttpOnly${secure}; SameSite=${sameSite}`;
}

export function setWebSessionCookie(
  response: import('express').Response,
  token: string,
  rememberMe: boolean,
): void {
  const persistence = rememberMe
    ? `; Max-Age=${durationSeconds(env.web.rememberMeTtl)}`
    : '';
  response.append(
    'Set-Cookie',
    `${WEB_SESSION_COOKIE}=${encodeURIComponent(token)}; ${cookieAttributes()}${persistence}`,
  );
}

export function clearWebSessionCookie(
  response: import('express').Response,
): void {
  response.append(
    'Set-Cookie',
    `${WEB_SESSION_COOKIE}=; ${cookieAttributes()}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
  );
}

export function getWebSessionTtl(rememberMe: boolean): string {
  return rememberMe ? env.web.rememberMeTtl : env.web.sessionTtl;
}

function durationSeconds(duration: string): number {
  const match = /^([1-9]\d*)(s|m|h|d)$/.exec(duration);
  if (!match) {
    throw new Error('Invalid configured web session duration.');
  }

  const amount = Number(match[1]);
  const secondsPerUnit = { s: 1, m: 60, h: 3600, d: 86400 } as const;
  const seconds =
    amount * secondsPerUnit[match[2] as keyof typeof secondsPerUnit];
  if (!Number.isSafeInteger(seconds) || seconds > 400 * 86400) {
    throw new Error('Configured web session duration is too long.');
  }
  return seconds;
}
