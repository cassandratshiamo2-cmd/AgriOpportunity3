import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import test, { type TestContext } from 'node:test';

import { requireRole } from '../src/middleware/require-role.js';
import { assessOpportunityCandidate } from '../src/services/demo-opportunity-assessment.js';
import { canonicalizeUrl, validateCandidateForApproval } from '../src/services/discovery-validation.js';
import { createDiscoveryScheduler } from '../src/services/discovery-scheduler.js';
import { discoverFeedSource } from '../src/services/feed-opportunity-discovery-adapter.js';

type TestCandidate = Awaited<ReturnType<typeof discoverFeedSource>>['candidates'][number] & {
  id: string;
  status: 'pending_review' | 'approved' | 'duplicate' | 'expired';
};
type TestOpportunity = {
  id: string;
  title: string;
  organisation: string;
  category: string;
  location: string;
  closingDate: string;
  officialApplicationUrl: string;
  canonicalUrl: string;
  status: 'draft' | 'published' | 'closed';
  verificationStatus: 'verified';
};

const source = {
  name: 'Isolated discovery demonstration source',
  baseUrl: 'https://test-source.example.invalid/opportunities',
  sourceType: 'api' as const,
  organisation: 'Test Agricultural Organisation',
};
const feedBody = JSON.stringify({
  items: [{
    id: 'demo-opportunity-1',
    title: 'Agricultural Research Internship',
    description: 'A practical research placement in agricultural science.',
    category: 'Internship',
    organisation: 'Test Agricultural Organisation',
    location: 'Pretoria',
    requirements: ['Agriculture qualification or current agricultural studies'],
    openingDate: '2099-01-01',
    closingDate: '2099-12-30',
    fundingBenefits: 'Monthly stipend',
    applicationInstructions: 'Submit the application using the official portal.',
    advertUrl: 'https://test-source.example.invalid/notices/demo-1',
    applicationUrl: 'https://test-source.example.invalid/apply/demo-1',
  }],
});

function createEndToEndHarness(context: TestContext) {
  const candidates = new Map<string, TestCandidate>();
  const opportunities: TestOpportunity[] = [];
  let duplicateCount = 0;
  let runCount = 0;
  const sourceApproval = { enabled: true, accessApproved: true };

  async function runDiscovery(): Promise<void> {
    runCount += 1;
    const result = await discoverFeedSource(source, async () => ({
      statusCode: 200,
      contentType: 'application/json',
      body: feedBody,
    }));

    for (const discovered of result.candidates) {
      const canonicalUrl = canonicalizeUrl(discovered.advertUrl ?? discovered.sourceUrl);
      const existing = [...candidates.values()].find((candidate) =>
        canonicalizeUrl(candidate.advertUrl ?? candidate.sourceUrl) === canonicalUrl,
      );
      if (existing) {
        duplicateCount += 1;
        continue;
      }
      const id = `candidate-${candidates.size + 1}`;
      candidates.set(id, { ...discovered, id, status: 'pending_review' });
    }
  }

  const scheduler = createDiscoveryScheduler(
    60 * 60 * 1_000,
    runDiscovery,
    (error) => assert.fail(`Unexpected scheduler failure: ${String(error)}`),
  );
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    const role = request.header('x-test-role');
    const id = request.header('x-test-user-id');
    if ((role === 'user' || role === 'admin') && id) {
      request.authenticatedUser = {
        id,
        email: `${id}@example.invalid`,
        role,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      };
    }
    next();
  });
  app.post('/candidates/:id/approve', requireRole('admin'), (request, response) => {
    const candidate = candidates.get(request.params.id);
    if (!candidate || candidate.status !== 'pending_review') {
      response.status(404).json({ error: 'Pending candidate not found.' });
      return;
    }
    if (!sourceApproval.enabled || !sourceApproval.accessApproved) {
      response.status(400).json({ error: 'Test source is not approved.' });
      return;
    }
    const validationErrors = validateCandidateForApproval(candidate);
    if (validationErrors.length > 0) {
      response.status(400).json({ error: 'Candidate is invalid.', details: validationErrors });
      return;
    }
    const canonicalUrl = canonicalizeUrl(candidate.advertUrl ?? candidate.sourceUrl);
    if (opportunities.some((opportunity) => opportunity.canonicalUrl === canonicalUrl)) {
      candidate.status = 'duplicate';
      response.status(409).json({ error: 'Duplicate opportunity.' });
      return;
    }
    const opportunity: TestOpportunity = {
      id: `opportunity-${opportunities.length + 1}`,
      title: candidate.title!,
      organisation: candidate.organisation!,
      category: candidate.category!,
      location: candidate.location!,
      closingDate: candidate.closingDate!,
      officialApplicationUrl: candidate.officialApplicationUrl!,
      canonicalUrl,
      status: 'published',
      verificationStatus: 'verified',
    };
    opportunities.push(opportunity);
    candidate.status = 'approved';
    response.status(201).json({ candidate, opportunity });
  });
  app.get('/opportunities', (_request, response) => {
    const today = new Date().toISOString().slice(0, 10);
    const items = opportunities.filter((opportunity) =>
      opportunity.status === 'published' && opportunity.closingDate >= today,
    );
    response.json({ items, total: items.length });
  });

  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(async () => {
    await scheduler.stop();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  });

  const baseUrl = listening.then(() => {
    const address = server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}`;
  });
  const request = async (path: string, role: 'user' | 'admin', method = 'GET') =>
    fetch(`${await baseUrl}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-test-role': role,
        'x-test-user-id': `${role}-reviewer`,
      },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });

  return {
    candidates,
    opportunities,
    request,
    runDiscovery: () => scheduler.runOnce(),
    get duplicateCount() { return duplicateCount; },
    get runCount() { return runCount; },
  };
}

