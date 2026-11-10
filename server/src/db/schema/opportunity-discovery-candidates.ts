import {
  boolean,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { opportunities } from './opportunities.js';
import {
  discoveryCandidateStatus,
  opportunityDiscoveryRuns,
  opportunitySources,
  opportunityVerificationStatus,
} from './opportunity-discovery.js';
import { users } from './users.js';

export const opportunityDiscoveryCandidates = pgTable(
  'opportunity_discovery_candidates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sourceId: uuid('source_id').notNull().references(() => opportunitySources.id, {
      onDelete: 'restrict',
    }),
    runId: uuid('run_id').references(() => opportunityDiscoveryRuns.id, {
      onDelete: 'set null',
    }),
    externalIdentifier: varchar('external_identifier', { length: 500 }),
    canonicalUrl: text('canonical_url'),
    sourceUrl: text('source_url').notNull(),
    advertUrl: text('advert_url'),
    title: varchar('title', { length: 250 }),
    description: text('description'),
    category: varchar('category', { length: 100 }),
    organisation: varchar('organisation', { length: 200 }),
    location: varchar('location', { length: 200 }),
    requirements: text('requirements').array().notNull().default([]),
    educationRequirements: text('education_requirements').array().notNull().default([]),
    eligibilityRequirements: text('eligibility_requirements').array().notNull().default([]),
    skillsRequirements: text('skills_requirements').array().notNull().default([]),
    openingDate: date('opening_date', { mode: 'string' }),
    closingDate: date('closing_date', { mode: 'string' }),
    fundingBenefits: text('funding_benefits'),
    applicationInstructions: text('application_instructions'),
    officialApplicationUrl: text('official_application_url'),
    sourceWithdrawn: boolean('source_withdrawn').notNull().default(false),
    status: discoveryCandidateStatus('status').notNull().default('pending_review'),
    decisionOutcome: varchar('decision_outcome', { length: 20 }),
    decisionReasonCodes: text('decision_reason_codes').array().notNull().default([]),
    decisionAt: timestamp('decision_at', { withTimezone: true, mode: 'date' }),
    verificationStatus: opportunityVerificationStatus('verification_status')
      .notNull()
      .default('unverified'),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    reviewNotes: text('review_notes'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true, mode: 'date' }),
    opportunityId: uuid('opportunity_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.opportunityId],
      foreignColumns: [opportunities.id],
      name: 'opportunity_discovery_candidates_opportunity_fk',
    }).onDelete('set null'),
    uniqueIndex('opportunity_discovery_candidate_source_external_unique_idx')
      .on(table.sourceId, table.externalIdentifier)
      .where(sql`${table.externalIdentifier} IS NOT NULL`),
    uniqueIndex('opportunity_discovery_candidate_canonical_url_unique_idx')
      .on(table.sourceId, table.canonicalUrl)
      .where(sql`${table.canonicalUrl} IS NOT NULL`),
    index('opportunity_discovery_candidates_review_idx').on(table.status, table.createdAt),
    index('opportunity_discovery_candidates_source_idx').on(table.sourceId),
    index('opportunity_discovery_candidates_run_idx').on(table.runId),
  ],
);
