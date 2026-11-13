import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RequestHandler } from 'express';
import express from 'express';
import test from 'node:test';
import { resolve } from 'node:path';

import type { opportunityDiscoveryCandidates, opportunities } from '../src/db/schema/index.js';
import { processAutomaticOpportunity } from '../src/services/automatic-opportunity-publisher.js';
import { canonicalizeUrl } from '../src/services/discovery-validation.js';
import { serializeDiscoveryPermissionNotes } from '../src/services/discovery-permission.js';
import { discoverFeedSource } from '../src/services/feed-opportunity-discovery-adapter.js';
import { runIsolatedSourceJobs } from '../src/services/isolated-source-jobs.js';
import { createDiscoveryScheduler } from '../src/services/discovery-scheduler.js';
import type {
  AutomaticDiscoverySource,
  DiscoveryDecision,
} from '../src/services/discovery-decision.js';

process.env.DOTENV_CONFIG_PATH = resolve(
  process.cwd(),
  'test',
  '.env.not-loaded-by-automatic-discovery-tests',
);
process.env.DOTENV_CONFIG_QUIET = 'true';
process.env.ACCESS_TOKEN_SECRET = 'isolated-test-only-secret-with-sufficient-length';
process.env.ACCESS_TOKEN_ISSUER = 'https://auth-test.example.invalid';
process.env.ACCESS_TOKEN_AUDIENCE = 'agri-opportunity-test';
process.env.ACCESS_TOKEN_TTL = '15m';
process.env.DATABASE_URL = 'postgres://127.0.0.1:1/isolated-test';
delete process.env.AUTOMATIC_OPPORTUNITY_PUBLISHING;

const { createPublicOpportunityListHandler } = await import('../src/routes/opportunities.js');
const { createOpportunityWriteRouter } = await import('../src/routes/opportunity-write-routes.js');
type PublicOpportunityListStore = import('../src/routes/opportunities.js').PublicOpportunityListStore;
type OpportunityWriteStore = import('../src/routes/opportunity-write-routes.js').OpportunityWriteStore;

type Candidate = typeof opportunityDiscoveryCandidates.$inferSelect;
type Opportunity = typeof opportunities.$inferSelect;

const fixedNow = new Date('2026-01-01T12:00:00.000Z');
const source: AutomaticDiscoverySource = {
  id: '00000000-0000-4000-8000-000000000101',
  name: 'Isolated permission-attested test source',
  publisherName: 'Test Agricultural Agency',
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
    validFrom: '2025-12-01T00:00:00.000Z',
    reviewedBy: 'Test reviewer',
    reviewedAt: '2025-12-01T00:00:00.000Z',
    permittedContent: ['Internship'],
  }),
};

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    id: '00000000-0000-4000-8000-000000000201',
    sourceId: source.id,
    runId: null,
    externalIdentifier: 'test-opportunity-1',
    canonicalUrl: 'https://agency.example.org/notices/test-opportunity-1',
    sourceUrl: source.baseUrl,
    advertUrl: 'https://agency.example.org/notices/test-opportunity-1',
    title: 'Agricultural Internship',
    description: 'A practical internship opportunity in agricultural science and production.',
    category: 'Internship',
    organisation: 'Test Agricultural Agency',
    location: 'Pretoria',
    requirements: ['Agriculture qualification required'],
    educationRequirements: ['Agriculture diploma'],
    eligibilityRequirements: ['South African citizens may apply'],
    skillsRequirements: [],
    openingDate: null,
    closingDate: '2099-12-30',
    fundingBenefits: 'Monthly stipend',
    applicationInstructions: 'Apply online using the official application form.',
    officialApplicationUrl: 'https://agency.example.org/apply/test-opportunity-1',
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

