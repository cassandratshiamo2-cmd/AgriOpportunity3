import { sql } from 'drizzle-orm';
import {
  date,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import { organizations } from './organizations.js';
import {
  opportunitySources,
  opportunityVerificationStatus,
} from './opportunity-discovery.js';
import { buildOpportunityLocationVector } from './opportunity-search.js';

export const opportunityStatus = pgEnum('opportunity_status', [
  'draft',
  'published',
  'closed',
]);

export const opportunities = pgTable('opportunities', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: varchar('title', { length: 250 }).notNull(),
  description: text('description').notNull(),
  category: varchar('category', { length: 100 }).notNull(),
  organisation: varchar('organisation', { length: 200 }).notNull(),
  organizationId: uuid('organization_id').references(() => organizations.id, {
    onDelete: 'set null',
  }),
  requirements: text('requirements')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  educationRequirements: text('education_requirements')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  eligibilityRequirements: text('eligibility_requirements')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  skillsRequirements: text('skills_requirements')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  location: varchar('location', { length: 200 }).notNull(),
  openingDate: date('opening_date', { mode: 'string' }),
  closingDate: date('closing_date', { mode: 'string' }).notNull(),
  fundingBenefits: text('funding_benefits'),
  applicationInstructions: text('application_instructions'),
  officialApplicationUrl: text('official_application_url').notNull(),
  sourceName: varchar('source_name', { length: 200 }),
  sourceUrl: text('source_url'),
  advertUrl: text('advert_url'),
  sourceId: uuid('source_id').references(() => opportunitySources.id, {
    onDelete: 'set null',
  }),
  sourceExternalId: varchar('source_external_id', { length: 500 }),
  canonicalUrl: text('canonical_url'),
  verificationStatus: opportunityVerificationStatus('verification_status')
    .notNull()
    .default('unverified'),
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true, mode: 'date' }),
  status: opportunityStatus('status').notNull().default('draft'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
  },
  (table) => [
    index('opportunities_category_status_idx').on(table.category, table.status),
    index('opportunities_location_idx').on(table.location),
    index('opportunities_location_search_idx').using(
      'gin',
      buildOpportunityLocationVector(table.location),
    ),
    index('opportunities_closing_date_idx').on(table.closingDate),
    index('opportunities_organization_id_idx').on(table.organizationId),
    index('opportunities_search_idx').using(
      'gin',
      sql`to_tsvector('simple',
        ${table.title} || ' ' ||
        ${table.organisation} || ' ' ||
        ${table.description} || ' ' ||
        ${table.location} || ' ' ||
        ${table.category}
      )`,
    ),
    uniqueIndex('opportunities_source_external_unique_idx')
      .on(table.sourceId, table.sourceExternalId)
      .where(sql`${table.sourceExternalId} IS NOT NULL`),
    uniqueIndex('opportunities_canonical_url_unique_idx')
      .on(table.canonicalUrl)
      .where(sql`${table.canonicalUrl} IS NOT NULL`),
  ],
);
