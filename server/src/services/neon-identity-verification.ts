export type NeonIdentityTarget = {
  projectId: string;
  branchId: string;
  database: string;
  endpointHost: string;
};

export type NeonConnectionSelection = {
  runtimeUrl: string;
  migrationUrl: string;
  migrationUsesRuntimeFallback: boolean;
};

export type NeonVerificationConfiguration = NeonConnectionSelection & {
  apiKey: string;
};

export type NeonMigrationVerificationConfiguration = {
  migrationUrl: string;
  apiKey: string;
};

export type NeonEndpointMetadata = {
  id: string;
  project_id: string;
  branch_id: string;
};

export type PostgresDatabaseMetadata = {
  database: string;
  schema: string | null;
  projectId: string | null;
  branchId: string | null;
};

export type NeonIdentityFailureCategory =
  | 'missing_configuration'
  | 'invalid_configuration'
  | 'endpoint_mismatch'
  | 'project_mismatch'
  | 'branch_mismatch'
  | 'database_mismatch'
  | 'neon_api_failure'
  | 'neon_api_rejected'
  | 'neon_api_response_invalid'
  | 'connection_failure'
  | 'database_check_failure'
  | 'unexpected_failure';

export type SafeVerificationDiagnostic = {
  category: NeonIdentityFailureCategory;
  message: string;
  setting?: 'DATABASE_URL' | 'MIGRATION_DATABASE_URL' | 'NEON_API_KEY';
};

const safeFailureMessages: Record<NeonIdentityFailureCategory, string> = {
  missing_configuration: 'A required identity-verification setting is missing or empty.',
  invalid_configuration: 'A configured database target is invalid or does not match the expected endpoint or database.',
  endpoint_mismatch: 'The configured endpoint does not match the verified target.',
  project_mismatch: 'The Neon endpoint belongs to a different project than expected.',
  branch_mismatch: 'The Neon endpoint belongs to a different branch than expected.',
  database_mismatch: 'The connected PostgreSQL database or schema does not match the expected target.',
  neon_api_failure: 'The Neon identity API request failed; check network access and API-key permissions.',
  neon_api_rejected: 'The Neon identity API rejected the endpoint lookup; check API-key permissions and endpoint availability.',
  neon_api_response_invalid: 'The Neon identity API returned an invalid or incomplete endpoint response.',
  connection_failure: 'PostgreSQL connection failed; check network access and database availability.',
  database_check_failure: 'The read-only PostgreSQL identity check failed.',
  unexpected_failure: 'Identity verification failed unexpectedly.',
};

export class NeonIdentityVerificationError extends Error {
  constructor(
    readonly category: NeonIdentityFailureCategory,
    readonly setting?: SafeVerificationDiagnostic['setting'],
  ) {
    super(safeFailureMessages[category]);
    this.name = 'NeonIdentityVerificationError';
  }
}

export function getSafeVerificationDiagnostic(error: unknown): SafeVerificationDiagnostic {
  if (error instanceof NeonIdentityVerificationError) {
    return {
      category: error.category,
      message: safeFailureMessages[error.category],
      ...(error.setting ? { setting: error.setting } : {}),
    };
  }
  return {
    category: 'unexpected_failure',
    message: safeFailureMessages.unexpected_failure,
  };
}

export const expectedAgriOpportunityNeonTarget: NeonIdentityTarget = {
  projectId: 'lingering-pine-35092281',
  branchId: 'br-withered-mountain-bepj6p0y',
  database: 'neondb',
  endpointHost: 'ep-long-glitter-be1nakty.c-9.us-east-2.aws.neon.tech',
};

export function selectNeonConnectionUrls(
  environment: Record<string, string | undefined>,
): NeonConnectionSelection {
  const runtimeUrl = environment.DATABASE_URL?.trim();
  if (!runtimeUrl) {
    throw new NeonIdentityVerificationError('missing_configuration', 'DATABASE_URL');
  }
  const migrationSetting = environment.MIGRATION_DATABASE_URL;
  const migrationUsesRuntimeFallback = migrationSetting === undefined;
  const migrationUrl = migrationUsesRuntimeFallback
    ? runtimeUrl
    : migrationSetting.trim();
  if (!migrationUrl) {
    throw new NeonIdentityVerificationError('missing_configuration', 'MIGRATION_DATABASE_URL');
  }

  return {
    runtimeUrl,
    migrationUrl,
    migrationUsesRuntimeFallback,
  };
}

export function selectNeonVerificationConfiguration(
  environment: Record<string, string | undefined>,
): NeonVerificationConfiguration {
  const connections = selectNeonConnectionUrls(environment);
  const apiKey = environment.NEON_API_KEY?.trim();
  if (!apiKey) {
    throw new NeonIdentityVerificationError('missing_configuration', 'NEON_API_KEY');
  }
  return { ...connections, apiKey };
}