function makeOpportunity(candidate: Candidate, status: Opportunity['status']): Opportunity {
  return {
    id: candidate.opportunityId ?? candidate.id,
    title: candidate.title ?? '',
    description: candidate.description ?? '',
    category: candidate.category ?? '',
    organisation: candidate.organisation ?? '',
    organizationId: null,
    requirements: candidate.requirements,
    educationRequirements: candidate.educationRequirements,
    eligibilityRequirements: candidate.eligibilityRequirements,
    skillsRequirements: candidate.skillsRequirements,
    location: candidate.location ?? '',
    openingDate: candidate.openingDate,
    closingDate: candidate.closingDate ?? '2099-12-30',
    fundingBenefits: candidate.fundingBenefits,
    applicationInstructions: candidate.applicationInstructions,
    officialApplicationUrl: candidate.officialApplicationUrl ?? '',
    sourceName: source.name,
    sourceUrl: candidate.sourceUrl,
    advertUrl: candidate.advertUrl,
    sourceId: candidate.sourceId,
    sourceExternalId: candidate.externalIdentifier,
    canonicalUrl: candidate.canonicalUrl,
    verificationStatus: 'unverified',
    lastCheckedAt: fixedNow,
    status,
    createdAt: fixedNow,
    updatedAt: fixedNow,
  };
}

function createTestStore() {
  const candidates = new Map<string, { candidate: Candidate; decision: DiscoveryDecision; status: string }>();
  const candidateStatusHistory = new Map<string, string[]>();
  const listings = new Map<string, Opportunity>();

  function recordCandidate(candidate: Candidate): void {
    candidateStatusHistory.set(candidate.id, ['pending_review']);
    candidates.set(candidate.id, {
      candidate,
      decision: {
        candidateId: candidate.id,
        sourceIdentity: { id: candidate.sourceId, name: source.name, publisher: source.publisherName, url: source.baseUrl },
        outcome: 'hold',
        reasonCodes: ['AWAITING_AUTOMATIC_ASSESSMENT'],
        validationResults: [],
        decidedAt: fixedNow,
      },
      status: 'pending_review',
    });
  }

  function publisherStore(candidate: Candidate) {
    return {
      async apply(decision: DiscoveryDecision): Promise<'applied' | 'duplicate'> {
        const duplicate = decision.outcome === 'publish' &&
          [...listings.values()].some((listing) =>
            listing.status === 'published' &&
            listing.canonicalUrl === candidate.canonicalUrl &&
            listing.id !== candidate.opportunityId,
          );
        if (duplicate) return 'duplicate';

        const status = decision.outcome === 'publish'
          ? 'auto_published'
          : decision.reasonCodes.includes('DUPLICATE_CHECK')
            ? 'duplicate'
            : decision.reasonCodes.includes('CLOSING_DATE_FUTURE')
              ? 'expired'
              : decision.outcome === 'reject'
                ? 'rejected'
                : 'pending_review';
        candidates.set(candidate.id, { candidate, decision, status });
        candidateStatusHistory.get(candidate.id)?.push(status);

        if (decision.outcome === 'publish') {
          listings.set(candidate.opportunityId ?? candidate.id, makeOpportunity(candidate, 'published'));
        }
        return 'applied';
      },
    };
  }

  const publicStore: PublicOpportunityListStore = {
    async list(filters, page, pageSize, sort) {
      const today = fixedNow.toISOString().slice(0, 10);
      let items = [...listings.values()].filter((listing) =>
        listing.status === 'published' &&
        listing.closingDate >= today &&
        (!filters.category || listing.category === filters.category) &&
        (!filters.location || listing.location.toLowerCase().includes(filters.location.toLowerCase())) &&
        (!filters.search || [
          listing.title,
          listing.organisation,
          listing.description,
          listing.location,
          listing.category,
        ].join(' ').toLowerCase().includes(filters.search.toLowerCase())) &&
        (!filters.closingAfter || listing.closingDate >= filters.closingAfter) &&
        (!filters.closingBefore || listing.closingDate <= filters.closingBefore),
      );
      if (sort === 'closingDate') {
        items = items.sort((left, right) => left.closingDate.localeCompare(right.closingDate));
      }
      const offset = (page - 1) * pageSize;
      return { items: items.slice(offset, offset + pageSize), total: items.length };
    },
  };

  return { candidates, candidateStatusHistory, listings, publicStore, publisherStore, recordCandidate };
}

