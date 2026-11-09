import { sql } from 'drizzle-orm';
import {
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  boolean,
} from 'drizzle-orm/pg-core';

export const userRole = pgEnum('user_role', ['user', 'admin']);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: varchar('email', { length: 320 }).notNull(),
    passwordHash: text('password_hash'),
    role: userRole('role').notNull().default('user'),
    privacyConsent: boolean('privacy_consent').notNull().default(false),
    privacyConsentAt: timestamp('privacy_consent_at', {
      withTimezone: true,
      mode: 'date',
    }),
    privacyNoticeVersion: varchar('privacy_notice_version', { length: 100 }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex('users_email_lower_unique_idx').on(sql`lower(${table.email})`)],
);
