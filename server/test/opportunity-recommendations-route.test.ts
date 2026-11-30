import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RequestHandler } from 'express';
import express from 'express';
import test from 'node:test';

import type { opportunities, profiles } from '../src/db/schema/index.js';
import {
  createRecommendedOpportunityHandler,
  type RecommendedOpportunityStore,
} from '../src/routes/opportunities.js';

type Opportunity = typeof opportunities.$inferSelect;
type Profile = typeof profiles.$inferSelect;

const userId = '00000000-0000-4000-8000-000000000001';
const profile: Profile = {
  id: '00000000-0000-4000-8000-000000000002',
  userId,
  fullName: 'Test Learner',
  educationLevel: 'Diploma',
  qualification: null,
  institution: 'Agricultural College',
  fieldOfStudy: 'Agriculture',
  studyStatus: null,
  yearOfStudy: null,
  expectedGraduationYear: null,
  interests: ['Bursary'],
  opportunityCategories: [],
  skills: ['Crop production'],
  location: 'Gauteng',
  preferredProvinces: [],
  careerGoals: null,
  deadlineAlertsEnabled: true,
  matchNotificationsEnabled: true,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

function makeOpportunity(
  id: string,
  overrides: Partial<Opportunity> = {},
): Opportunity {
  return {
    id,
    title: 'Agriculture Bursary',
    description: 'Support for agriculture students with crop production skills.',
    category: 'Bursary',
    organisation: 'Agricultural College',
    organizationId: null,
    requirements: [],
    educationRequirements: ['Diploma'],
    eligibilityRequirements: [],
    skillsRequirements: ['Crop production'],
    location: 'Gauteng',
    openingDate: null,
    closingDate: '2099-12-30',
    fundingBenefits: null,
    applicationInstructions: null,
    officialApplicationUrl: 'https://example.invalid/apply',
    sourceName: null,
    sourceUrl: null,
    advertUrl: null,
    sourceId: null,
    sourceExternalId: null,
    canonicalUrl: null,
    verificationStatus: 'unverified',
    lastCheckedAt: null,
    status: 'published',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

async function startRecommendationsServer(
  store: RecommendedOpportunityStore,
  context: test.TestContext,
) {
  const app = express();
  const authenticate: RequestHandler = (request, _response, next) => {
    request.authenticatedUser = {
      id: userId,
      email: 'learner@example.invalid',
      role: 'user',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    next();
  };
  app.get('/recommended', authenticate, createRecommendedOpportunityHandler(store));

  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await listening;
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}/recommended`;
}

test('recommended route preserves matches and omits the legacy requirement field', async (context) => {
  const matched = makeOpportunity('00000000-0000-4000-8000-000000000101', {
    eligibilityRequirements: ['Internal legacy data'],
  });
  const unmatched = makeOpportunity('00000000-0000-4000-8000-000000000102', {
    title: 'Business Administration Job',
    category: 'Job',
    description: 'Business administration role.',
    educationRequirements: [],
    skillsRequirements: [],
    location: 'Cape Town',
  });
  let listCalls = 0;
  const store: RecommendedOpportunityStore = {
    async findProfile(requestedUserId) {
      assert.equal(requestedUserId, userId);
      return profile;
    },
    async list(filters, sort, pagination) {
      listCalls += 1;
      assert.equal(filters.category, undefined);
      assert.equal(sort, 'newest');
      const records = [matched, unmatched];
      return pagination
        ? {
            items: records.slice(
              (pagination.page - 1) * pagination.pageSize,
              pagination.page * pagination.pageSize,
            ),
            total: records.length,
          }
        : { items: records, total: records.length };
    },
  };
  const url = await startRecommendationsServer(store, context);

  const defaultResponse = await fetch(url);
  assert.equal(defaultResponse.status, 200);
  const defaultBody = await defaultResponse.json() as {
    items: { opportunity: Opportunity; matchScore: number; matchReasons: string[] }[];
    total: number;
    note: string;
  };
  assert.deepEqual(Object.keys(defaultBody).sort(), ['items', 'note', 'total']);
  assert.equal(defaultBody.total, 1);
  assert.equal(defaultBody.items[0]?.opportunity.id, matched.id);
  assert.equal('eligibilityRequirements' in (defaultBody.items[0]?.opportunity ?? {}), false);
  assert.equal(typeof defaultBody.items[0]?.matchScore, 'number');
  assert.ok((defaultBody.items[0]?.matchReasons.length ?? 0) > 0);
  assert.equal(
    defaultBody.note,
    'Profile matches are based on available details and do not guarantee an application outcome.',
  );

  const allResponse = await fetch(`${url}?includeUnmatched=true&page=2&pageSize=1`);
  assert.equal(allResponse.status, 200);
  const allBody = await allResponse.json() as {
    items: { opportunity: Opportunity; matchScore: number; matchReasons: string[] }[];
    total: number;
    page: number;
    pageSize: number;
    note: string;
  };
  assert.deepEqual(Object.keys(allBody).sort(), ['items', 'note', 'page', 'pageSize', 'total']);
  assert.equal(allBody.total, 2);
  assert.equal(allBody.page, 2);
  assert.equal(allBody.pageSize, 1);
  assert.equal(allBody.items[0]?.opportunity.id, unmatched.id);
  assert.equal(allBody.items[0]?.matchScore, 0);
  assert.equal('eligibilityRequirements' in (allBody.items[0]?.opportunity ?? {}), false);
  assert.deepEqual(allBody.items[0]?.matchReasons, []);
  assert.equal(allBody.note, defaultBody.note);
  assert.equal(listCalls, 2);
});

test('recommended route validates includeUnmatched and reports a missing learner profile', async (context) => {
  const url = await startRecommendationsServer({
    async findProfile() { return undefined; },
    async list() { throw new Error('Listings should not be queried without a profile.'); },
  }, context);

  const invalidQuery = await fetch(`${url}?includeUnmatched=yes`);
  assert.equal(invalidQuery.status, 400);
  const missingProfile = await fetch(url);
  assert.equal(missingProfile.status, 404);
});
