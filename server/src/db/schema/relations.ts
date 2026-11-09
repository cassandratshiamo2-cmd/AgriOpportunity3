import { relations } from 'drizzle-orm';

import { applications } from './applications.js';
import { applicationChecklists } from './application-checklists.js';
import { opportunities } from './opportunities.js';
import { opportunityDiscoveryRuns, opportunitySources } from './opportunity-discovery.js';
import { opportunityDiscoveryCandidates } from './opportunity-discovery-candidates.js';
import { organizationMemberships, organizations } from './organizations.js';
import { notifications } from './notifications.js';
import { profiles } from './profiles.js';
import { savedOpportunities } from './saved-opportunities.js';
import { users } from './users.js';

export const usersRelations = relations(users, ({ one, many }) => ({
  profile: one(profiles),
  savedOpportunities: many(savedOpportunities),
  applications: many(applications),
  notifications: many(notifications),
  discoveryCandidates: many(opportunityDiscoveryCandidates),
  discoveryRuns: many(opportunityDiscoveryRuns),
  organizationMemberships: many(organizationMemberships),
}));

export const opportunitiesRelations = relations(opportunities, ({ many, one }) => ({
  savedByUsers: many(savedOpportunities),
  applications: many(applications),
  notifications: many(notifications),
  discoveryCandidates: many(opportunityDiscoveryCandidates),
  source: one(opportunitySources, {
    fields: [opportunities.sourceId],
    references: [opportunitySources.id],
  }),
  organization: one(organizations, {
    fields: [opportunities.organizationId],
    references: [organizations.id],
  }),
}));

export const savedOpportunitiesRelations = relations(savedOpportunities, ({ one }) => ({
  user: one(users, {
    fields: [savedOpportunities.userId],
    references: [users.id],
  }),
  opportunity: one(opportunities, {
    fields: [savedOpportunities.opportunityId],
    references: [opportunities.id],
  }),
}));

export const applicationsRelations = relations(applications, ({ one, many }) => ({
  user: one(users, {
    fields: [applications.userId],
    references: [users.id],
  }),
  opportunity: one(opportunities, {
    fields: [applications.opportunityId],
    references: [opportunities.id],
  }),
  checklists: many(applicationChecklists),
}));

export const profilesRelations = relations(profiles, ({ one }) => ({
  user: one(users, {
    fields: [profiles.userId],
    references: [users.id],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
  opportunity: one(opportunities, {
    fields: [notifications.opportunityId],
    references: [opportunities.id],
  }),
}));


export const applicationChecklistsRelations = relations(
  applicationChecklists,
  ({ one }) => ({
    application: one(applications, {
      fields: [applicationChecklists.applicationId],
      references: [applications.id],
    }),
  }),
);

export const opportunitySourcesRelations = relations(opportunitySources, ({ many }) => ({
  candidates: many(opportunityDiscoveryCandidates),
  runs: many(opportunityDiscoveryRuns),
  opportunities: many(opportunities),
}));

export const opportunityDiscoveryRunsRelations = relations(
  opportunityDiscoveryRuns,
  ({ one, many }) => ({
    source: one(opportunitySources, {
      fields: [opportunityDiscoveryRuns.sourceId],
      references: [opportunitySources.id],
    }),
    triggeredByUser: one(users, {
      fields: [opportunityDiscoveryRuns.triggeredBy],
      references: [users.id],
    }),
    candidates: many(opportunityDiscoveryCandidates),
  }),
);

export const opportunityDiscoveryCandidatesRelations = relations(
  opportunityDiscoveryCandidates,
  ({ one }) => ({
    source: one(opportunitySources, {
      fields: [opportunityDiscoveryCandidates.sourceId],
      references: [opportunitySources.id],
    }),
    run: one(opportunityDiscoveryRuns, {
      fields: [opportunityDiscoveryCandidates.runId],
      references: [opportunityDiscoveryRuns.id],
    }),
    reviewer: one(users, {
      fields: [opportunityDiscoveryCandidates.reviewedBy],
      references: [users.id],
    }),
    opportunity: one(opportunities, {
      fields: [opportunityDiscoveryCandidates.opportunityId],
      references: [opportunities.id],
    }),
  }),
);
