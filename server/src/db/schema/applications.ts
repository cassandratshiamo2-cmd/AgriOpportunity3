import {
  date,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { opportunities } from './opportunities.js';
import { users } from './users.js';

export const applicationStatus = pgEnum('application_status', [
  'Interested',
  'Preparing',
  'Applied',
  'Interview',
  'Successful',
  'Unsuccessful',
]);

export const applications = pgTable(
  'applications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id, { onDelete: 'cascade' }),
    status: applicationStatus('status').notNull().default('Interested'),
    applicationDate: date('application_date', { mode: 'string' }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('applications_user_opportunity_unique').on(table.userId, table.opportunityId),
  ],
);
