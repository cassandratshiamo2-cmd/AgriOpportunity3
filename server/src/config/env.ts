import 'dotenv/config';
import { isAbsolute } from 'node:path';
import { z } from 'zod';

function readPort(value: string | undefined): number {
  if (!value) return 3000;

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  return port;
}

function readOptionalPort(value: string | undefined): number | undefined {
  if (!value?.trim()) return undefined;
  return readPort(value);
}

function readOptionalAbsolutePath(value: string | undefined, variableName: string): string | undefined {
  const filePath = value?.trim();
  if (!filePath) return undefined;
  if (!isAbsolute(filePath)) {
    throw new Error(`${variableName} must be an absolute path.`);
  }
  return filePath;
}

function readDiscoveryIntervalHours(value: string | undefined): number {
  if (!value?.trim()) return 12;
  const intervalHours = Number(value);
  if (!Number.isInteger(intervalHours) || intervalHours < 1 || intervalHours > 168) {
    throw new Error('OPPORTUNITY_DISCOVERY_INTERVAL_HOURS must be an integer from 1 to 168.');
  }
  return intervalHours;
}

export function readAutomaticOpportunityPublishing(value: string | undefined): boolean {
  if (value === undefined || value.trim() === '') return false;
  if (value === 'false') return false;
  throw new Error(
    'AUTOMATIC_OPPORTUNITY_PUBLISHING cannot be enabled; discovered opportunities require administrator approval.',
  );
}

export function readPublicAdminRegistration(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || normalized === 'false') return false;
  if (normalized === 'true') return true;
  throw new Error('ALLOW_PUBLIC_ADMIN_REGISTRATION must be true or false.');
}

const opportunityDiscoveryIntervalHours = readDiscoveryIntervalHours(
  process.env.OPPORTUNITY_DISCOVERY_INTERVAL_HOURS,
);
const automaticOpportunityPublishingEnabled = readAutomaticOpportunityPublishing(
  process.env.AUTOMATIC_OPPORTUNITY_PUBLISHING,
);
const publicAdminRegistrationEnabled = readPublicAdminRegistration(
  process.env.ALLOW_PUBLIC_ADMIN_REGISTRATION,
);
const opportunityDiscoveryConfigPath = readOptionalAbsolutePath(
  process.env.OPPORTUNITY_DISCOVERY_CONFIG_PATH,
  'OPPORTUNITY_DISCOVERY_CONFIG_PATH',
);

const authEnvironmentSchema = z.object({
  ACCESS_TOKEN_SECRET: z
    .string()
    .refine((secret) => new TextEncoder().encode(secret).byteLength >= 32),
  ACCESS_TOKEN_ISSUER: z.string().url(),
  ACCESS_TOKEN_AUDIENCE: z.string().min(1),
  ACCESS_TOKEN_TTL: z.string().regex(/^[1-9]\d*(s|m|h|d)$/),
});

const webSameSiteSchema = z.enum(['strict', 'lax', 'none']);
const durationMultipliers = { s: 1, m: 60, h: 3600, d: 86400 } as const;
const webSessionTtlSchema = z
  .string()
  .regex(/^[1-9]\d*(s|m|h|d)$/)
  .refine((duration) => {
    const match = /^([1-9]\d*)(s|m|h|d)$/.exec(duration);
    if (!match) return false;
    const seconds =
      Number(match[1]) *
      durationMultipliers[match[2] as keyof typeof durationMultipliers];
    return Number.isSafeInteger(seconds) && seconds <= 400 * 86400;
  });

const authEnvironmentResult = authEnvironmentSchema.safeParse(process.env);

if (!authEnvironmentResult.success) {
  const missingOrInvalid = [
    ...new Set(
      authEnvironmentResult.error.issues
        .map((issue) => issue.path[0])
        .filter((name): name is string => typeof name === 'string'),
    ),
  ];
  throw new Error(
    `Invalid authentication environment configuration: ${missingOrInvalid.join(', ')}.`,
  );
}

function readWebOrigin(
  value: string | undefined,
  variableName = 'WEB_ORIGIN',
): string | undefined {
  const origin = value?.trim();
  if (!origin) return undefined;

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new Error(`${variableName} must contain HTTPS origins without paths.`);
  }

  const isLoopbackHttp =
    process.env.NODE_ENV !== 'production' &&
    parsedOrigin.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(parsedOrigin.hostname);
  if (
    (parsedOrigin.protocol !== 'https:' && !isLoopbackHttp) ||
    parsedOrigin.origin !== origin ||
    parsedOrigin.username ||
    parsedOrigin.password
  ) {
    throw new Error(`${variableName} must contain HTTPS origins without paths.`);
  }

  return origin;
}

