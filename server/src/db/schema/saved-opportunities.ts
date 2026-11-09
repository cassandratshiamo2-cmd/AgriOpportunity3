import { pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { opportunities } from './opportunities.js';
import { users } from './users.js';

export const savedOpportunities = pgTable(
  'saved_opportunities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('saved_opportunities_user_opportunity_unique').on(
      table.userId,
      table.opportunityId,
    ),
  ],
);
