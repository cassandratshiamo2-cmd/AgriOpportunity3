import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { users } from './users.js';

export const discoverySourceType = pgEnum('discovery_source_type', [
  'api',
  'rss',
  'html',
  'manual',
]);

export const discoveryRunStatus = pgEnum('discovery_run_status', [
  'queued',
  'running',
  'completed',
  'failed',
  'skipped',
]);

export const discoveryCandidateStatus = pgEnum('discovery_candidate_status', [
  'pending_review',
  'approved',
  'rejected',
  'duplicate',
  'expired',
  'auto_published',
]);

export const opportunityVerificationStatus = pgEnum('opportunity_verification_status', [
  'unverified',
  'verified',
]);

export const opportunitySources = pgTable(
  'opportunity_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 200 }).notNull(),
    baseUrl: text('base_url').notNull(),
    sourceType: discoverySourceType('source_type').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    paused: boolean('paused').notNull().default(false),
    accessApproved: boolean('access_approved').notNull().default(false),
    deploymentManaged: boolean('deployment_managed').notNull().default(false),
    publisherName: varchar('publisher_name', { length: 200 }),
    permissionScope: text('permission_scope').array().notNull().default([]),
    termsUrl: text('terms_url'),
    permissionExpiresAt: timestamp('permission_expires_at', { withTimezone: true, mode: 'date' }),
    accessNotes: text('access_notes'),
    pollIntervalMinutes: integer('poll_interval_minutes').notNull().default(1440),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true, mode: 'date' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('opportunity_sources_base_url_unique_idx').on(table.baseUrl),
    index('opportunity_sources_enabled_idx').on(table.enabled),
  ],
);

export const opportunityDiscoveryRuns = pgTable(
  'opportunity_discovery_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sourceId: uuid('source_id').references(() => opportunitySources.id, {
      onDelete: 'set null',
    }),
    triggeredBy: uuid('triggered_by').references(() => users.id, { onDelete: 'set null' }),
    status: discoveryRunStatus('status').notNull().default('queued'),
    discoveredCount: integer('discovered_count').notNull().default(0),
    importedCount: integer('imported_count').notNull().default(0),
    reviewCount: integer('review_count').notNull().default(0),
    duplicateCount: integer('duplicate_count').notNull().default(0),
    errorSummary: text('error_summary'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    index('opportunity_discovery_runs_started_idx').on(table.startedAt),
    index('opportunity_discovery_runs_source_idx').on(table.sourceId, table.startedAt),
  ],
);
