import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RequestHandler } from 'express';
import express from 'express';
import test, { type TestContext } from 'node:test';
import { resolve } from 'node:path';

process.env.DOTENV_CONFIG_PATH = resolve(
  process.cwd(),
  'test',
  '.env.not-loaded-by-opportunity-route-tests',
);
process.env.DOTENV_CONFIG_QUIET = 'true';
process.env.ACCESS_TOKEN_SECRET = 'test-only-secret-value-with-at-least-32-bytes';
process.env.ACCESS_TOKEN_ISSUER = 'https://auth-test.example.invalid';
process.env.ACCESS_TOKEN_AUDIENCE = 'agri-opportunity-test';
process.env.ACCESS_TOKEN_TTL = '15m';
process.env.DATABASE_URL = 'postgresql://placeholder:placeholder@127.0.0.1:1/test';

const { createOpportunityWriteRouter } = await import(
  '../src/routes/opportunity-write-routes.js'
);
const { errorHandler } = await import('../src/middleware/error-handler.js');
const { opportunities } = await import('../src/db/schema/opportunities.js');
const { isAutomaticDiscoveryPublicationEnabled } = await import(
  '../src/services/opportunity-discovery-service.js'
);

type Opportunity = typeof opportunities.$inferSelect;
type OpportunityInsert = typeof opportunities.$inferInsert;
type OpportunityUpdate = Partial<OpportunityInsert>;
type Role = 'user' | 'admin';

const organizationId = 'c0a80101-0000-4000-8000-000000000101';
const ownerId = 'c0a80101-0000-4000-8000-000000000001';
const managerId = 'c0a80101-0000-4000-8000-000000000002';
const nonMemberId = 'c0a80101-0000-4000-8000-000000000003';
const adminId = 'c0a80101-0000-4000-8000-000000000004';
const opportunityId = 'c0a80101-0000-4000-8000-000000000201';

