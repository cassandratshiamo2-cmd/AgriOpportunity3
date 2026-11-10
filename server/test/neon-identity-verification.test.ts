import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertConfiguredNeonUrlTarget,
  getSafeVerificationDiagnostic,
  assertNeonEndpointIdentity,
  assertPostgresDatabaseIdentity,
  expectedAgriOpportunityNeonTarget,
  NeonIdentityVerificationError,
  selectNeonConnectionUrls,
  selectNeonVerificationConfiguration,
} from '../src/services/neon-identity-verification.js';

const endpointId = 'ep-long-glitter-be1nakty';
const validUrl =
  'postgresql://db-user:secret@ep-long-glitter-be1nakty.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require';

test('selects DATABASE_URL for runtime and falls back when migration URL is absent', () => {
  const selected = selectNeonConnectionUrls({ DATABASE_URL: validUrl });
  assert.equal(selected.runtimeUrl, validUrl);
  assert.equal(selected.migrationUrl, validUrl);
  assert.equal(selected.migrationUsesRuntimeFallback, true);
});

test('selects MIGRATION_DATABASE_URL separately when configured', () => {
  const migrationUrl = validUrl.replace('db-user:secret', 'migration-user:other-secret');
  const selected = selectNeonConnectionUrls({
    DATABASE_URL: validUrl,
    MIGRATION_DATABASE_URL: migrationUrl,
  });
  assert.equal(selected.runtimeUrl, validUrl);
  assert.equal(selected.migrationUrl, migrationUrl);
  assert.equal(selected.migrationUsesRuntimeFallback, false);
});

test('requires a Neon API key for endpoint verification', () => {
  assert.throws(
    () => selectNeonVerificationConfiguration({
      DATABASE_URL: validUrl,
      MIGRATION_DATABASE_URL: validUrl,
    }),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'missing_configuration' &&
      error.setting === 'NEON_API_KEY',
  );
});

test('selects required verification configuration without changing connection URL selection', () => {
  const selected = selectNeonVerificationConfiguration({
    DATABASE_URL: validUrl,
    NEON_API_KEY: 'test-only-api-key',
  });
  assert.equal(selected.runtimeUrl, validUrl);
  assert.equal(selected.migrationUrl, validUrl);
  assert.equal(selected.migrationUsesRuntimeFallback, true);
  assert.equal(selected.apiKey, 'test-only-api-key');
});

test('rejects a missing runtime database URL without printing values', () => {
  assert.throws(
    () => selectNeonConnectionUrls({}),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'missing_configuration' &&
      error.setting === 'DATABASE_URL',
  );
});

test('rejects the wrong configured database before connecting', () => {
  assert.throws(
    () => assertConfiguredNeonUrlTarget(
      validUrl.replace('/neondb?', '/otherdb?'),
      expectedAgriOpportunityNeonTarget,
    ),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'database_mismatch',
  );
  assert.throws(
    () => assertPostgresDatabaseIdentity(
      { database: 'otherdb', schema: 'public' },
      expectedAgriOpportunityNeonTarget,
    ),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'database_mismatch',
  );
});

test('rejects Neon API metadata for a wrong project', () => {
  assert.throws(
    () => assertNeonEndpointIdentity({
      id: endpointId,
      project_id: 'another-project',
      branch_id: expectedAgriOpportunityNeonTarget.branchId,
    }, endpointId, expectedAgriOpportunityNeonTarget),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'project_mismatch',
  );
});

test('rejects Neon API metadata for a wrong branch', () => {
  assert.throws(
    () => assertNeonEndpointIdentity({
      id: endpointId,
      project_id: expectedAgriOpportunityNeonTarget.projectId,
      branch_id: 'another-branch',
    }, endpointId, expectedAgriOpportunityNeonTarget),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'branch_mismatch',
  );
});

test('rejects Neon API metadata for an unexpected endpoint', () => {
  assert.throws(
    () => assertNeonEndpointIdentity({
      id: 'another-endpoint',
      project_id: expectedAgriOpportunityNeonTarget.projectId,
      branch_id: expectedAgriOpportunityNeonTarget.branchId,
    }, endpointId, expectedAgriOpportunityNeonTarget),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'endpoint_mismatch',
  );
});

test('rejects a configured URL that targets another endpoint host', () => {
  assert.throws(
    () => assertConfiguredNeonUrlTarget(
      validUrl.replace(expectedAgriOpportunityNeonTarget.endpointHost, 'other.neon.tech'),
      expectedAgriOpportunityNeonTarget,
    ),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'endpoint_mismatch',
  );
});

