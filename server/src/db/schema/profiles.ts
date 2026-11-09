import { sql } from 'drizzle-orm';
import { pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

import { users } from './users.js';

export const profiles = pgTable('profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  fullName: varchar('full_name', { length: 200 }).notNull().default(''),
  educationLevel: varchar('education_level', { length: 100 }),
  institution: varchar('institution', { length: 200 }),
  fieldOfStudy: varchar('field_of_study', { length: 200 }),
  interests: text('interests')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  skills: text('skills')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  location: varchar('location', { length: 200 }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
});
