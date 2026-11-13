import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RequestHandler } from 'express';
import express from 'express';
import test, { type TestContext } from 'node:test';

import {
  AssistedDiscoveryError,
  type AssistedOpportunityExtraction,
} from '../src/services/assisted-opportunity-discovery.js';
import {
  extractAssistedOpportunityFromAuthorizedSource,
} from '../src/services/opportunity-discovery-service.js';
import {
  DiscoveryPermissionError,
  createDiscoveryPermissionSnapshot,
  serializeDiscoveryPermissionNotes,
  withLockedDiscoveryPermission,
} from '../src/services/discovery-permission.js';
import {
  createAdminAssistedDiscoveryRouter,
  type AdminAssistedDiscoveryDependencies,
} from '../src/routes/admin-assisted-discovery.js';
import type { AssistedDiscoveryAuthorization } from '../src/services/opportunity-discovery-service.js';
import type { opportunityDiscoveryCandidates } from '../src/db/schema/index.js';

type Candidate = typeof opportunityDiscoveryCandidates.$inferSelect;

const sourceUrl = 'https://opportunities.example.org/agriculture/internship';
const candidateId = 'c0a80101-0000-4000-8000-000000000010';
const adminId = 'c0a80101-0000-4000-8000-000000000001';
const authorizedSourceId = 'c0a80101-0000-4000-8000-000000000002';
const authorization: AssistedDiscoveryAuthorization = {
  sourceId: authorizedSourceId,
  permissionSnapshot: { fingerprint: 'test-permission-snapshot' },
};
const assistedPermissionSource = {
  baseUrl: sourceUrl,
  sourceType: 'html',
  enabled: true,
  paused: false,
  accessApproved: true,
  termsUrl: 'https://opportunities.example.org/permission',
  permissionExpiresAt: null,
  permissionScope: ['access', 'extraction', 'storage', 'republication', 'attribution', 'polling'],
  accessNotes: serializeDiscoveryPermissionNotes({
    basis: 'written_permission',
    validFrom: '2000-01-01T00:00:00.000Z',
    reviewedBy: 'Test source owner',
    reviewedAt: '2000-01-02T00:00:00.000Z',
    permittedContent: ['Internship'],
  }),
};
const assistedAuthorization: AssistedDiscoveryAuthorization = {
  sourceId: authorizedSourceId,
  permissionSnapshot: createDiscoveryPermissionSnapshot(assistedPermissionSource),
};

function sampleCandidate(status: Candidate['status'] = 'pending_review'): Candidate {
  const now = new Date('2026-11-12T08:00:00.000Z');
  return {
    id: candidateId,
    sourceId: 'c0a80101-0000-4000-8000-000000000002',
    runId: null,
    externalIdentifier: sourceUrl,
    canonicalUrl: sourceUrl,
    sourceUrl,
    advertUrl: sourceUrl,
    title: 'Agricultural Internship',
    description: 'Official opportunity. See the original advertisement for details.',
    category: 'Internship',
    organisation: 'Research Institute',
    location: 'Pretoria',
    requirements: ['Agriculture degree'],
    educationRequirements: ['Agriculture degree'],
    eligibilityRequirements: ['Agriculture degree'],
    skillsRequirements: [],
    openingDate: null,
    closingDate: '2026-12-15',
    fundingBenefits: null,
    applicationInstructions: 'Apply online.',
    officialApplicationUrl: 'https://apply.example.org/internship',
    sourceWithdrawn: false,
    status,
    decisionOutcome: null,
    decisionReasonCodes: [],
    decisionAt: null,
    verificationStatus: 'unverified',
    lastCheckedAt: now,
    reviewNotes: 'Assisted URL extraction is unverified.',
    reviewedBy: null,
    reviewedAt: null,
    opportunityId: null,
    createdAt: now,
    updatedAt: now,
  };
}

function sampleExtraction(): AssistedOpportunityExtraction {
  return {
    candidate: {
      sourceUrl,
      advertUrl: sourceUrl,
      externalIdentifier: sourceUrl,
      title: 'Agricultural Internship',
      description: 'Official opportunity. See the original advertisement for details.',
      category: 'Internship',
      organisation: 'Research Institute',
      location: 'Pretoria',
      requirements: ['Agriculture degree'],
      educationRequirements: ['Agriculture degree'],
      eligibilityRequirements: ['Agriculture degree'],
      skillsRequirements: [],
      openingDate: null,
      closingDate: '2026-12-15',
      fundingBenefits: null,
      applicationInstructions: 'Apply online.',
      sourceWithdrawn: false,
      officialApplicationUrl: 'https://apply.example.org/internship',
      reviewNotes: 'Assisted URL extraction is unverified.',
    },
    missingFields: [],
    warnings: ['Extraction is unverified.'],
  };
}

