import 'dotenv/config';
import pg from 'pg';
import { z } from 'zod';

const email = z.string().email().safeParse(process.argv[2]?.trim());
if (!email.success) {
  throw new Error('Provide exactly one valid account email to promote.');
}

const expected = {
  database: process.env.EXPECTED_DATABASE_NAME,
  projectId: process.env.EXPECTED_NEON_PROJECT_ID,
  branchId: process.env.EXPECTED_NEON_BRANCH_ID,
};
if (!expected.database || !expected.projectId || !expected.branchId) {
  throw new Error('Expected target database identity variables must be configured.');
}
if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required.');
}

const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: true },
});
try {
  await client.connect();
  const identity = await client.query(
    `select current_database() as database,
      current_setting('neon.project_id', true) as project_id,
      current_setting('neon.branch_id', true) as branch_id`,
  );
  const actual = identity.rows[0];
  if (
    actual.database !== expected.database ||
    actual.project_id !== expected.projectId ||
    actual.branch_id !== expected.branchId
  ) {
    throw new Error('Connected database identity does not match the configured target.');
  }

  const updated = await client.query(
    `update public.users
      set role = 'admin', updated_at = now()
      where lower(email) = lower($1)
      returning id`,
    [email.data],
  );
  if (updated.rowCount !== 1) {
    throw new Error('Exactly one existing account must match the supplied email.');
  }
  console.log('Admin access was assigned to one existing account.');
} finally {
  await client.end();
}
