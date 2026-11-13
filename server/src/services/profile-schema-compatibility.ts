import { sql } from 'drizzle-orm';

import { getDatabase } from '../db/client.js';

export const requiredProfileColumns = [
  'qualification',
  'study_status',
  'year_of_study',
  'expected_graduation_year',
  'opportunity_categories',
  'preferred_provinces',
  'career_goals',
  'deadline_alerts_enabled',
  'match_notifications_enabled',
] as const;

export class ProfileSchemaCompatibilityError extends Error {
  constructor(readonly missingColumns: string[]) {
    super(
      `Database schema is missing migration 0009 profile columns: ${missingColumns.join(', ')}. Apply migration 0009 before starting the API.`,
    );
    this.name = 'ProfileSchemaCompatibilityError';
  }
}

async function readProfileColumns(): Promise<string[]> {
  const columnNames = sql.join(
    requiredProfileColumns.map((columnName) => sql`${columnName}`),
    sql`, `,
  );
  const result = await getDatabase().execute(sql`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name IN (${columnNames})
  `);
  return result.rows.map((row) => String(row.column_name));
}

export async function assertProfileSchemaCompatibility(
  loadColumns: () => Promise<readonly string[]> = readProfileColumns,
): Promise<void> {
  const availableColumns = new Set(await loadColumns());
  const missingColumns = requiredProfileColumns.filter(
    (columnName) => !availableColumns.has(columnName),
  );
  if (missingColumns.length > 0) {
    throw new ProfileSchemaCompatibilityError([...missingColumns]);
  }
}
