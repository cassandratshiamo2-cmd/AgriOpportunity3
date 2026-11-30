import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import test from 'node:test';

import {
  assertConfiguredNeonUrlTarget,
  expectedAgriOpportunityNeonTarget,
  NeonIdentityVerificationError,
  selectRequiredNeonMigrationVerificationConfiguration,
} from '../src/services/neon-identity-verification.js';
import {
  assertMigration0010Preflight,
  executeMigration0010,
  Migration0010SafetyError,
  selectOnlyMigration0010Plan,
  type MigrationJournal,
  type Migration0010Preflight,
} from '../src/services/migration-0010-safety.js';

const migrationsFolder = resolve('drizzle-v2');
const journal = JSON.parse(
  readFileSync(resolve(migrationsFolder, 'meta', '_journal.json'), 'utf8'),
) as MigrationJournal;
const migrations = readMigrationFiles({ migrationsFolder });
const plan = selectOnlyMigration0010Plan(
  journal,
  migrations,
);
const expectedProfileColumns = [
  {
    columnName: 'career_goals',
    dataType: 'text',
    udtName: 'text',
    characterMaximumLength: null,
    isNullable: true,
    columnDefault: null,
  },
  {
    columnName: 'deadline_alerts_enabled',
    dataType: 'boolean',
    udtName: 'bool',
    characterMaximumLength: null,
    isNullable: false,
    columnDefault: 'true',
  },
  {
    columnName: 'expected_graduation_year',
    dataType: 'integer',
    udtName: 'int4',
    characterMaximumLength: null,
    isNullable: true,
    columnDefault: null,
  },
  {
    columnName: 'match_notifications_enabled',
    dataType: 'boolean',
    udtName: 'bool',
    characterMaximumLength: null,
    isNullable: false,
    columnDefault: 'true',
  },
  {
    columnName: 'opportunity_categories',
    dataType: 'ARRAY',
    udtName: '_text',
    characterMaximumLength: null,
    isNullable: false,
    columnDefault: "'{}'::text[]",
  },
  {
    columnName: 'preferred_provinces',
    dataType: 'ARRAY',
    udtName: '_text',
    characterMaximumLength: null,
    isNullable: false,
    columnDefault: "'{}'::text[]",
  },
  {
    columnName: 'qualification',
    dataType: 'character varying',
    udtName: 'varchar',
    characterMaximumLength: 200,
    isNullable: true,
    columnDefault: null,
  },
  {
    columnName: 'study_status',
    dataType: 'character varying',
    udtName: 'varchar',
    characterMaximumLength: 100,
    isNullable: true,
    columnDefault: null,
  },
  {
    columnName: 'year_of_study',
    dataType: 'integer',
    udtName: 'int4',
    characterMaximumLength: null,
    isNullable: true,
    columnDefault: null,
  },
];

function validPreflight(): Migration0010Preflight {
  return {
    appliedMigrationTimestamps: [...plan.expectedAppliedTimestamps],
    profileColumns: expectedProfileColumns.map((column) => ({ ...column })),
    notificationDedupeTableExists: false,
  };
}

test('requires MIGRATION_DATABASE_URL without falling back to DATABASE_URL', () => {
  assert.throws(
    () => selectRequiredNeonMigrationVerificationConfiguration({
      DATABASE_URL: 'postgresql://user:password@other-host/neondb',
      NEON_API_KEY: 'test-key',
    }),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'missing_configuration' &&
      error.setting === 'MIGRATION_DATABASE_URL',
  );
});

test('rejects a migration URL for a different Neon target', () => {
  assert.throws(
    () => assertConfiguredNeonUrlTarget(
      'postgresql://user:password@another-endpoint.neon.tech/neondb',
      expectedAgriOpportunityNeonTarget,
    ),
    (error: unknown) =>
      error instanceof NeonIdentityVerificationError &&
      error.category === 'endpoint_mismatch',
  );
});

