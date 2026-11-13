import { sql } from 'drizzle-orm';
import {
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { users } from './users.js';

export const profiles = pgTable('profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  fullName: varchar('full_name', { length: 200 }).notNull().default(''),
  educationLevel: varchar('education_level', { length: 100 }),
  qualification: varchar('qualification', { length: 200 }),
  institution: varchar('institution', { length: 200 }),
  fieldOfStudy: varchar('field_of_study', { length: 200 }),
  studyStatus: varchar('study_status', { length: 100 }),
  yearOfStudy: integer('year_of_study'),
  expectedGraduationYear: integer('expected_graduation_year'),
  interests: text('interests')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  opportunityCategories: text('opportunity_categories')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  skills: text('skills')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  location: varchar('location', { length: 200 }),
  preferredProvinces: text('preferred_provinces')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  careerGoals: text('career_goals'),
  deadlineAlertsEnabled: boolean('deadline_alerts_enabled').notNull().default(true),
  matchNotificationsEnabled: boolean('match_notifications_enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
});