test('isolated discovery-to-Explore harness covers review publication and public filtering', async (context) => {
  const harness = createEndToEndHarness(context);

  assert.equal(await harness.runDiscovery(), true);
  assert.equal(harness.runCount, 1);
  assert.equal(harness.candidates.size, 1);
  const [candidate] = harness.candidates.values();
  assert.ok(candidate);
  assert.equal(candidate.status, 'pending_review');

  assert.equal(await harness.runDiscovery(), true);
  assert.equal(harness.runCount, 2);
  assert.equal(harness.candidates.size, 1);
  assert.equal(harness.duplicateCount, 1);

  const assessment = assessOpportunityCandidate(candidate);
  assert.equal(assessment.label, 'Demo AI Assessment — simulated');
  assert.equal(assessment.recommendation, 'ready_for_human_review');
  assert.equal(assessment.missingFields.length, 0);

  const learnerApproval = await harness.request(
    `/candidates/${candidate.id}/approve`,
    'user',
    'POST',
  );
  assert.equal(learnerApproval.status, 403);
  assert.equal(harness.opportunities.length, 0);

  const administratorApproval = await harness.request(
    `/candidates/${candidate.id}/approve`,
    'admin',
    'POST',
  );
  assert.equal(administratorApproval.status, 201);
  const approved = await administratorApproval.json() as {
    candidate: TestCandidate;
    opportunity: TestOpportunity;
  };
  assert.equal(approved.candidate.status, 'approved');
  assert.equal(approved.opportunity.status, 'published');
  assert.equal(approved.opportunity.verificationStatus, 'verified');
  assert.equal(harness.opportunities.length, 1);

  harness.opportunities.push(
    {
      ...approved.opportunity,
      id: 'expired-opportunity',
      closingDate: '2000-01-01',
      canonicalUrl: 'https://test-source.example.invalid/expired',
    },
    {
      ...approved.opportunity,
      id: 'draft-opportunity',
      status: 'draft',
      canonicalUrl: 'https://test-source.example.invalid/draft',
    },
  );
  const publicResponse = await harness.request('/opportunities', 'user');
  assert.equal(publicResponse.status, 200);
  const publicListings = await publicResponse.json() as {
    items: TestOpportunity[];
    total: number;
  };
  assert.equal(publicListings.total, 1);
  assert.deepEqual(publicListings.items.map(({ id }) => id), ['opportunity-1']);
});