const webOrigin = readWebOrigin(process.env.WEB_ORIGIN);
const webAdditionalOrigins = (process.env.WEB_ADDITIONAL_ORIGINS ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
  .map((origin) => readWebOrigin(origin, 'WEB_ADDITIONAL_ORIGINS')!);
if (webAdditionalOrigins.length > 0 && !webOrigin) {
  throw new Error('WEB_ADDITIONAL_ORIGINS requires WEB_ORIGIN.');
}

const webOrigins = [...new Set(
  [webOrigin, ...webAdditionalOrigins].filter(
    (origin): origin is string => Boolean(origin),
  ),
)];
const webHttpsPort = readOptionalPort(process.env.WEB_HTTPS_PORT);
const webHttpsCertificateFile = process.env.WEB_HTTPS_CERT_FILE?.trim();
const webHttpsKeyFile = process.env.WEB_HTTPS_KEY_FILE?.trim();
const hasWebHttpsConfiguration = Boolean(
  webHttpsPort || webHttpsCertificateFile || webHttpsKeyFile,
);
const webSameSiteResult = webSameSiteSchema.safeParse(
  process.env.WEB_COOKIE_SAME_SITE,
);
const webSessionTtlResult = webSessionTtlSchema.safeParse(
  process.env.WEB_SESSION_TTL ?? '12h',
);
const webRememberMeTtlResult = webSessionTtlSchema.safeParse(
  process.env.WEB_REMEMBER_ME_TTL ?? '7d',
);

if (webOrigin && !webSameSiteResult.success) {
  throw new Error(
    'WEB_COOKIE_SAME_SITE must be strict, lax, or none when WEB_ORIGIN is configured.',
  );
}

if (!webOrigin && process.env.WEB_COOKIE_SAME_SITE?.trim()) {
  throw new Error('WEB_COOKIE_SAME_SITE requires WEB_ORIGIN.');
}

let localHttps:
  | { port: number; certificateFile: string; keyFile: string }
  | undefined;
if (hasWebHttpsConfiguration) {
  if (
    !webHttpsPort ||
    !webHttpsCertificateFile ||
    !webHttpsKeyFile ||
    !webOrigin
  ) {
    throw new Error(
      'WEB_HTTPS_PORT, WEB_HTTPS_CERT_FILE, WEB_HTTPS_KEY_FILE, and WEB_ORIGIN are required together for the local HTTPS listener.',
    );
  }
  localHttps = {
    port: webHttpsPort,
    certificateFile: webHttpsCertificateFile,
    keyFile: webHttpsKeyFile,
  };
}

if (
  webHttpsPort !== undefined &&
  webHttpsPort === readPort(process.env.PORT)
) {
  throw new Error('WEB_HTTPS_PORT must differ from the HTTP PORT.');
}

if (
  (webHttpsCertificateFile && !isAbsolute(webHttpsCertificateFile)) ||
  (webHttpsKeyFile && !isAbsolute(webHttpsKeyFile))
) {
  throw new Error('Web HTTPS certificate and key file paths must be absolute.');
}

if (!webSessionTtlResult.success || !webRememberMeTtlResult.success) {
  throw new Error('WEB_SESSION_TTL and WEB_REMEMBER_ME_TTL must be valid durations.');
}

export const env = {
  port: readPort(process.env.PORT),
  opportunityDiscoveryIntervalMs: opportunityDiscoveryIntervalHours * 60 * 60 * 1_000,
  opportunityDiscoveryConfigPath,
  automaticOpportunityPublishingEnabled,
  publicAdminRegistrationEnabled,
  auth: {
    accessTokenSecret: authEnvironmentResult.data.ACCESS_TOKEN_SECRET,
    accessTokenIssuer: authEnvironmentResult.data.ACCESS_TOKEN_ISSUER,
    accessTokenAudience: authEnvironmentResult.data.ACCESS_TOKEN_AUDIENCE,
    accessTokenTtl: authEnvironmentResult.data.ACCESS_TOKEN_TTL,
  },
  web: {
    enabled: webOrigins.length > 0,
    origin: webOrigin,
    origins: webOrigins,
    secureCookies: webOrigins.every((origin) => new URL(origin).protocol === 'https:'),
    cookieSameSite:
      webOrigin && webSameSiteResult.success ? webSameSiteResult.data : 'lax',
    sessionTtl: webSessionTtlResult.data,
    rememberMeTtl: webRememberMeTtlResult.data,
    localHttps,
  },
};

export function requireDatabaseUrl(): string {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required for database access.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.');
  }

  if (parsedUrl.protocol !== 'postgres:' && parsedUrl.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must use the postgres or postgresql protocol.');
  }

  return databaseUrl;
}
