import 'dotenv/config';
import { Client } from 'pg';

import {
  assertPostgresDatabaseIdentity,
  getSafeVerificationDiagnostic,
  NeonIdentityVerificationError,
  expectedAgriOpportunityNeonTarget,
  selectNeonVerificationConfiguration,
  verifyConfiguredNeonEndpoint,
} from '../src/services/neon-identity-verification.js';

let verificationStage = 'configuration';

async function verifyConfiguredConnection(
  label: string,
  connectionUrl: string,
  apiKey: string,
): Promise<void> {
  await verifyConfiguredNeonEndpoint(
    connectionUrl,
    apiKey,
    expectedAgriOpportunityNeonTarget,
  );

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
      projectId: string | null;
      branchId: string | null;
    }>(
      `SELECT current_database() AS database,
              current_schema() AS schema,
              current_setting('neon.project_id', true) AS "projectId",
              current_setting('neon.branch_id', true) AS "branchId"`,
    );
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
