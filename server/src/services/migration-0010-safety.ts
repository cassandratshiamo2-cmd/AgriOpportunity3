import { createHash } from 'node:crypto';
import type { MigrationMeta } from 'drizzle-orm/migrator';

import { NeonIdentityVerificationError } from './neon-identity-verification.js';

const expectedJournalTags = [
  '0000_initial_agrioopportunity3',
  '0001_secure_mobile_sessions',
  '0002_yielding_sphinx',
  '0003_html_discovery_adapter',
  '0004_opportunity_search_and_checklist_indexes',
  '0005_opportunity_location_search_index',
  '0006_deployment_source_ownership',
  '0007_opportunity_details',
  '0008_automatic_discovery_publication',
  '0009_romantic_captain_cross',
  '0010_early_mother_askani',
] as const;

const expectedJournalTimestamps = [
  1794206182165,
  1794206326773,
  1794214603130,
  1794218176516,
  1794224688653,
  1794224967626,
  1794227856000,
  1794292077735,
  1794300000000,
  1794489032339,
  1795003421789,
] as const;

const expectedMigration0010Sha256 =
  '36f46894dfe134adf7a8533d4a76ca3b3a047aae34b87ef9859f24fef0eb43e0';

export type MigrationJournalEntry = {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
};

export type MigrationJournal = {
  version: string;
  dialect: string;
  entries: MigrationJournalEntry[];
};

export type Migration0010Plan = {
  expectedAppliedTimestamps: string[];
  targetTimestamp: string;
  migration: MigrationMeta;
};

export type ProfileColumnDefinition = {
  columnName: string;
  dataType: string;
  udtName: string;
  characterMaximumLength: number | null;
  isNullable: boolean;
  columnDefault: string | null;
};

export type Migration0010Preflight = {
  appliedMigrationTimestamps: string[];
  profileColumns: ProfileColumnDefinition[];
  notificationDedupeTableExists: boolean;
};

export type MigrationQueryExecutor = (
  statement: string,
  parameters?: (string | number)[],
) => Promise<unknown>;

