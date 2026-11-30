import {
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { opportunities } from './opportunities.js';
import { users } from './users.js';

export const notificationType = pgEnum('notification_type', [
  'closing_soon',
  'new_match',
  'opportunity_update',
]);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    opportunityId: uuid('opportunity_id').references(() => opportunities.id, {
      onDelete: 'set null',
    }),
    type: notificationType('type').notNull(),
    title: varchar('title', { length: 250 }).notNull(),
    body: text('body').notNull(),
    dedupeKey: varchar('dedupe_key', { length: 300 }).notNull(),
    readAt: timestamp('read_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('notifications_user_dedupe_unique').on(table.userId, table.dedupeKey),
    index('notifications_user_created_idx').on(table.userId, table.createdAt),
  ],
);

export const notificationDedupeKeys = pgTable(
  'notification_dedupe_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    dedupeKey: varchar('dedupe_key', { length: 300 }).notNull(),
  },
  (table) => [
    unique('notification_dedupe_keys_user_key_unique').on(table.userId, table.dedupeKey),
  ],
);
