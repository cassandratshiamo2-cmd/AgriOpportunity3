import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { eq, getTableColumns } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import test from 'node:test';

import { opportunities } from '../src/db/schema/opportunities.js';
import { profiles } from '../src/db/schema/profiles.js';
import { savedOpportunities } from '../src/db/schema/saved-opportunities.js';

type Snapshot = {
  tables: Record<string, {
    columns: Record<string, { name: string }>;
  }>;
};

async function readSnapshot(fileName: string): Promise<Snapshot> {
  return JSON.parse(
    await readFile(resolve('drizzle-v2', 'meta', fileName), 'utf8'),
  ) as Snapshot;
}

test('opportunity selects compile against columns in the latest migration snapshot', async () => {
  const journal = JSON.parse(
    await readFile(resolve('drizzle-v2', 'meta', '_journal.json'), 'utf8'),
  ) as { entries: { idx: number; tag: string }[] };
  const latestMigration = journal.entries.at(-1);
  assert.ok(latestMigration);

  const latestSnapshot = await readSnapshot(
    `${String(latestMigration.idx).padStart(4, '0')}_snapshot.json`,
  );
  const databaseColumns = latestSnapshot.tables['public.opportunities']?.columns;
  assert.ok(databaseColumns, 'latest snapshot must include public.opportunities');
  const snapshotColumnNames = Object.values(databaseColumns)
    .map(({ name }) => name)
    .sort();
  const schemaColumnNames = Object.values(getTableColumns(opportunities))
    .map((column) => column.name)
    .sort();
  assert.deepEqual(schemaColumnNames, snapshotColumnNames);

  const database = drizzle.mock({ schema: { opportunities, savedOpportunities } });
  const opportunitySelect = database.select().from(opportunities).toSQL().sql;
  const projection = opportunitySelect
    .slice('select '.length, opportunitySelect.indexOf(' from "opportunities"'));
  const selectedColumnNames = [...projection.matchAll(/"([^"]+)"/g)]
    .map(([, columnName]) => columnName)
    .sort();
  assert.deepEqual(selectedColumnNames, snapshotColumnNames);

  const savedSelect = database
    .select({ opportunity: opportunities })
    .from(savedOpportunities)
    .innerJoin(
      opportunities,
      eq(savedOpportunities.opportunityId, opportunities.id),
    )
    .toSQL().sql;
  for (const columnName of ['opening_date', 'funding_benefits', 'application_instructions']) {
    assert.ok(snapshotColumnNames.includes(columnName));
    assert.ok(savedSelect.includes(`"${columnName}"`));
  }
});

test('migration 0007 introduces opportunity detail columns missing from migration 0006', async () => {
  const previousSnapshot = await readSnapshot('0006_snapshot.json');
  const previousColumns = previousSnapshot.tables['public.opportunities']?.columns;
  assert.ok(previousColumns, 'previous snapshot must include public.opportunities');

  const migration = await readFile(
    resolve('drizzle-v2', '0007_opportunity_details.sql'),
    'utf8',
  );
  for (const columnName of ['opening_date', 'funding_benefits', 'application_instructions']) {
    assert.equal(columnName in previousColumns, false);
    assert.match(
      migration,
      new RegExp(`ALTER TABLE "opportunities" ADD COLUMN "${columnName}"`),
    );
  }
});

test('migration 0009 adds learner profile preferences without removing existing columns', async () => {
  const previousSnapshot = await readSnapshot('0008_snapshot.json');
  const nextSnapshot = await readSnapshot('0009_snapshot.json');
  const previousColumns = previousSnapshot.tables['public.profiles']?.columns;
  const nextColumns = nextSnapshot.tables['public.profiles']?.columns;
  assert.ok(previousColumns, 'previous snapshot must include public.profiles');
  assert.ok(nextColumns, 'latest snapshot must include public.profiles');

  const previousNames = Object.values(previousColumns).map(({ name }) => name).sort();
  const nextNames = Object.values(nextColumns).map(({ name }) => name).sort();
  const addedNames = nextNames.filter((name) => !previousNames.includes(name));
  assert.deepEqual(nextNames.filter((name) => previousNames.includes(name)), previousNames);
  assert.deepEqual(addedNames, [
    'career_goals',
    'deadline_alerts_enabled',
    'expected_graduation_year',
    'match_notifications_enabled',
    'opportunity_categories',
    'preferred_provinces',
    'qualification',
    'study_status',
    'year_of_study',
  ]);

  const migration = await readFile(
    resolve('drizzle-v2', '0009_romantic_captain_cross.sql'),
    'utf8',
  );
  assert.equal((migration.match(/ALTER TABLE "profiles" ADD COLUMN/g) ?? []).length, 9);
  assert.doesNotMatch(
    migration,
    /^\s*(DROP|DELETE|TRUNCATE)\b|;\s*(DROP|DELETE|TRUNCATE)\b/im,
  );

  for (const name of nextNames) {
    assert.ok(
      Object.values(getTableColumns(profiles)).some((column) => column.name === name),
      `profile schema must retain migration 0009 column ${name}`,
    );
  }
});

test('migration journal ends at notification migration 0010', async () => {
  const journal = JSON.parse(
    await readFile(resolve('drizzle-v2', 'meta', '_journal.json'), 'utf8'),
  ) as { entries: { tag: string }[] };
  assert.equal(journal.entries.at(-1)?.tag, '0010_early_mother_askani');

  const snapshot = await readSnapshot('0010_snapshot.json');
  assert.ok(snapshot.tables['public.notification_dedupe_keys']);
  assert.equal(snapshot.tables['public.opportunity_eligibility_requirements'], undefined);
  const migration = await readFile(
    resolve('drizzle-v2', '0010_early_mother_askani.sql'),
    'utf8',
  );
  assert.match(migration, /CREATE TABLE "notification_dedupe_keys"/);
});