async function runFeedCandidate(
  store: ReturnType<typeof createTestStore>,
  currentSource: AutomaticDiscoverySource = source,
  options: { candidateOverrides?: Partial<Candidate>; body?: string } = {},
): Promise<DiscoveryDecision[]> {
  const responseBody = options.body ?? JSON.stringify({
    items: [{
      id: 'test-opportunity-1',
      title: 'Agricultural Internship',
      description: 'A practical internship opportunity in agricultural science and production.',
      category: 'Internship',
      organisation: 'Test Agricultural Agency',
      location: 'Pretoria',
      requirements: ['Agriculture qualification required'],
      educationRequirements: ['Agriculture diploma'],
      eligibilityRequirements: ['South African citizens may apply'],
      closingDate: '2099-12-30',
      fundingBenefits: 'Monthly stipend',
      applicationInstructions: 'Apply online using the official application form.',
      advertUrl: 'https://agency.example.org/notices/test-opportunity-1',
      applicationUrl: 'https://agency.example.org/apply/test-opportunity-1',
    }],
  });
  const discovered = await discoverFeedSource(
    {
      name: currentSource.name,
      baseUrl: currentSource.baseUrl,
      sourceType: 'api',
      organisation: currentSource.publisherName,
    },
    async () => ({ statusCode: 200, contentType: 'application/json', body: responseBody }),
    async () => {},
  );
  const decisions: DiscoveryDecision[] = [];
  for (const [index, item] of discovered.candidates.entries()) {
    const candidate = makeCandidate({
      ...item,
      id: `00000000-0000-4000-8000-${String(200 + store.candidates.size + index + 1).padStart(12, '0')}`,
      sourceId: currentSource.id,
      runId: '00000000-0000-4000-8000-000000000301',
      canonicalUrl: canonicalizeUrl(item.advertUrl ?? item.sourceUrl),
      lastCheckedAt: fixedNow,
      createdAt: fixedNow,
      updatedAt: fixedNow,
      ...options.candidateOverrides,
    });
    store.recordCandidate(candidate);
    const decision = await processAutomaticOpportunity(
      candidate,
      currentSource,
      store.publisherStore(candidate),
      {
        now: fixedNow,
      },
    );
    decisions.push(decision);
  }
  return decisions;
}