test('accepts direct and pooled URLs for the confirmed endpoint', () => {
  const pooledUrl = validUrl.replace(
    expectedAgriOpportunityNeonTarget.endpointHost,
    expectedAgriOpportunityNeonTarget.endpointHost.replace(
      `${endpointId}.`,
      `${endpointId}-pooler.`,
    ),
  );

  assert.equal(
    assertConfiguredNeonUrlTarget(validUrl, expectedAgriOpportunityNeonTarget),
    endpointId,
  );
  assert.equal(
    assertConfiguredNeonUrlTarget(pooledUrl, expectedAgriOpportunityNeonTarget),
    endpointId,
  );
});

test('rejects a pooled URL for a different endpoint identifier', () => {
  const pooledUrl = validUrl.replace(
    expectedAgriOpportunityNeonTarget.endpointHost,
    expectedAgriOpportunityNeonTarget.endpointHost.replace(
      `${endpointId}.`,
      'ep-another-endpoint-pooler.',
    ),
  );

  assert.throws(
    () => assertConfiguredNeonUrlTarget(
      pooledUrl,
      expectedAgriOpportunityNeonTarget,
    ),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'endpoint_mismatch',
  );
});

test('rejects pooled URLs in an unexpected Neon region', () => {
  const pooledUrl = validUrl.replace(
    expectedAgriOpportunityNeonTarget.endpointHost,
    expectedAgriOpportunityNeonTarget.endpointHost
      .replace(`${endpointId}.`, `${endpointId}-pooler.`)
      .replace('c-9.us-east-2', 'c-9.eu-west-1'),
  );

  assert.throws(
    () => assertConfiguredNeonUrlTarget(
      pooledUrl,
      expectedAgriOpportunityNeonTarget,
    ),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'endpoint_mismatch',
  );
});

test('rejects malformed Neon endpoint hostnames', () => {
  for (const hostname of [
    `${endpointId}-pooler.c-9.us-east-2.neon.tech`,
    `${endpointId}--pooler.c-9.us-east-2.aws.neon.tech`,
    `${endpointId}-pooler.pooler.c-9.us-east-2.aws.neon.tech`,
  ]) {
    const url = validUrl.replace(
      expectedAgriOpportunityNeonTarget.endpointHost,
      hostname,
    );
    assert.throws(
      () => assertConfiguredNeonUrlTarget(
        url,
        expectedAgriOpportunityNeonTarget,
      ),
      (error: unknown) =>
        error instanceof NeonIdentityVerificationError &&
        error.category === 'endpoint_mismatch',
    );
  }
});

test('rejects pooled URLs with an incorrect database name', () => {
  const pooledUrl = validUrl
    .replace(
      expectedAgriOpportunityNeonTarget.endpointHost,
      expectedAgriOpportunityNeonTarget.endpointHost.replace(
        `${endpointId}.`,
        `${endpointId}-pooler.`,
      ),
    )
    .replace('/neondb?', '/otherdb?');

  assert.throws(
    () => assertConfiguredNeonUrlTarget(
      pooledUrl,
      expectedAgriOpportunityNeonTarget,
    ),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'database_mismatch',
  );
});

test('requires PostgreSQL to report the public schema', () => {
  assert.throws(
    () => assertPostgresDatabaseIdentity(
      { database: 'neondb', schema: 'private' },
      expectedAgriOpportunityNeonTarget,
    ),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'database_mismatch',
  );
});

test('safe diagnostics categorize connection failures without exposing underlying errors', () => {
  const secret = 'postgres://private-user:private-password@private-host/neondb';
  const diagnostic = getSafeVerificationDiagnostic(
    Object.assign(new NeonIdentityVerificationError('connection_failure'), {
      cause: new Error(secret),
    }),
  );

  assert.equal(diagnostic.category, 'connection_failure');
  assert.match(diagnostic.message, /PostgreSQL connection failed/);
  assert.equal(JSON.stringify(diagnostic).includes(secret), false);
  assert.equal(JSON.stringify(diagnostic).includes('private-password'), false);
});

test('safe diagnostics classify unexpected failures without printing error details', () => {
  const diagnostic = getSafeVerificationDiagnostic(
    new Error('server response included sensitive connection information'),
  );

  assert.equal(diagnostic.category, 'unexpected_failure');
  assert.equal(diagnostic.message, 'Identity verification failed unexpectedly.');
  assert.equal(JSON.stringify(diagnostic).includes('sensitive'), false);
});