export function selectRequiredNeonMigrationVerificationConfiguration(
  environment: Record<string, string | undefined>,
): NeonMigrationVerificationConfiguration {
  const migrationUrl = environment.MIGRATION_DATABASE_URL?.trim();
  if (!migrationUrl) {
    throw new NeonIdentityVerificationError('missing_configuration', 'MIGRATION_DATABASE_URL');
  }
  const apiKey = environment.NEON_API_KEY?.trim();
  if (!apiKey) {
    throw new NeonIdentityVerificationError('missing_configuration', 'NEON_API_KEY');
  }
  return { migrationUrl, apiKey };
}

export function assertConfiguredNeonUrlTarget(
  connectionUrl: string,
  target: NeonIdentityTarget,
): string {
  let parsed: URL;
  try {
    parsed = new URL(connectionUrl);
  } catch {
    throw new NeonIdentityVerificationError('invalid_configuration');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new NeonIdentityVerificationError('invalid_configuration');
  }
  const expectedHost = target.endpointHost.toLowerCase();
  const [expectedEndpointId, ...expectedHostSuffix] = expectedHost.split('.');
  const expectedSuffix = expectedHostSuffix.join('.');
  const configuredHost = parsed.hostname.toLowerCase();
  const isExpectedDirectEndpoint = configuredHost === expectedHost;
  const isExpectedPooledEndpoint =
    configuredHost === `${expectedEndpointId}-pooler.${expectedSuffix}`;
  if (!isExpectedDirectEndpoint && !isExpectedPooledEndpoint) {
    throw new NeonIdentityVerificationError('endpoint_mismatch');
  }
  let database: string;
  try {
    database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  } catch {
    throw new NeonIdentityVerificationError('invalid_configuration');
  }
  if (database !== target.database) {
    throw new NeonIdentityVerificationError('database_mismatch');
  }
  return expectedEndpointId!;
}

export function assertNeonEndpointIdentity(
  metadata: NeonEndpointMetadata,
  endpointId: string,
  target: NeonIdentityTarget,
): void {
  if (metadata.id !== endpointId) {
    throw new NeonIdentityVerificationError('endpoint_mismatch');
  }
  if (metadata.project_id !== target.projectId) {
    throw new NeonIdentityVerificationError('project_mismatch');
  }
  if (metadata.branch_id !== target.branchId) {
    throw new NeonIdentityVerificationError('branch_mismatch');
  }
}

export function assertPostgresDatabaseIdentity(
  metadata: PostgresDatabaseMetadata,
  target: NeonIdentityTarget,
): void {
  if (metadata.database !== target.database || metadata.schema !== 'public') {
    throw new NeonIdentityVerificationError('database_mismatch');
  }
  if (metadata.projectId !== target.projectId) {
    throw new NeonIdentityVerificationError('project_mismatch');
  }
  if (metadata.branchId !== target.branchId) {
    throw new NeonIdentityVerificationError('branch_mismatch');
  }
}

const neonApiTimeoutMilliseconds = 10_000;

export async function getAuthoritativeEndpointMetadata(
  endpointId: string,
  apiKey: string,
  projectId: string = expectedAgriOpportunityNeonTarget.projectId,
  fetcher: typeof fetch = fetch,
): Promise<NeonEndpointMetadata> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), neonApiTimeoutMilliseconds);
  try {
    const response = await fetcher(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}`,
      {
        headers: { authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      throw new NeonIdentityVerificationError('neon_api_rejected');
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new NeonIdentityVerificationError('neon_api_response_invalid');
    }
    const result = (
      typeof payload === 'object' &&
      payload !== null &&
      'endpoint' in payload
    )
      ? payload.endpoint
      : payload;
    if (
      typeof result !== 'object' ||
      result === null ||
      !('id' in result) ||
      !('project_id' in result) ||
      !('branch_id' in result) ||
      typeof result.id !== 'string' ||
      typeof result.project_id !== 'string' ||
      typeof result.branch_id !== 'string'
    ) {
      throw new NeonIdentityVerificationError('neon_api_response_invalid');
    }
    return {
      id: result.id,
      project_id: result.project_id,
      branch_id: result.branch_id,
    };
  } catch (error) {
    if (error instanceof NeonIdentityVerificationError) throw error;
    throw new NeonIdentityVerificationError('neon_api_failure');
  } finally {
    clearTimeout(timeout);
  }
}

export async function verifyConfiguredNeonEndpoint(
  connectionUrl: string,
  apiKey: string,
  target: NeonIdentityTarget = expectedAgriOpportunityNeonTarget,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const endpointId = assertConfiguredNeonUrlTarget(connectionUrl, target);
  const endpoint = await getAuthoritativeEndpointMetadata(
    endpointId,
    apiKey,
    target.projectId,
    fetcher,
  );
  assertNeonEndpointIdentity(endpoint, endpointId, target);
}