function startTestServer(store = createTestStore()): { server: ReturnType<typeof createServer>; url: Promise<string> } {
  const app = express();
  app.use(express.json());
  app.get('/api/opportunities', createPublicOpportunityListHandler(store.publicStore));

  const authenticate: RequestHandler = (request, _response, next) => {
    const role = request.header('x-test-role');
    request.authenticatedUser = {
      id: request.header('x-test-user') ?? 'test-user',
      email: 'test-user@example.invalid',
      role: role === 'admin' ? 'admin' : 'user',
      createdAt: fixedNow,
    };
    next();
  };
  const writeStore: OpportunityWriteStore = {
    async hasOrganizationMembership() { return true; },
    async findOpportunity() { return undefined; },
    async createOpportunity() { throw new Error('Unexpected opportunity create in denied request.'); },
    async updateOpportunity() { throw new Error('Unexpected opportunity update in denied request.'); },
  };
  app.use('/api/opportunities', createOpportunityWriteRouter({
    authenticate,
    store: writeStore,
    async notifyPublished() {},
  }));

  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  const url = once(server, 'listening').then(() => {
    const address = server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}`;
  });
  return { server, url };
}

test('discovery holds candidates, preserves linked listings, and hides expired listings', async (context) => {
  const store = createTestStore();
  const { server, url } = startTestServer(store);
  context.after(() => server.close());

  let decisions: DiscoveryDecision[] = [];
  const scheduler = createDiscoveryScheduler(
    60 * 60 * 1_000,
    async () => {
      await runIsolatedSourceJobs(
        [source],
        async (currentSource) => {
          decisions = await runFeedCandidate(store, currentSource);
        },
        () => {},
      );
    },
    (error) => { throw error; },
  );
  assert.equal(await scheduler.runOnce(), true);
  assert.equal(decisions[0]?.outcome, 'hold');
  assert.ok(decisions[0]?.reasonCodes.includes('ADMIN_REVIEW_REQUIRED'));
  assert.equal(store.candidates.size, 1);
  assert.equal(store.candidates.values().next().value?.status, 'pending_review');
  assert.deepEqual(
    store.candidateStatusHistory.get('00000000-0000-4000-8000-000000000201'),
    ['pending_review', 'pending_review'],
  );
  assert.equal(store.listings.size, 0);

  const duplicateCandidate = makeCandidate({
    id: '00000000-0000-4000-8000-000000000202',
    externalIdentifier: 'duplicate-opportunity',
  });
  store.recordCandidate(duplicateCandidate);
  const duplicateDecision = await processAutomaticOpportunity(
    duplicateCandidate,
    source,
    store.publisherStore(duplicateCandidate),
    { now: fixedNow, duplicate: 'exact' },
  );
  assert.equal(duplicateDecision.outcome, 'reject');
  assert.ok(duplicateDecision.reasonCodes.includes('DUPLICATE_CHECK'));
  assert.equal(store.listings.size, 0);

  const [heldDecision] = await runFeedCandidate(store, source, {
    candidateOverrides: {
      id: '00000000-0000-4000-8000-000000000251',
      externalIdentifier: 'held-candidate',
      canonicalUrl: 'https://agency.example.org/notices/held-candidate',
      advertUrl: 'https://agency.example.org/notices/held-candidate',
      eligibilityRequirements: [],
      requirements: [],
      educationRequirements: [],
    },
    body: JSON.stringify({
      items: [{
        id: 'held-candidate',
        title: 'Agricultural Internship',
        description: 'A practical internship opportunity in agricultural science and production.',
        category: 'Internship',
        organisation: 'Test Agricultural Agency',
        location: 'Pretoria',
        closingDate: '2099-12-30',
        applicationInstructions: 'Apply online using the official application form.',
        advertUrl: 'https://agency.example.org/notices/held-candidate',
        applicationUrl: 'https://agency.example.org/apply/held-candidate',
      }],
    }),
  });
  assert.equal(heldDecision?.outcome, 'hold');
  assert.equal(store.candidates.get('00000000-0000-4000-8000-000000000251')?.status, 'pending_review');
  assert.ok(store.candidates.get('00000000-0000-4000-8000-000000000251')?.decision.reasonCodes.length);

  const [rejectedDecision] = await runFeedCandidate(store, { ...source, accessApproved: false }, {
    candidateOverrides: {
      id: '00000000-0000-4000-8000-000000000252',
      externalIdentifier: 'rejected-candidate',
    },
  });
  assert.equal(rejectedDecision?.outcome, 'reject');
  assert.ok(rejectedDecision?.reasonCodes.includes('SOURCE_PERMISSION_UNAPPROVED'));
  assert.equal(store.candidates.get('00000000-0000-4000-8000-000000000252')?.status, 'rejected');
  assert.ok(store.candidates.get('00000000-0000-4000-8000-000000000252')?.decision.reasonCodes.includes('SOURCE_PERMISSION_UNAPPROVED'));

  const expired = makeCandidate({
    id: '00000000-0000-4000-8000-000000000261',
    closingDate: '2025-12-31',
    opportunityId: '00000000-0000-4000-8000-000000000401',
  });
  store.listings.set(expired.opportunityId!, makeOpportunity(expired, 'published'));
  const draft = makeCandidate({
    id: '00000000-0000-4000-8000-000000000263',
    canonicalUrl: 'https://agency.example.org/notices/draft',
    closingDate: '2099-12-30',
  });
  store.listings.set(draft.id, makeOpportunity(draft, 'draft'));
  const expiredDecision = await processAutomaticOpportunity(
    expired,
    source,
    store.publisherStore(expired),
    { now: fixedNow },
  );
  assert.equal(expiredDecision.outcome, 'reject');
  assert.equal(store.listings.get(expired.opportunityId!)?.status, 'published');

  const withdrawn = makeCandidate({
    id: '00000000-0000-4000-8000-000000000262',
    sourceWithdrawn: true,
    opportunityId: '00000000-0000-4000-8000-000000000402',
  });
  store.listings.set(withdrawn.opportunityId!, makeOpportunity(withdrawn, 'published'));
  const withdrawalDecision = await processAutomaticOpportunity(
    withdrawn,
    source,
    store.publisherStore(withdrawn),
    { now: fixedNow },
  );
  assert.equal(withdrawalDecision.outcome, 'reject');
  assert.equal(store.listings.get(withdrawn.opportunityId!)?.status, 'published');

  const response = await fetch(`${await url}/api/opportunities`);
  assert.equal(response.status, 200);
  const payload = await response.json() as { items: Opportunity[]; total: number };
  assert.equal(payload.total, 1);
  assert.deepEqual(payload.items.map((item) => item.id), [withdrawn.opportunityId]);
  assert.equal(payload.items[0]?.status, 'published');

});

test('automatic discovery requires administrator approval and uncertain revalidation preserves published listings', async () => {
  const store = createTestStore();
  const [pending] = await runFeedCandidate(store);
  assert.equal(pending?.outcome, 'hold');
  assert.ok(pending?.reasonCodes.includes('ADMIN_REVIEW_REQUIRED'));
  assert.equal(store.listings.size, 0);

  const existing = makeCandidate({
    id: '00000000-0000-4000-8000-000000000271',
    opportunityId: '00000000-0000-4000-8000-000000000471',
  });
  store.listings.set(existing.opportunityId!, makeOpportunity(existing, 'published'));
  const changedCandidate = makeCandidate({
    ...existing,
    id: '00000000-0000-4000-8000-000000000272',
    requirements: [],
    educationRequirements: [],
    eligibilityRequirements: [],
  });
  const held = await processAutomaticOpportunity(
    changedCandidate,
    source,
    store.publisherStore(changedCandidate),
    { now: fixedNow },
  );
  assert.equal(held.outcome, 'hold');
  assert.equal(store.listings.get(existing.opportunityId!)?.status, 'published');
});

test('source jobs are isolated, failure recording errors do not skip later sources, and temporary failures preserve listings', async () => {
  const store = createTestStore();
  const existing = makeCandidate({
    id: '00000000-0000-4000-8000-000000000281',
    opportunityId: '00000000-0000-4000-8000-000000000481',
    canonicalUrl: 'https://agency.example.org/notices/existing',
    advertUrl: 'https://agency.example.org/notices/existing',
  });
  store.listings.set(existing.opportunityId!, makeOpportunity(existing, 'published'));
  const failures: string[] = [];
  const completed = await runIsolatedSourceJobs(
    ['source-a', 'source-b'],
    async (sourceName) => {
      if (sourceName === 'source-a') throw new Error('test source failure');
      const [decision] = await runFeedCandidate(store);
      return decision?.outcome;
    },
    async (sourceName) => { failures.push(sourceName); },
  );
  assert.deepEqual(failures, ['source-a']);
  assert.deepEqual(completed, ['hold']);
  assert.equal(store.listings.get(existing.opportunityId!)?.status, 'published');

  const emptyFeed = await runFeedCandidate(store, source, {
    body: JSON.stringify({ items: [] }),
  });
  assert.deepEqual(emptyFeed, []);
  assert.equal(store.listings.get(existing.opportunityId!)?.status, 'published');

  const laterSource = await runIsolatedSourceJobs(
    ['source-a', 'source-b'],
    async (sourceName) => {
      if (sourceName === 'source-a') throw new Error('source run failed');
      return sourceName;
    },
    async () => { throw new Error('failure recording failed'); },
  );
  assert.deepEqual(laterSource, ['source-b']);
});

test('learner and organisation-member HTTP requests cannot publish through opportunity write routes', async (context) => {
  const { server, url } = startTestServer();
  context.after(() => server.close());
  const body = {
    title: 'Agricultural Internship',
    description: 'Practical experience in agricultural science.',
    category: 'Internship',
    organisation: 'Test Agricultural Agency',
    organizationId: '00000000-0000-4000-8000-000000000501',
    location: 'Pretoria',
    closingDate: '2099-12-30',
    officialApplicationUrl: 'https://agency.example.org/apply',
    status: 'published',
  };

  for (const user of ['learner', 'organisation-owner', 'organisation-manager']) {
    const response = await fetch(`${await url}/api/opportunities/`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-role': 'user',
        'x-test-user': user,
      },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 403, `${user} must not publish`);
  }
});