test('rejects changed migration 0010 SQL or its Drizzle hash', () => {
  const targetIndex = migrations.length - 1;
  const targetMigration = migrations[targetIndex];
  assert.ok(targetMigration);

  const changedSql = [...migrations];
  changedSql[targetIndex] = {
    ...targetMigration,
    sql: [...targetMigration.sql, '-- changed after review'],
  };
  assert.throws(
    () => selectOnlyMigration0010Plan(journal, changedSql),
    (error: unknown) =>
      error instanceof Migration0010SafetyError &&
      error.category === 'migration_hash_mismatch',
  );

  const changedHash = [...migrations];
  changedHash[targetIndex] = {
    ...targetMigration,
    hash: '0'.repeat(64),
  };
  assert.throws(
    () => selectOnlyMigration0010Plan(journal, changedHash),
    (error: unknown) =>
      error instanceof Migration0010SafetyError &&
      error.category === 'migration_hash_mismatch',
  );
});

test('rejects an altered migration timestamp', () => {
  const alteredJournal: MigrationJournal = {
    ...journal,
    entries: journal.entries.map((entry, index) => (
      index === 10 ? { ...entry, when: entry.when + 1 } : { ...entry }
    )),
  };

  assert.throws(
    () => selectOnlyMigration0010Plan(alteredJournal, migrations),
    (error: unknown) =>
      error instanceof Migration0010SafetyError &&
      error.category === 'invalid_migration_journal',
  );
});

test('stops when the migration history is missing an expected entry', () => {
  const preflight = validPreflight();
  preflight.appliedMigrationTimestamps.pop();

  assert.throws(
    () => assertMigration0010Preflight(plan, preflight),
    (error: unknown) =>
      error instanceof Migration0010SafetyError &&
      error.category === 'migration_history_mismatch',
  );
});

test('stops when migration history contains an unknown extra timestamp', () => {
  const preflight = validPreflight();
  preflight.appliedMigrationTimestamps.push('9999999999999');

  assert.throws(
    () => assertMigration0010Preflight(plan, preflight),
    (error: unknown) =>
      error instanceof Migration0010SafetyError &&
      error.category === 'migration_history_mismatch',
  );
});

test('stops when migration 0010 is already recorded', () => {
  const preflight = validPreflight();
  preflight.appliedMigrationTimestamps.push(plan.targetTimestamp);

  assert.throws(
    () => assertMigration0010Preflight(plan, preflight),
    (error: unknown) =>
      error instanceof Migration0010SafetyError &&
      error.category === 'migration_already_applied',
  );
});

test('stops when any migration 0009 profile column definition differs', () => {
  const preflight = validPreflight();
  const qualification = preflight.profileColumns.find(
    (column) => column.columnName === 'qualification',
  );
  assert.ok(qualification);
  qualification.characterMaximumLength = 100;

  assert.throws(
    () => assertMigration0010Preflight(plan, preflight),
    (error: unknown) =>
      error instanceof Migration0010SafetyError &&
      error.category === 'profile_schema_mismatch',
  );
});

test('stops when the notification deduplication table already exists', () => {
  const preflight = validPreflight();
  preflight.notificationDedupeTableExists = true;

  assert.throws(
    () => assertMigration0010Preflight(plan, preflight),
    (error: unknown) =>
      error instanceof Migration0010SafetyError &&
      error.category === 'dedupe_table_exists',
  );
});

test('accepts the exact 0000-0009 preflight and selects only migration 0010', async () => {
  assert.doesNotThrow(() => assertMigration0010Preflight(plan, validPreflight()));
  assert.equal(plan.expectedAppliedTimestamps.length, 10);
  assert.equal(journal.entries.at(-1)?.tag, '0010_early_mother_askani');
  assert.equal(plan.migration.folderMillis, journal.entries.at(-1)?.when);

  const executed: { statement: string; parameters?: (string | number)[] }[] = [];
  await executeMigration0010(async (statement, parameters) => {
    executed.push({ statement, parameters });
  }, plan);

  assert.deepEqual(
    executed.slice(0, -1).map(({ statement }) => statement),
    plan.migration.sql,
  );
  assert.equal(
    executed.at(-1)?.statement,
    'INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ($1, $2)',
  );
  assert.deepEqual(executed.at(-1)?.parameters, [
    plan.migration.hash,
    plan.migration.folderMillis,
  ]);
});
