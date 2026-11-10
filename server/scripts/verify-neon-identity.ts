import 'dotenv/config';
import { Client } from 'pg';

import {
  assertConfiguredNeonUrlTarget,
  assertNeonEndpointIdentity,
  assertPostgresDatabaseIdentity,
  getSafeVerificationDiagnostic,
  NeonIdentityVerificationError,
  expectedAgriOpportunityNeonTarget,
  selectNeonVerificationConfiguration,
  type NeonEndpointMetadata,
} from '../src/services/neon-identity-verification.js';

const timeoutMilliseconds = 10_000;
let verificationStage = 'configuration';

async function getAuthoritativeEndpointMetadata(
  endpointId: string,
  apiKey: string,
): Promise<NeonEndpointMetadata> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMilliseconds);
  try {
    const response = await fetch(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(expectedAgriOpportunityNeonTarget.projectId)}/endpoints/${encodeURIComponent(endpointId)}`,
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

async function verifyConfiguredConnection(
  label: string,
  connectionUrl: string,
  apiKey: string,
): Promise<void> {
  const endpointId = assertConfiguredNeonUrlTarget(
    connectionUrl,
    expectedAgriOpportunityNeonTarget,
  );
  const endpoint = await getAuthoritativeEndpointMetadata(endpointId, apiKey);
  assertNeonEndpointIdentity(endpoint, endpointId, expectedAgriOpportunityNeonTarget);

  const client = new Client({
    connectionString: connectionUrl,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 5_000,
  });
  try {
    await client.connect();
  } catch {
    throw new NeonIdentityVerificationError('connection_failure');
  }

  let failure: unknown;
  let hasFailure = false;
  try {
    await client.query('BEGIN READ ONLY');
    const result = await client.query<{
      database: string;
      schema: string | null;
    }>('SELECT current_database() AS database, current_schema() AS schema');
    const identity = result.rows[0];
    if (!identity) {
      throw new NeonIdentityVerificationError('database_check_failure');
    }
    assertPostgresDatabaseIdentity(identity, expectedAgriOpportunityNeonTarget);
  } catch (error) {
    failure = error instanceof NeonIdentityVerificationError
      ? error
      : new NeonIdentityVerificationError('database_check_failure');
    hasFailure = true;
  }
  try {
    await client.query('ROLLBACK');
  } catch {
    if (!hasFailure) {
      failure = new NeonIdentityVerificationError('database_check_failure');
      hasFailure = true;
    }
  }
  try {
    await client.end();
  } catch {
    if (!hasFailure) {
      failure = new NeonIdentityVerificationError('database_check_failure');
      hasFailure = true;
    }
  }
  if (hasFailure) {
    throw failure;
  }
  console.info(`${label}: Neon project, branch, endpoint, and database identity verified.`);
}

async function main(): Promise<void> {
  const configuration = selectNeonVerificationConfiguration(process.env);

  verificationStage = 'runtime database target';
  await verifyConfiguredConnection(
    'DATABASE_URL',
    configuration.runtimeUrl,
    configuration.apiKey,
  );
  if (configuration.migrationUrl !== configuration.runtimeUrl) {
    verificationStage = 'migration database target';
    await verifyConfiguredConnection(
      'MIGRATION_DATABASE_URL',
      configuration.migrationUrl,
      configuration.apiKey,
    );
  } else if (configuration.migrationUsesRuntimeFallback) {
    console.info('MIGRATION_DATABASE_URL is unset; Drizzle migration URL falls back to DATABASE_URL.');
  } else {
    console.info('Both connection settings select the same configured URL.');
  }
}

main().catch((error: unknown) => {
  const diagnostic = getSafeVerificationDiagnostic(error);
  const missingSetting = diagnostic.setting ? `; missing setting ${diagnostic.setting}` : '';
  console.error(
    `Neon identity verification failed during ${verificationStage} [${diagnostic.category}${missingSetting}]: ${diagnostic.message} No migration or database writes were performed.`,
  );
  process.exitCode = 1;
});