function createHarness(
  context: TestContext,
  dependencies: AdminAssistedDiscoveryDependencies,
) {
  const authenticate: RequestHandler = (request, response, next) => {
    const roleHeader = request.header('x-test-role');
    if (!roleHeader) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    request.authenticatedUser = {
      id: adminId,
      email: 'admin@example.invalid',
      role: roleHeader === 'admin' ? 'admin' : 'user',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    next();
  };
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(
    '/api/admin/discovery',
    createAdminAssistedDiscoveryRouter(dependencies, authenticate),
  );
  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return listening.then(() => {
    const address = server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}/api/admin/discovery/candidates/from-url`;
  });
}

test('administrator URL submission creates an unpublished candidate for the existing queue', async (context) => {
  const events: string[] = [];
  let recordedSourceId: string | undefined;
  let recordedTitle: string | undefined;
  let recordedAuthorization: AssistedDiscoveryAuthorization | undefined;
  const dependencies: AdminAssistedDiscoveryDependencies = {
    async authorize(url) {
      events.push('authorize');
      assert.equal(url, sourceUrl);
      return authorization;
    },
    async extract(url, authorized) {
      events.push('extract');
      assert.equal(url, sourceUrl);
      assert.deepEqual(authorized, authorization);
      return sampleExtraction();
    },
    async record(authorized, candidate) {
      recordedAuthorization = authorized;
      recordedSourceId = authorized.sourceId;
      recordedTitle = candidate.title ?? undefined;
      return { candidate: sampleCandidate(), duplicate: 'none' };
    },
  };
  const endpoint = await createHarness(context, dependencies);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-role': 'admin' },
    body: JSON.stringify({ url: sourceUrl }),
  });
  const result = await response.json() as {
    candidate: { status: string };
    duplicate: string;
    missingFields: string[];
    message: string;
  };

  assert.equal(response.status, 201);
  assert.equal(result.candidate.status, 'pending_review');
  assert.equal(result.duplicate, 'none');
  assert.deepEqual(result.missingFields, []);
  assert.match(result.message, /Review Queue/);
  assert.deepEqual(events, ['authorize', 'extract']);
  assert.equal(recordedSourceId, authorizedSourceId);
  assert.deepEqual(recordedAuthorization, authorization);
  assert.equal(recordedTitle, 'Agricultural Internship');
});

test('assisted extraction rechecks the permission snapshot before fetching', async () => {
  let fetchCalls = 0;
  await assert.rejects(
    extractAssistedOpportunityFromAuthorizedSource(
      sourceUrl,
      assistedAuthorization,
      {
        async loadSource() {
          return { ...assistedPermissionSource, paused: true };
        },
        async extract() {
          fetchCalls += 1;
          return sampleExtraction();
        },
      },
    ),
    (error: unknown) =>
      error instanceof AssistedDiscoveryError && error.code === 'PERMISSION_REQUIRED',
  );
  assert.equal(fetchCalls, 0);
});

test('assisted extraction fetches only after unchanged permission revalidation', async () => {
  let fetchedUrl: string | undefined;
  await extractAssistedOpportunityFromAuthorizedSource(
    sourceUrl,
    assistedAuthorization,
    {
      async loadSource() {
        return assistedPermissionSource;
      },
      async extract(url) {
        fetchedUrl = url;
        return sampleExtraction();
      },
    },
  );
  assert.equal(fetchedUrl, sourceUrl);
});

test('assisted permission change after extraction prevents candidate persistence', async (context) => {
  let candidateWrites = 0;
  const dependencies: AdminAssistedDiscoveryDependencies = {
    async authorize() { return assistedAuthorization; },
    async extract() { return sampleExtraction(); },
    async record(authorized, candidate) {
      try {
        await withLockedDiscoveryPermission(
          async (verify) => verify({ ...assistedPermissionSource, paused: true }),
          candidate.category,
          async () => { candidateWrites += 1; },
          new Date('2026-11-12T08:00:00.000Z'),
          authorized.permissionSnapshot,
        );
      } catch (error) {
        if (error instanceof DiscoveryPermissionError) {
          throw new AssistedDiscoveryError('PERMISSION_REQUIRED');
        }
        throw error;
      }
      throw new Error('The changed source unexpectedly passed permission revalidation.');
    },
  };
  const endpoint = await createHarness(context, dependencies);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-role': 'admin' },
    body: JSON.stringify({ url: sourceUrl }),
  });

  assert.equal(response.status, 403);
  assert.equal(candidateWrites, 0);
});

test('assisted URL endpoint rejects unauthenticated and non-administrator requests', async (context) => {
  let extractCalls = 0;
  const dependencies: AdminAssistedDiscoveryDependencies = {
    async authorize() { return authorization; },
    async extract() {
      extractCalls += 1;
      return sampleExtraction();
    },
    async record() {
      return { candidate: sampleCandidate(), duplicate: 'none' };
    },
  };
  const endpoint = await createHarness(context, dependencies);
  const unauthenticated = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: sourceUrl }),
  });
  const ordinaryUser = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-role': 'user' },
    body: JSON.stringify({ url: sourceUrl }),
  });

  assert.equal(unauthenticated.status, 401);
  assert.equal(ordinaryUser.status, 403);
  assert.equal(extractCalls, 0);
});

test('duplicate submissions return the existing duplicate status and do not publish', async (context) => {
  const dependencies: AdminAssistedDiscoveryDependencies = {
    async authorize() { return authorization; },
    async extract() {
      return sampleExtraction();
    },
    async record() {
      return { candidate: sampleCandidate('duplicate'), duplicate: 'exact' };
    },
  };
  const endpoint = await createHarness(context, dependencies);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-role': 'admin' },
    body: JSON.stringify({ url: sourceUrl }),
  });
  const result = await response.json() as {
    candidate: { status: string };
    duplicate: string;
  };

  assert.equal(response.status, 200);
  assert.equal(result.candidate.status, 'duplicate');
  assert.equal(result.duplicate, 'exact');
});

test('a blocked or invalid source never creates a discovery candidate', async (context) => {
  let recordCalls = 0;
  const dependencies: AdminAssistedDiscoveryDependencies = {
    async authorize() { return authorization; },
    async extract() {
      throw new AssistedDiscoveryError('ROBOTS_DENIED');
    },
    async record() {
      recordCalls += 1;
      return { candidate: sampleCandidate(), duplicate: 'none' };
    },
  };
  const endpoint = await createHarness(context, dependencies);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-role': 'admin' },
    body: JSON.stringify({ url: sourceUrl }),
  });

  assert.equal(response.status, 403);
  assert.equal(recordCalls, 0);
});

test('assisted network failure does not persist a candidate', async (context) => {
  let recordCalls = 0;
  const dependencies: AdminAssistedDiscoveryDependencies = {
    async authorize() { return authorization; },
    async extract() {
      throw new AssistedDiscoveryError('SOURCE_UNAVAILABLE');
    },
    async record() {
      recordCalls += 1;
      return { candidate: sampleCandidate(), duplicate: 'none' };
    },
  };
  const endpoint = await createHarness(context, dependencies);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-role': 'admin' },
    body: JSON.stringify({ url: sourceUrl }),
  });

  assert.equal(response.status, 502);
  assert.equal(recordCalls, 0);
});

test('assisted URL permission failure stops before extraction', async (context) => {
  let extractCalls = 0;
  const dependencies: AdminAssistedDiscoveryDependencies = {
    async authorize() {
      throw new AssistedDiscoveryError('PERMISSION_REQUIRED');
    },
    async extract() {
      extractCalls += 1;
      return sampleExtraction();
    },
    async record() {
      return { candidate: sampleCandidate(), duplicate: 'none' };
    },
  };
  const endpoint = await createHarness(context, dependencies);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-role': 'admin' },
    body: JSON.stringify({ url: sourceUrl }),
  });
  const result = await response.json() as { error: string };

  assert.equal(response.status, 403);
  assert.match(result.error, /permission/);
  assert.equal(extractCalls, 0);
});

test('assisted URL request body is bounded and validated', async (context) => {
  let extractCalls = 0;
  const dependencies: AdminAssistedDiscoveryDependencies = {
    async authorize() { return authorization; },
    async extract() {
      extractCalls += 1;
      return sampleExtraction();
    },
    async record() {
      return { candidate: sampleCandidate(), duplicate: 'none' };
    },
  };
  const endpoint = await createHarness(context, dependencies);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-role': 'admin' },
    body: JSON.stringify({ url: 'x'.repeat(2_049) }),
  });

  assert.equal(response.status, 400);
  assert.equal(extractCalls, 0);
});
