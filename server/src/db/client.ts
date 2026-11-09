import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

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
      connectionTimeoutMillis: 5_000,
    });
    database = drizzle(pool, { schema });
  }

  return database;
}

export async function closeDatabasePool(): Promise<void> {
  if (!pool) return;

  await pool.end();
  pool = undefined;
  database = undefined;
}
