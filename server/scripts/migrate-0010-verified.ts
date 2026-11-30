import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { Client } from 'pg';

import {
  assertPostgresDatabaseIdentity,
  expectedAgriOpportunityNeonTarget,
  getSafeVerificationDiagnostic,
  NeonIdentityVerificationError,
  selectRequiredNeonMigrationVerificationConfiguration,
  verifyConfiguredNeonEndpoint,
} from '../src/services/neon-identity-verification.js';
import {
  assertMigration0010Preflight,
  executeMigration0010,
  getSafeMigration0010Diagnostic,
  Migration0010SafetyError,
  selectOnlyMigration0010Plan,
  type MigrationJournal,
  type ProfileColumnDefinition,
} from '../src/services/migration-0010-safety.js';

type ProfileColumnRow = {
  column_name: string;
  data_type: string;
  udt_name: string;
  character_maximum_length: number | string | null;
  is_nullable: 'YES' | 'NO';
  column_default: string | null;
};

async function main(): Promise<void> {
  const configuration = selectRequiredNeonMigrationVerificationConfiguration(process.env);
  const migrationsFolder = resolve('drizzle-v2');
  const journal = JSON.parse(
    readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8'),
  ) as MigrationJournal;
  const plan = selectOnlyMigration0010Plan(
    journal,
    readMigrationFiles({ migrationsFolder }),
  );

  await verifyConfiguredNeonEndpoint(
    configuration.migrationUrl,
    configuration.apiKey,
    expectedAgriOpportunityNeonTarget,
  );

  const client = new Client({
    connectionString: configuration.migrationUrl,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 5_000,
  });
  try {
    await client.connect();
  } catch {
    throw new NeonIdentityVerificationError('connection_failure');
  }

  let transactionOpen = false;
  let migrationStarted = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    transactionOpen = true;

    const identityResult = await client.query<{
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
    const identity = identityResult.rows[0];
    if (!identity) {
      throw new NeonIdentityVerificationError('database_check_failure');
    }
    assertPostgresDatabaseIdentity(identity, expectedAgriOpportunityNeonTarget);

    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(
      'LOCK TABLE "drizzle"."__drizzle_migrations" IN EXCLUSIVE MODE',
    );
    const historyResult = await client.query<{ created_at: string }>(
      'SELECT created_at::text AS created_at FROM "drizzle"."__drizzle_migrations" ORDER BY created_at ASC, id ASC',
    );
    const profileResult = await client.query<ProfileColumnRow>(
      `SELECT column_name, data_type, udt_name, character_maximum_length, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'profiles'
         AND column_name = ANY($1::text[])
       ORDER BY column_name`,
      [[
        'career_goals',
        'deadline_alerts_enabled',
        'expected_graduation_year',
        'match_notifications_enabled',
        'opportunity_categories',
        'preferred_provinces',
        'qualification',
        'study_status',
        'year_of_study',
      ]],
    );
    const dedupeTableResult = await client.query<{ exists: boolean }>(
      "SELECT to_regclass('public.notification_dedupe_keys') IS NOT NULL AS exists",
    );
    const dedupeTableExists = dedupeTableResult.rows[0]?.exists;
    if (typeof dedupeTableExists !== 'boolean') {
      throw new Migration0010SafetyError('database_preflight_failed');
    }

    const profileColumns: ProfileColumnDefinition[] = profileResult.rows.map((row) => {
      if (row.is_nullable !== 'YES' && row.is_nullable !== 'NO') {
        throw new Migration0010SafetyError('profile_schema_mismatch');
      }
      return {
        columnName: row.column_name,
        dataType: row.data_type,
        udtName: row.udt_name,
        characterMaximumLength: row.character_maximum_length === null
          ? null
          : Number(row.character_maximum_length),
        isNullable: row.is_nullable === 'YES',
        columnDefault: row.column_default,
      };
    });

    assertMigration0010Preflight(plan, {
      appliedMigrationTimestamps: historyResult.rows.map((row) => row.created_at),
      profileColumns,
      notificationDedupeTableExists: dedupeTableExists,
    });

    // The parsed migration plan contains only 0010; the generic all-pending runner is never called.
    migrationStarted = true;
    await executeMigration0010(
      (statement, parameters) => client.query(statement, parameters),
      plan,
    );
    await client.query('COMMIT');
    transactionOpen = false;
    console.info('Migration 0010 applied to the verified Neon target.');
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch {
        throw new Migration0010SafetyError('transaction_rollback_failed');
      }
    }
    if (
      error instanceof Migration0010SafetyError ||
      error instanceof NeonIdentityVerificationError
    ) {
      throw error;
    }
    throw new Migration0010SafetyError(
      migrationStarted ? 'migration_execution_failed' : 'database_preflight_failed',
    );
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  if (error instanceof NeonIdentityVerificationError) {
    const diagnostic = getSafeVerificationDiagnostic(error);
    const missingSetting = diagnostic.setting ? `; missing setting ${diagnostic.setting}` : '';
    console.error(
      `Migration 0010 safety check failed [${diagnostic.category}${missingSetting}]: ${diagnostic.message}`,
    );
    process.exitCode = 1;
    return;
  }
  const diagnostic = getSafeMigration0010Diagnostic(error);
  console.error(
    `Migration 0010 safety operation failed [${diagnostic.category}]: ${diagnostic.message}`,
  );
  process.exitCode = 1;
});