const expectedProfileColumns: ProfileColumnDefinition[] = [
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

export type Migration0010SafetyFailureCategory =
  | 'invalid_migration_journal'
  | 'migration_hash_mismatch'
  | 'migration_history_mismatch'
  | 'migration_already_applied'
  | 'profile_schema_mismatch'
  | 'dedupe_table_exists'
  | 'migration_execution_failed'
  | 'database_preflight_failed'
  | 'transaction_rollback_failed';

const safeFailureMessages: Record<Migration0010SafetyFailureCategory, string> = {
  invalid_migration_journal: 'The local migration journal is not the expected 0000-0010 chain.',
  migration_hash_mismatch: 'The migration 0010 SQL hash does not match the reviewed file.',
  migration_history_mismatch: 'The database migration history is not exactly 0000-0009.',
  migration_already_applied: 'Migration 0010 is already recorded; no migration was run.',
  profile_schema_mismatch: 'The migration 0009 profile columns do not match their expected definitions.',
  dedupe_table_exists: 'The notification deduplication table already exists.',
  migration_execution_failed: 'Migration 0010 failed and its transaction was rolled back.',
  database_preflight_failed: 'The database migration preflight could not be completed.',
  transaction_rollback_failed: 'The migration transaction could not be rolled back cleanly.',
};

export class Migration0010SafetyError extends Error {
  constructor(readonly category: Migration0010SafetyFailureCategory) {
    super(safeFailureMessages[category]);
    this.name = 'Migration0010SafetyError';
  }
}

export function getSafeMigration0010Diagnostic(error: unknown): {
  category: Migration0010SafetyFailureCategory | 'unexpected_failure';
  message: string;
} {
  if (error instanceof Migration0010SafetyError) {
    return {
      category: error.category,
      message: safeFailureMessages[error.category],
    };
  }
  return {
    category: 'unexpected_failure',
    message: 'Migration 0010 safety operation failed unexpectedly.',
  };
}

export function selectOnlyMigration0010Plan(
  journal: MigrationJournal,
  migrations: MigrationMeta[],
): Migration0010Plan {
  if (
    journal.version !== '7' ||
    journal.dialect !== 'postgresql' ||
    journal.entries.length !== expectedJournalTags.length ||
    migrations.length !== expectedJournalTags.length
  ) {
    throw new Migration0010SafetyError('invalid_migration_journal');
  }

  for (let index = 0; index < expectedJournalTags.length; index += 1) {
    const entry = journal.entries[index];
    const migration = migrations[index];
    if (
      !entry ||
      !migration ||
      entry.idx !== index ||
      entry.version !== journal.version ||
      entry.tag !== expectedJournalTags[index] ||
      entry.when !== expectedJournalTimestamps[index] ||
      entry.breakpoints !== true ||
      !Number.isSafeInteger(entry.when) ||
      (index > 0 && entry.when <= journal.entries[index - 1]!.when) ||
      migration.folderMillis !== entry.when
    ) {
      throw new Migration0010SafetyError('invalid_migration_journal');
    }
  }

  const targetEntry = journal.entries[expectedJournalTags.length - 1]!;
  const targetMigrations = migrations.filter(
    (migration) => migration.folderMillis === targetEntry.when,
  );
  const targetMigration = targetMigrations[0];
  if (targetMigrations.length !== 1 || !targetMigration) {
    throw new Migration0010SafetyError('invalid_migration_journal');
  }
  const reconstructedHash = createHash('sha256')
    .update(targetMigration.sql.join('--> statement-breakpoint'))
    .digest('hex');
  if (
    targetMigration.hash !== expectedMigration0010Sha256 ||
    reconstructedHash !== expectedMigration0010Sha256
  ) {
    throw new Migration0010SafetyError('migration_hash_mismatch');
  }

  return {
    expectedAppliedTimestamps: journal.entries
      .slice(0, -1)
      .map((entry) => String(entry.when)),
    targetTimestamp: String(targetEntry.when),
    migration: targetMigration,
  };
}

export function assertMigration0010Preflight(
  plan: Migration0010Plan,
  preflight: Migration0010Preflight,
): void {
  if (preflight.appliedMigrationTimestamps.includes(plan.targetTimestamp)) {
    throw new Migration0010SafetyError('migration_already_applied');
  }
  if (
    preflight.appliedMigrationTimestamps.length !== plan.expectedAppliedTimestamps.length ||
    preflight.appliedMigrationTimestamps.some(
      (timestamp, index) => timestamp !== plan.expectedAppliedTimestamps[index],
    )
  ) {
    throw new Migration0010SafetyError('migration_history_mismatch');
  }

  const actualProfileColumns = [...preflight.profileColumns]
    .sort((left, right) => left.columnName.localeCompare(right.columnName));
  if (
    actualProfileColumns.length !== expectedProfileColumns.length ||
    actualProfileColumns.some((column, index) => {
      const expected = expectedProfileColumns[index];
      return (
        !expected ||
        column.columnName !== expected.columnName ||
        column.dataType !== expected.dataType ||
        column.udtName !== expected.udtName ||
        column.characterMaximumLength !== expected.characterMaximumLength ||
        column.isNullable !== expected.isNullable ||
        column.columnDefault !== expected.columnDefault
      );
    })
  ) {
    throw new Migration0010SafetyError('profile_schema_mismatch');
  }

  if (preflight.notificationDedupeTableExists) {
    throw new Migration0010SafetyError('dedupe_table_exists');
  }
}

export async function executeMigration0010(
  execute: MigrationQueryExecutor,
  plan: Migration0010Plan,
): Promise<void> {
  for (const statement of plan.migration.sql) {
    await execute(statement);
  }
  await execute(
    'INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ($1, $2)',
    [plan.migration.hash, plan.migration.folderMillis],
  );
}
