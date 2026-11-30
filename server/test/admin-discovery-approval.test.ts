import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RequestHandler } from 'express';
import express from 'express';
import test, { type TestContext } from 'node:test';
import { resolve } from 'node:path';

import type { getDatabase } from '../src/db/client.js';
import {
  opportunityDiscoveryCandidates,
  opportunities,
} from '../src/db/schema/index.js';
import { requireRole } from '../src/middleware/require-role.js';
import { serializeDiscoveryPermissionNotes } from '../src/services/discovery-permission.js';

process.env.DOTENV_CONFIG_PATH = resolve(
  process.cwd(),
  'test',
  '.env.not-loaded-by-admin-discovery-approval-tests',
);
process.env.DOTENV_CONFIG_QUIET = 'true';
process.env.DATABASE_URL = 'postgresql://placeholder:placeholder@127.0.0.1:1/test';
process.env.ACCESS_TOKEN_SECRET = 'isolated-test-only-secret-with-sufficient-length';
process.env.ACCESS_TOKEN_ISSUER = 'https://auth-test.example.invalid';
process.env.ACCESS_TOKEN_AUDIENCE = 'agri-opportunity-test';
process.env.ACCESS_TOKEN_TTL = '15m';

const { handleCandidateApproval } = await import('../src/routes/admin-discovery.js');

type Candidate = typeof opportunityDiscoveryCandidates.$inferSelect;
type Opportunity = typeof opportunities.$inferSelect;

const candidateId = 'c0a80101-0000-4000-8000-000000000101';
const sourceId = 'c0a80101-0000-4000-8000-000000000102';
const adminId = 'c0a80101-0000-4000-8000-000000000103';
const fixedNow = new Date('2026-11-13T08:00:00.000Z');

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    id: candidateId,
    sourceId,
    runId: null,
    externalIdentifier: 'test-internship',
    canonicalUrl: 'https://agency.example.org/opportunities/internship',
    sourceUrl: 'https://agency.example.org/opportunities',
    advertUrl: 'https://agency.example.org/opportunities/internship',
    title: 'Agricultural Internship',
    description: 'Practical experience in agricultural science and production.',
    category: 'Internship',
    organisation: 'Test Agricultural Agency',
    location: 'Pretoria',
    requirements: ['Agriculture qualification'],
    educationRequirements: ['Agriculture diploma'],
    eligibilityRequirements: ['South African citizens'],
    skillsRequirements: [],
    openingDate: null,
    closingDate: '2099-12-30',
    fundingBenefits: 'Monthly stipend',
    applicationInstructions: 'Apply online.',
    officialApplicationUrl: 'https://agency.example.org/apply/internship',
    sourceWithdrawn: false,
    status: 'pending_review',
    decisionOutcome: null,
    decisionReasonCodes: [],
    decisionAt: null,
    verificationStatus: 'unverified',
    lastCheckedAt: fixedNow,
    reviewNotes: null,
    reviewedBy: null,
    reviewedAt: null,
    opportunityId: null,
    createdAt: fixedNow,
    updatedAt: fixedNow,
    ...overrides,
  };
}

function makeOpportunity(overrides: Partial<Opportunity> = {}): Opportunity {
  return {
    id: 'c0a80101-0000-4000-8000-000000000104',
    title: 'Existing Agricultural Internship',
    description: 'An existing published opportunity listing.',
    category: 'Internship',
    organisation: 'Test Agricultural Agency',
    organizationId: null,
    requirements: [],
    educationRequirements: [],
    eligibilityRequirements: [],
    skillsRequirements: [],
    location: 'Pretoria',
    openingDate: null,
    closingDate: '2099-12-30',
    fundingBenefits: null,
    applicationInstructions: 'Apply online.',
    officialApplicationUrl: 'https://agency.example.org/apply/internship',
    sourceName: 'Test Agricultural Agency',
    sourceUrl: 'https://agency.example.org/opportunities',
    advertUrl: 'https://agency.example.org/opportunities/internship',
    sourceId,
    sourceExternalId: 'test-internship',
    canonicalUrl: 'https://agency.example.org/opportunities/internship',
    verificationStatus: 'verified',
    lastCheckedAt: fixedNow,
    status: 'published',
    createdAt: fixedNow,
    updatedAt: fixedNow,
    ...overrides,
  };
}

