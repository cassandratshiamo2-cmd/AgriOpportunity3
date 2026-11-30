import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import type { RequestHandler } from 'express';
import express from 'express';
import test, { type TestContext } from 'node:test';

import {
  canDeleteOpportunity,
  createAdminOpportunityRouter,
} from '../src/routes/admin-opportunities.js';
import type {
  AdminOpportunityListStore,
  DeleteOpportunityResult,
} from '../src/routes/admin-opportunities.js';
import { opportunities } from '../src/db/schema/opportunities.js';
import apiApp from '../src/app.js';

type Opportunity = typeof opportunities.$inferSelect;

const sampleOpportunity = (id: string, status: Opportunity['status']): Opportunity => ({
  id,
  title: `Opportunity ${status}`,
  description: 'Agricultural opportunity details.',
  category: 'Internship',
  organisation: 'Test Organisation',
  organizationId: null,
  requirements: [],
  educationRequirements: [],
  eligibilityRequirements: [],
  skillsRequirements: [],
  location: 'Pretoria',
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
  status,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-02T00:00:00.000Z'),
});

function createStore(
  list: AdminOpportunityListStore['list'],
  deleteOpportunity: AdminOpportunityListStore['deleteOpportunity'] = async () => ({ status: 'not_found' }),
): AdminOpportunityListStore {
  return { list, deleteOpportunity };
}

function createHarness(context: TestContext, store: AdminOpportunityListStore) {
  const authenticate: RequestHandler = (request, response, next) => {
    const role = request.header('x-test-role');
    if (role !== 'admin' && role !== 'user') {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    request.authenticatedUser = {
      id: 'c0a80101-0000-4000-8000-000000000001',
      email: 'test@example.invalid',
      role,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    next();
  };
  const app = express();
  app.use('/api/admin/opportunities', createAdminOpportunityRouter(store, authenticate));
  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => error ? rejectClose(error) : resolveClose());
  }));
  return listening.then(() => {
    const address = server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}/api/admin/opportunities`;
  });
}

test('admin opportunity list includes draft, published and archived records', async (context) => {
  const expected = [
    sampleOpportunity('c0a80101-0000-4000-8000-000000000001', 'draft'),
    sampleOpportunity('c0a80101-0000-4000-8000-000000000002', 'published'),
    sampleOpportunity('c0a80101-0000-4000-8000-000000000003', 'closed'),
  ];
  const calls: unknown[][] = [];
  const store = createStore(async (...args) => {
      calls.push(args);
      return { items: expected, total: expected.length };
    });
  const endpoint = await createHarness(context, store);
  const response = await fetch(`${endpoint}?page=1&pageSize=10`, {
    headers: { 'x-test-role': 'admin' },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    items: expected.map((opportunity) => {
      const { eligibilityRequirements, ...publicOpportunity } = opportunity;
      void eligibilityRequirements;
      return {
        ...publicOpportunity,
        createdAt: opportunity.createdAt.toISOString(),
        updatedAt: opportunity.updatedAt.toISOString(),
      };
    }),
    total: expected.length,
    page: 1,
    pageSize: 10,
  });
  assert.deepEqual(calls, [[undefined, 1, 10, undefined]]);
});

test('admin opportunity list applies a bounded search term', async (context) => {
  const calls: unknown[][] = [];
  const endpoint = await createHarness(context, createStore(async (...args) => {
      calls.push(args);
      return { items: [], total: 0 };
    }));
  const response = await fetch(`${endpoint}?search=  farm%20intern  `, {
    headers: { 'x-test-role': 'admin' },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(calls, [[undefined, 1, 100, 'farm intern']]);
});

test('ordinary authenticated users cannot access the admin opportunity list', async (context) => {
  let listCalled = false;
  const store = createStore(async () => {
      listCalled = true;
      return { items: [], total: 0 };
    });
  const endpoint = await createHarness(context, store);
  const response = await fetch(endpoint, { headers: { 'x-test-role': 'user' } });

  assert.equal(response.status, 403);
  assert.equal(listCalled, false);
});

test('admin opportunity list rejects invalid filters', async (context) => {
  const endpoint = await createHarness(context, createStore(async () => {
      return { items: [], total: 0 };
    }));
  const response = await fetch(`${endpoint}?status=archived`, {
    headers: { 'x-test-role': 'admin' },
  });

  assert.equal(response.status, 400);
});

test('admin opportunity list rejects search terms over the supported limit', async (context) => {
  const endpoint = await createHarness(context, createStore(async () => {
      return { items: [], total: 0 };
    }));
  const response = await fetch(`${endpoint}?search=${'x'.repeat(101)}`, {
    headers: { 'x-test-role': 'admin' },
  });

  assert.equal(response.status, 400);
});

test('only administrators can delete eligible opportunities', async (context) => {
  let deleteCalled = false;
  const endpoint = await createHarness(context, createStore(
    async () => ({ items: [], total: 0 }),
    async () => {
      deleteCalled = true;
      return { status: 'deleted' };
    },
  ));

  const anonymousResponse = await fetch(
    `${endpoint}/c0a80101-0000-4000-8000-000000000001`,
    { method: 'DELETE' },
  );
  const learnerResponse = await fetch(
    `${endpoint}/c0a80101-0000-4000-8000-000000000001`,
    { method: 'DELETE', headers: { 'x-test-role': 'user' } },
  );

  assert.equal(anonymousResponse.status, 401);
  assert.equal(learnerResponse.status, 403);
  assert.equal(deleteCalled, false);
});

test('the application mounts the protected DELETE path under /api/admin/opportunities', async (context) => {
  const server = createServer(apiApp);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => error ? rejectClose(error) : resolveClose());
  }));
  await listening;
  const address = server.address() as AddressInfo;
  const response = await fetch(
    `http://127.0.0.1:${address.port}/api/admin/opportunities/5c8f4339-3c08-4580-8bb6-9dd64eceb2f8`,
    { method: 'DELETE' },
  );

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Authentication required.' });
});

