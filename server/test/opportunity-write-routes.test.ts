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
  } = {},
) {
  const records = new Map(
    (options.records ?? []).map((record) => [record.id, { ...record }]),
  );
  const notifications: string[] = [];
  const reminderSyncRequests: string[] = [];
  const storeCalls = { find: 0, create: 0, update: 0 };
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
      async findOpportunity(id) {
        storeCalls.find += 1;
        return records.get(id);
      },
      async createOpportunity(values: OpportunityInsert) {
        storeCalls.create += 1;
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
        storeCalls.update += 1;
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
    requestDeadlineReminderSync() {
      reminderSyncRequests.push('requested');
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

  return { request, records, notifications, reminderSyncRequests, storeCalls };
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

async function assertInvalidCreateUrl(
  context: TestContext,
  overrides: Record<string, unknown>,
) {
  const harness = createHarness(context);
  const response = await harness.request(
    'POST',
    'admin',
    adminId,
    '/',
    validInput(overrides),
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Opportunity details are invalid.' });
  assert.equal(harness.storeCalls.create, 0);
  assert.equal(harness.records.size, 0);
}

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

test('administrator creation accepts valid HTTPS and omitted or null optional URLs', async (context) => {
  const harness = createHarness(context);
  const optionalUrlCases = [
    { sourceUrl: undefined, advertUrl: undefined },
    { sourceUrl: null, advertUrl: null },
    {
      sourceUrl: 'https://source.example.invalid/opportunities',
      advertUrl: 'https://source.example.invalid/advert',
    },
  ];

  for (const optionalUrls of optionalUrlCases) {
    const response = await harness.request(
      'POST',
      'admin',
      adminId,
      '/',
      validInput(optionalUrls),
    );
    assert.equal(response.status, 201);
  }

  assert.equal(harness.storeCalls.create, optionalUrlCases.length);
  assert.equal(harness.records.size, optionalUrlCases.length);
});

test('administrator creation persists ordinary detail fields without exposing legacy criteria', async (context) => {
  const harness = createHarness(context);
  const input = validInput({
    openingDate: '2026-10-01',
    closingDate: '2026-12-15',
    requirements: ['Submit a CV'],
    educationRequirements: ['Agriculture degree'],
    skillsRequirements: ['Communication', 'Research', 'Teamwork'],
    fundingBenefits: 'Monthly stipend of R8,000',
    applicationInstructions: 'Apply through the official portal.',
    sourceName: 'Agricultural Research Institute',
    sourceUrl: 'https://research.example.invalid/opportunity',
    advertUrl: 'https://research.example.invalid/advert',
  });

  const response = await harness.request('POST', 'admin', adminId, '/', input);
  assert.equal(response.status, 201);
  const body = await response.json() as {
    opportunity: Omit<Opportunity, 'eligibilityRequirements'>;
  };
  assert.equal(body.opportunity.openingDate, input.openingDate);
  assert.equal(body.opportunity.closingDate, input.closingDate);
  assert.deepEqual(body.opportunity.requirements, input.requirements);
  assert.deepEqual(body.opportunity.educationRequirements, input.educationRequirements);
  assert.deepEqual(body.opportunity.skillsRequirements, input.skillsRequirements);
  assert.equal('eligibilityRequirements' in body.opportunity, false);
  assert.equal(body.opportunity.fundingBenefits, input.fundingBenefits);
  assert.equal(body.opportunity.applicationInstructions, input.applicationInstructions);
  assert.equal(body.opportunity.sourceName, input.sourceName);
  assert.equal(body.opportunity.sourceUrl, input.sourceUrl);
  assert.equal(body.opportunity.advertUrl, input.advertUrl);
});

test('opportunity writes reject removed eligibility request fields', async (context) => {
  const harness = createHarness(context);
  const response = await harness.request(
    'POST',
    'admin',
    adminId,
    '/',
    validInput({ eligibilityRequirements: ['South African resident'] }),
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Opportunity details are invalid.' });
  assert.equal(harness.storeCalls.create, 0);
});

test('blank required official application URL returns 400 before persistence', async (context) => {
  await assertInvalidCreateUrl(context, { officialApplicationUrl: '' });
});

test('malformed required official application URL returns 400 before persistence', async (context) => {
  await assertInvalidCreateUrl(context, { officialApplicationUrl: 'not a URL' });
});

test('non-HTTPS official application URL returns 400 before persistence', async (context) => {
  await assertInvalidCreateUrl(context, { officialApplicationUrl: 'http://example.invalid/apply' });
});

test('missing required official application URL returns 400 before persistence', async (context) => {
  await assertInvalidCreateUrl(context, { officialApplicationUrl: undefined });
});

test('null required official application URL returns 400 before persistence', async (context) => {
  await assertInvalidCreateUrl(context, { officialApplicationUrl: null });
});

test('blank optional URL strings return 400 without reaching persistence', async (context) => {
  await assertInvalidCreateUrl(context, { sourceUrl: '' });
  await assertInvalidCreateUrl(context, { advertUrl: '' });
});

test('malformed optional URLs return 400 without reaching persistence', async (context) => {
  await assertInvalidCreateUrl(context, { sourceUrl: 'not a URL' });
  await assertInvalidCreateUrl(context, { advertUrl: 'not a URL' });
});

test('invalid URL updates return 400 before lookup or update', async (context) => {
  const harness = createHarness(context, { records: [{ ...opportunityTemplate }] });

  for (const patch of [
    { officialApplicationUrl: '' },
    { officialApplicationUrl: 'http://example.invalid/apply' },
    { sourceUrl: 'not a URL' },
    { advertUrl: '' },
  ]) {
    const response = await harness.request(
      'PATCH',
      'admin',
      adminId,
      `/${opportunityId}`,
      patch,
    );
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Opportunity ID or details are invalid.' });
  }

  assert.equal(harness.storeCalls.find, 0);
  assert.equal(harness.storeCalls.update, 0);
});

test('only administrators can create opportunities, including drafts', async (context) => {
  const harness = createHarness(context);

  for (const memberId of [ownerId, managerId]) {
    const draftResponse = await harness.request(
      'POST',
      'user',
      memberId,
      '/',
      validInput({ status: 'draft' }),
    );
    assert.equal(draftResponse.status, 403);
  }
  assert.equal(harness.records.size, 0);
  assert.deepEqual(harness.notifications, []);
});

test('non-administrators cannot edit, publish, or move an opportunity', async (context) => {
  const draft = { ...opportunityTemplate };
  const harness = createHarness(context, { records: [draft] });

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

test('non-administrators cannot modify or republish existing published listings', async (context) => {
  const published = { ...opportunityTemplate, status: 'published' as const };
  const harness = createHarness(context, { records: [published] });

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

test('partial updates preserve omitted requirement arrays', async (context) => {
  const draft = {
    ...opportunityTemplate,
    requirements: ['Agriculture degree'],
    educationRequirements: ['Diploma'],
    eligibilityRequirements: ['South African resident'],
    skillsRequirements: ['Data capture'],
  };
  const harness = createHarness(context, { records: [draft] });

  const response = await harness.request(
    'PATCH',
    'admin',
    adminId,
    `/${opportunityId}`,
    { category: 'Learnership' },
  );
  assert.equal(response.status, 200);
  const body = await response.json() as { opportunity: Opportunity };
  assert.equal(body.opportunity.category, 'Learnership');
  assert.deepEqual(body.opportunity.requirements, draft.requirements);
  assert.deepEqual(body.opportunity.educationRequirements, draft.educationRequirements);
  assert.equal('eligibilityRequirements' in body.opportunity, false);
  assert.deepEqual(
    harness.records.get(opportunityId)?.eligibilityRequirements,
    draft.eligibilityRequirements,
  );
  assert.deepEqual(body.opportunity.skillsRequirements, draft.skillsRequirements);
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
  assert.equal(harness.reminderSyncRequests.length, 1);

  const publishDraft = await harness.request(
    'PATCH',
    'admin',
    adminId,
    `/${opportunityId}`,
    { status: 'published' },
  );
  assert.equal(publishDraft.status, 200);
  assert.deepEqual(harness.notifications, [createdBody.opportunity.id, opportunityId]);
  assert.equal(harness.reminderSyncRequests.length, 2);

  const editPublished = await harness.request(
    'PATCH',
    'admin',
    adminId,
    '/c0a80101-0000-4000-8000-000000000202',
    { title: 'Administrator-reviewed update' },
  );
  assert.equal(editPublished.status, 200);
  assert.deepEqual(harness.notifications, [createdBody.opportunity.id, opportunityId]);
  assert.equal(harness.reminderSyncRequests.length, 2);

  const republish = await harness.request(
    'PATCH',
    'admin',
    adminId,
    '/c0a80101-0000-4000-8000-000000000202',
    { status: 'published' },
  );
  assert.equal(republish.status, 200);
  assert.deepEqual(harness.notifications, [createdBody.opportunity.id, opportunityId]);
  assert.equal(harness.reminderSyncRequests.length, 2);

  const changeClosingDate = await harness.request(
    'PATCH',
    'admin',
    adminId,
    '/c0a80101-0000-4000-8000-000000000202',
    { closingDate: '2099-12-29' },
  );
  assert.equal(changeClosingDate.status, 200);
  assert.equal(harness.reminderSyncRequests.length, 3);
});

test('administrators can manually create a draft, edit, publish, unpublish and archive it', async (context) => {
  const harness = createHarness(context);
  const createDraft = await harness.request(
    'POST',
    'admin',
    adminId,
    '/',
    validInput({ organizationId: undefined }),
  );
  assert.equal(createDraft.status, 201);
  const createdBody = await createDraft.json() as { opportunity: Opportunity };
  assert.equal(createdBody.opportunity.status, 'draft');

  const editDraft = await harness.request(
    'PATCH',
    'admin',
    adminId,
    `/${createdBody.opportunity.id}`,
    { title: 'Administrator-edited opportunity' },
  );
  assert.equal(editDraft.status, 200);
  assert.equal(
    (await editDraft.json() as { opportunity: Opportunity }).opportunity.title,
    'Administrator-edited opportunity',
  );

  const publish = await harness.request(
    'PATCH',
    'admin',
    adminId,
    `/${createdBody.opportunity.id}`,
    { status: 'published' },
  );
  assert.equal(publish.status, 200);
  assert.equal(
    (await publish.json() as { opportunity: Opportunity }).opportunity.status,
    'published',
  );

  const unpublish = await harness.request(
    'PATCH',
    'admin',
    adminId,
    `/${createdBody.opportunity.id}`,
    { status: 'draft' },
  );
  assert.equal(unpublish.status, 200);
  assert.equal(
    (await unpublish.json() as { opportunity: Opportunity }).opportunity.status,
    'draft',
  );

  const archive = await harness.request(
    'PATCH',
    'admin',
    adminId,
    `/${createdBody.opportunity.id}`,
    { status: 'closed' },
  );
  assert.equal(archive.status, 200);
  assert.equal(
    (await archive.json() as { opportunity: Opportunity }).opportunity.status,
    'closed',
  );
  assert.deepEqual(harness.notifications, [createdBody.opportunity.id]);
});