const opportunityTemplate: Opportunity = {
  id: opportunityId,
  title: 'Agricultural Internship',
  description: 'Practical experience in agricultural science.',
  category: 'Internship',
  organisation: 'Test Agricultural Organisation',
  organizationId,
  requirements: [],
  educationRequirements: [],
  eligibilityRequirements: [],
  skillsRequirements: [],
  location: 'Pretoria',
  closingDate: '2099-12-30',
  officialApplicationUrl: 'https://example.invalid/apply',
  sourceName: null,
  sourceUrl: null,
  advertUrl: null,
  sourceId: null,
  sourceExternalId: null,
  canonicalUrl: null,
  verificationStatus: 'unverified',
  lastCheckedAt: null,
  status: 'draft',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

function createHarness(
  context: TestContext,
  options: {
    records?: Opportunity[];
    memberships?: string[];
  } = {},
) {
  const records = new Map(
    (options.records ?? []).map((record) => [record.id, { ...record }]),
  );
  const memberships = new Set(options.memberships ?? []);
  const notifications: string[] = [];
  let nextId = 300;

  const authenticate: RequestHandler = (request, response, next) => {
    const role = request.header('x-test-role');
    const id = request.header('x-test-user-id');
    if ((role !== 'user' && role !== 'admin') || !id) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    request.authenticatedUser = {
      id,
      email: `${id}@example.invalid`,
      role,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    next();
  };

  const app = express();
  app.use(express.json());
  app.use('/api/opportunities', createOpportunityWriteRouter({
    authenticate,
    store: {
      async hasOrganizationMembership(userId, targetOrganizationId) {
        return targetOrganizationId === organizationId && memberships.has(userId);
      },
      async findOpportunity(id) {
        return records.get(id);
      },
      async createOpportunity(values: OpportunityInsert) {
        const id = `c0a80101-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;
        const record: Opportunity = {
          ...opportunityTemplate,
          ...values,
          id,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        records.set(id, record);
        return record;
      },
      async updateOpportunity(id, values: OpportunityUpdate) {
        const existing = records.get(id);
        if (!existing) return undefined;
        const updated = { ...existing, ...values };
        records.set(id, updated);
        return updated;
      },
    },
    async notifyPublished(opportunity) {
      notifications.push(opportunity.id);
    },
  }));
  app.use(errorHandler);

  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => {
      if (error) rejectClose(error);
      else resolveClose();
    });
  }));

  const baseUrl = listening.then(() => {
    const address = server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}/api/opportunities`;
  });
  const request = async (
    method: 'POST' | 'PATCH',
    role: Role,
    userId: string,
    path: string,
    body: Record<string, unknown>,
  ) => fetch(`${await baseUrl}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-test-role': role,
      'x-test-user-id': userId,
    },
    body: JSON.stringify(body),
  });

  return { request, records, notifications };
}

function validInput(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Agricultural Internship',
    description: 'Practical experience in agricultural science.',
    category: 'Internship',
    organisation: 'Test Agricultural Organisation',
    organizationId,
    location: 'Pretoria',
    closingDate: '2099-12-30',
    officialApplicationUrl: 'https://example.invalid/apply',
    ...overrides,
  };
}

test('automatic opportunity publication is disabled by default', () => {
  assert.equal(isAutomaticDiscoveryPublicationEnabled(), false);
});

test('ordinary users and non-members cannot create or publish opportunities', async (context) => {
  const harness = createHarness(context);

  const noOrganization = await harness.request(
    'POST',
    'user',
    nonMemberId,
    '/',
    validInput({ organizationId: undefined }),
  );
  assert.equal(noOrganization.status, 403);

  const nonMember = await harness.request(
    'POST',
    'user',
    nonMemberId,
    '/',
    validInput({ status: 'draft' }),
  );
  assert.equal(nonMember.status, 403);

  const directPublish = await harness.request(
    'POST',
    'user',
    ownerId,
    '/',
    validInput({ status: 'published' }),
  );
  assert.equal(directPublish.status, 403);
  assert.equal(harness.records.size, 0);
  assert.deepEqual(harness.notifications, []);
});

test('organization owners and managers can create drafts but cannot publish them', async (context) => {
  const harness = createHarness(context, { memberships: [ownerId, managerId] });

  for (const memberId of [ownerId, managerId]) {
    const draftResponse = await harness.request(
      'POST',
      'user',
      memberId,
      '/',
      validInput({ status: 'draft' }),
    );
    assert.equal(draftResponse.status, 201);

    const publishResponse = await harness.request(
      'POST',
      'user',
      memberId,
      '/',
      validInput({ status: 'published' }),
    );
    assert.equal(publishResponse.status, 403);
  }
  assert.equal(harness.records.size, 2);
  assert.deepEqual(harness.notifications, []);
});

test('members cannot promote a draft or change its organization to gain authority', async (context) => {
  const draft = { ...opportunityTemplate };
  const harness = createHarness(context, {
    records: [draft],
    memberships: [ownerId],
  });

  const publishResponse = await harness.request(
    'PATCH',
    'user',
    ownerId,
    `/${opportunityId}`,
    { status: 'published' },
  );
  assert.equal(publishResponse.status, 403);
  assert.equal(harness.records.get(opportunityId)?.status, 'draft');

  const nonMemberResponse = await harness.request(
    'PATCH',
    'user',
    nonMemberId,
    `/${opportunityId}`,
    { title: 'Changed by non-member' },
  );
  assert.equal(nonMemberResponse.status, 403);

  const moveOrganizationResponse = await harness.request(
    'PATCH',
    'user',
    ownerId,
    `/${opportunityId}`,
    { organizationId: null },
  );
  assert.equal(moveOrganizationResponse.status, 403);
  assert.deepEqual(harness.notifications, []);
});

test('members cannot modify or republish existing published listings', async (context) => {
  const published = { ...opportunityTemplate, status: 'published' as const };
  const harness = createHarness(context, {
    records: [published],
    memberships: [ownerId, managerId],
  });

  for (const memberId of [ownerId, managerId]) {
    const edit = await harness.request(
      'PATCH',
      'user',
      memberId,
      `/${opportunityId}`,
      { title: 'Changed published listing' },
    );
    assert.equal(edit.status, 403);

    const republish = await harness.request(
      'PATCH',
      'user',
      memberId,
      `/${opportunityId}`,
      { status: 'published' },
    );
    assert.equal(republish.status, 403);
  }
  assert.equal(harness.records.get(opportunityId)?.title, opportunityTemplate.title);
  assert.deepEqual(harness.notifications, []);
});

test('administrators retain publication and edit rights; notifications follow transitions only', async (context) => {
  const draft = { ...opportunityTemplate };
  const published = { ...opportunityTemplate, id: 'c0a80101-0000-4000-8000-000000000202', status: 'published' as const };
  const harness = createHarness(context, { records: [draft, published] });

  const createPublished = await harness.request(
    'POST',
    'admin',
    adminId,
    '/',
    validInput({ organizationId: undefined, status: 'published' }),
  );
  assert.equal(createPublished.status, 201);
  const createdBody = await createPublished.json() as { opportunity: Opportunity };
  assert.deepEqual(harness.notifications, [createdBody.opportunity.id]);

  const publishDraft = await harness.request(
    'PATCH',
    'admin',
    adminId,
    `/${opportunityId}`,
    { status: 'published' },
  );
  assert.equal(publishDraft.status, 200);
  assert.deepEqual(harness.notifications, [createdBody.opportunity.id, opportunityId]);

  const editPublished = await harness.request(
    'PATCH',
    'admin',
    adminId,
    '/c0a80101-0000-4000-8000-000000000202',
    { title: 'Administrator-reviewed update' },
  );
  assert.equal(editPublished.status, 200);
  assert.deepEqual(harness.notifications, [createdBody.opportunity.id, opportunityId]);

  const republish = await harness.request(
    'PATCH',
    'admin',
    adminId,
    '/c0a80101-0000-4000-8000-000000000202',
    { status: 'published' },
  );
  assert.equal(republish.status, 200);
  assert.deepEqual(harness.notifications, [createdBody.opportunity.id, opportunityId]);
});