test('the application does not expose discovery routes', async (context) => {
  const server = createServer(apiApp);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => error ? rejectClose(error) : resolveClose());
  }));
  await listening;
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}/api/admin/discovery`;
  const candidateId = 'c0a80101-0000-4000-8000-000000000001';
  const sourceId = 'c0a80101-0000-4000-8000-000000000002';
  const responses = await Promise.all([
    fetch(`${baseUrl}/sources`),
    fetch(`${baseUrl}/sources`, { method: 'POST' }),
    fetch(`${baseUrl}/sources/${sourceId}`, { method: 'PATCH' }),
    fetch(`${baseUrl}/candidates`),
    fetch(`${baseUrl}/candidates/${candidateId}`, { method: 'PATCH' }),
    fetch(`${baseUrl}/candidates/${candidateId}/request-changes`, { method: 'POST' }),
    fetch(`${baseUrl}/candidates/${candidateId}/approve`, { method: 'POST' }),
    fetch(`${baseUrl}/candidates/${candidateId}/reject`, { method: 'POST' }),
    fetch(`${baseUrl}/runs`),
    fetch(`${baseUrl}/runs`, { method: 'POST' }),
    fetch(`${baseUrl}/candidates/from-url`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.invalid/opportunity' }),
    }),
  ]);

  assert.deepEqual(responses.map(({ status }) => status), Array(11).fill(404));
});

test('server startup does not bootstrap or schedule discovery', async () => {
  const serverSource = await readFile(
    new URL('../src/server.ts', import.meta.url),
    'utf8',
  );

  assert.doesNotMatch(serverSource, /DiscoveryScheduler|ScheduledDiscoveryRun|DiscoverySources/);
});

test('draft and archived statuses are eligible, but published is not', () => {
  assert.equal(canDeleteOpportunity('draft'), true);
  assert.equal(canDeleteOpportunity('closed'), true);
  assert.equal(canDeleteOpportunity('published'), false);
});

test('rejects deletion when the opportunity is published', async (context) => {
  let receivedId: string | null = null;
  const endpoint = await createHarness(context, createStore(
    async () => ({ items: [], total: 0 }),
    async (id) => {
      receivedId = id;
      return { status: 'not_deletable' };
    },
  ));
  const id = 'c0a80101-0000-4000-8000-000000000001';
  const response = await fetch(`${endpoint}/${id}`, {
    method: 'DELETE',
    headers: { 'x-test-role': 'admin' },
  });

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Only draft or archived opportunities/);
  assert.equal(receivedId, id);
});

test('explains and blocks deletion when dependent records exist', async (context) => {
  const dependentRecords = {
    applications: 2,
    savedOpportunities: 3,
    notifications: 1,
    discoveryCandidates: 0,
  };
  const endpoint = await createHarness(context, createStore(
    async () => ({ items: [], total: 0 }),
    async () => ({ status: 'dependent_records', dependentRecords }),
  ));
  const response = await fetch(
    `${endpoint}/c0a80101-0000-4000-8000-000000000001`,
    { method: 'DELETE', headers: { 'x-test-role': 'admin' } },
  );

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: 'Cannot permanently delete this opportunity because it has related 2 applications, 3 saved opportunity records, 1 notification.',
    dependentRecords,
  });
});

test('draft and archived deletion succeeds when the store finds no dependencies', async (context) => {
  const receivedIds: string[] = [];
  const opportunityStatuses = new Map([
    ['c0a80101-0000-4000-8000-000000000001', 'draft'],
    ['c0a80101-0000-4000-8000-000000000002', 'closed'],
  ] as const);
  const endpoint = await createHarness(context, createStore(
    async () => ({ items: [], total: 0 }),
    async (id): Promise<DeleteOpportunityResult> => {
      const currentStatus = opportunityStatuses.get(id);
      assert.ok(currentStatus);
      assert.equal(canDeleteOpportunity(currentStatus), true);
      receivedIds.push(id);
      return { status: 'deleted' };
    },
  ));
  const ids = [
    'c0a80101-0000-4000-8000-000000000001',
    'c0a80101-0000-4000-8000-000000000002',
  ];
  for (const id of ids) {
    const response = await fetch(`${endpoint}/${id}`, {
      method: 'DELETE',
      headers: { 'x-test-role': 'admin' },
    });
    assert.equal(response.status, 204);
    assert.equal(await response.text(), '');
  }
  assert.deepEqual(receivedIds, ids);
});
