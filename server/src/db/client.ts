import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { PoolClient } from 'pg';

import { requireDatabaseUrl } from '../config/env.js';
import * as schema from './schema/index.js';

let pool: Pool | undefined;
let database: NodePgDatabase<typeof schema> | undefined;

export function getDatabase(): NodePgDatabase<typeof schema> {
  if (!database) {
    pool = new Pool({
      connectionString: requireDatabaseUrl(),
      ssl: { rejectUnauthorized: true },
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    });
    database = drizzle(pool, { schema });
  }

  return database;
}

export async function withAdvisoryLock<T>(
  namespace: number,
  key: number,
  operation: (client: PoolClient) => Promise<T>,
): Promise<T | undefined> {
  if (!pool) getDatabase();
  const client = await pool!.connect();
  let acquired = false;
  try {
    const result = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1, $2) AS acquired',
      [namespace, key],
    );
    acquired = result.rows[0]?.acquired === true;
    if (!acquired) return undefined;
    return await operation(client);
  } finally {
    if (acquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1, $2)', [namespace, key]);
      } finally {
        client.release();
      }
    } else {
      client.release();
    }
  }
}

export async function closeDatabasePool(): Promise<void> {
  if (!pool) return;

  await pool.end();
  pool = undefined;
  database = undefined;
}