function createApprovalHarness(
  context: TestContext,
  initialCandidate: Candidate,
  existingOpportunity?: Opportunity,
) {
  let candidate = initialCandidate;
  const opportunityRecords = existingOpportunity ? [{ ...existingOpportunity }] : [];
  const counters = {
    sourceReads: 0,
    duplicateChecks: 0,
    candidateUpdates: 0,
    opportunityInserts: 0,
    opportunityUpdates: 0,
    notifications: 0,
    reminderSyncs: 0,
  };
  const source = {
    name: 'Test Agricultural Agency',
    baseUrl: 'https://agency.example.org/opportunities',
    sourceType: 'api',
    enabled: true,
    paused: false,
    accessApproved: true,
    termsUrl: 'https://agency.example.org/reuse-terms',
    permissionExpiresAt: null,
    permissionScope: ['access', 'extraction', 'storage', 'republication', 'attribution', 'polling'],
    accessNotes: serializeDiscoveryPermissionNotes({
      basis: 'written_permission',
      validFrom: '2026-11-12T00:00:00.000Z',
      reviewedBy: 'Test reviewer',
      reviewedAt: '2026-11-12T00:00:00.000Z',
      permittedContent: ['Internship'],
    }),
  };
  const approvedOpportunity = makeOpportunity({
    id: 'c0a80101-0000-4000-8000-000000000105',
  });

  const transaction = {
    select() {
      let selectedTable: unknown;
      const builder = {
        from(table: unknown) {
          selectedTable = table;
          return builder;
        },
        where() {
          return builder;
        },
        for() {
          return builder;
        },
        limit() {
          if (selectedTable === opportunityDiscoveryCandidates) {
            return Promise.resolve([candidate]);
          }
          if (selectedTable === opportunities) {
            counters.duplicateChecks += 1;
            return Promise.resolve([]);
          }
          counters.sourceReads += 1;
          return Promise.resolve([source]);
        },
      };
      return builder;
    },
    update(table: unknown) {
      return {
        set() {
          return {
            where() {
              return {
                async returning() {
                  if (table === opportunities) {
                    counters.opportunityUpdates += 1;
                    return opportunityRecords;
                  }
                  counters.candidateUpdates += 1;
                  candidate = {
                    ...candidate,
                    status: 'approved',
                    verificationStatus: 'verified',
                    opportunityId: approvedOpportunity.id,
                  };
                  return [candidate];
                },
              };
            },
          };
        },
      };
    },
    insert(table: unknown) {
      return {
        values() {
          return {
            async returning() {
              counters.opportunityInserts += 1;
              if (table !== opportunities) return [];
              opportunityRecords.push(approvedOpportunity);
              return [approvedOpportunity];
            },
          };
        },
      };
    },
  };
  const databaseProvider = (() => ({
    transaction: (operation: (value: typeof transaction) => Promise<unknown>) =>
      operation(transaction),
  })) as unknown as typeof getDatabase;

  const authenticateAdmin: RequestHandler = (request, _response, next) => {
    request.authenticatedUser = {
      id: adminId,
      email: 'admin@example.invalid',
      role: 'admin',
      createdAt: fixedNow,
    };
    next();
  };
  const app = express();
  app.use(express.json());
  app.post(
    '/candidates/:id/approve',
    authenticateAdmin,
    requireRole('admin'),
    (request, response) => handleCandidateApproval(request, response, {
      getDatabase: databaseProvider,
      async notifyPublished() {
        counters.notifications += 1;
      },
      requestDeadlineReminderSync() {
        counters.reminderSyncs += 1;
      },
    }),
  );
  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const endpoint = listening.then(() => {
    const address = server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}/candidates/${candidateId}/approve`;
  });

  return {
    endpoint,
    candidate: () => candidate,
    opportunityRecords,
    counters,
  };
}

test('withdrawn candidate cannot update an existing linked published opportunity', async (context) => {
  const existing = makeOpportunity();
  const harness = createApprovalHarness(
    context,
    makeCandidate({
      title: null,
      description: null,
      sourceWithdrawn: true,
      opportunityId: existing.id,
    }),
    existing,
  );
  const response = await fetch(await harness.endpoint, { method: 'POST' });
  const body = await response.json() as { error: string };

  assert.equal(response.status, 409);
  assert.equal(body.error, 'A withdrawn source cannot be approved.');
  assert.equal(harness.counters.candidateUpdates, 0);
  assert.equal(harness.counters.sourceReads, 0);
  assert.equal(harness.counters.opportunityUpdates, 0);
  assert.equal(harness.counters.opportunityInserts, 0);
  assert.equal(harness.counters.notifications, 0);
  assert.deepEqual(harness.opportunityRecords, [existing]);
  assert.equal(harness.candidate().status, 'pending_review');
});

test('withdrawn candidate cannot create a new opportunity', async (context) => {
  const harness = createApprovalHarness(
    context,
    makeCandidate({ sourceWithdrawn: true }),
  );
  const response = await fetch(await harness.endpoint, { method: 'POST' });
  const body = await response.json() as { error: string };

  assert.equal(response.status, 409);
  assert.equal(body.error, 'A withdrawn source cannot be approved.');
  assert.equal(harness.counters.candidateUpdates, 0);
  assert.equal(harness.counters.opportunityInserts, 0);
  assert.equal(harness.counters.opportunityUpdates, 0);
  assert.equal(harness.counters.notifications, 0);
  assert.deepEqual(harness.opportunityRecords, []);
});

test('eligible non-withdrawn candidate follows administrator approval flow', async (context) => {
  const harness = createApprovalHarness(context, makeCandidate());
  const response = await fetch(await harness.endpoint, { method: 'POST' });
  const body = await response.json() as {
    candidate: { status: string };
    opportunity: { status: string };
  };

  assert.equal(response.status, 201);
  assert.equal(body.candidate.status, 'approved');
  assert.equal(body.opportunity.status, 'published');
  assert.equal(harness.counters.sourceReads, 1);
  assert.equal(harness.counters.duplicateChecks, 1);
  assert.equal(harness.counters.opportunityInserts, 1);
  assert.equal(harness.counters.candidateUpdates, 1);
  assert.equal(harness.counters.notifications, 1);
  assert.equal(harness.counters.reminderSyncs, 1);
  assert.equal(harness.opportunityRecords.length, 1);
});
