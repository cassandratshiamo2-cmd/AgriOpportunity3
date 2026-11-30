import assert from 'node:assert/strict';
import test from 'node:test';

import type { opportunityDiscoveryCandidates } from '../src/db/schema/index.js';
import { processAutomaticOpportunity } from '../src/services/automatic-opportunity-publisher.js';
import { shouldOpenGlobalDiscoveryCircuit } from '../src/services/discovery-circuit-breaker.js';
import { decideAutomaticPublication } from '../src/services/discovery-decision.js';
import { serializeDiscoveryPermissionNotes } from '../src/services/discovery-permission.js';

const now = new Date('2026-11-09T12:00:00.000Z');

const candidate: typeof opportunityDiscoveryCandidates.$inferSelect = {
  id: '00000000-0000-4000-8000-000000000001',
  sourceId: '00000000-0000-4000-8000-000000000002',
  runId: null,
  externalIdentifier: 'notice-123',
  canonicalUrl: 'https://agency.example.org/notices/123',
  sourceUrl: 'https://agency.example.org/opportunities',
  advertUrl: 'https://agency.example.org/notices/123',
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
  closingDate: '2026-12-01',
  fundingBenefits: 'Monthly stipend',
  applicationInstructions: 'Apply online using the official application form.',
  officialApplicationUrl: 'https://agency.example.org/apply/123',
  sourceWithdrawn: false,
  status: 'pending_review',
  decisionOutcome: null,
  decisionReasonCodes: [],
  decisionAt: null,
  verificationStatus: 'unverified',
  lastCheckedAt: now,
  reviewNotes: null,
  reviewedBy: null,
  reviewedAt: null,
  opportunityId: null,
  createdAt: now,
  updatedAt: now,
};

const source = {
  id: candidate.sourceId,
  name: 'Agency opportunity feed',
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
    validFrom: '2026-11-08T00:00:00.000Z',
    reviewedBy: 'Test reviewer',
    reviewedAt: '2026-11-08T00:00:00.000Z',
    permittedContent: ['Internship'],
  }),
};

test('complete candidate from a permissioned enabled source is eligible for automatic publication', () => {
  const result = decideAutomaticPublication(candidate, source, { now });
  assert.equal(result.outcome, 'publish');
  assert.deepEqual(result.reasonCodes, []);
  assert.equal(result.candidateId, candidate.id);
  assert.equal(result.sourceIdentity.publisher, source.publisherName);
  assert.ok(result.validationResults.every(({ passed }) => passed));
});

test('unauthorised, paused, or expired-permission sources are rejected', () => {
  for (const invalidSource of [
    { ...source, accessApproved: false },
    { ...source, paused: true },
    { ...source, permissionExpiresAt: new Date('2026-11-09T11:59:59.000Z') },
  ]) {
    const result = decideAutomaticPublication(candidate, invalidSource, { now });
    assert.equal(result.outcome, 'reject');
  }
});

test('missing qualification, location, or application information is held', () => {
  const result = decideAutomaticPublication({
    ...candidate,
    eligibilityRequirements: [],
    requirements: [],
    educationRequirements: [],
    location: null,
    applicationInstructions: null,
  }, source, { now });
  assert.equal(result.outcome, 'hold');
  assert.ok(result.reasonCodes.includes('REQUIREMENTS_CLEAR'));
  assert.ok(result.reasonCodes.includes('LOCATION_PRESENT'));
  assert.ok(result.reasonCodes.includes('APPLICATION_INSTRUCTIONS_CLEAR'));
});

test('expired listings, withdrawn adverts, exact duplicates, and unsafe links are rejected', () => {
  const expired = decideAutomaticPublication({
    ...candidate,
    closingDate: '2026-11-09',
  }, source, { now });
  assert.equal(expired.outcome, 'reject');
  assert.ok(expired.reasonCodes.includes('CLOSING_DATE_FUTURE'));

  const withdrawn = decideAutomaticPublication({
    ...candidate,
    sourceWithdrawn: true,
  }, source, { now });
  assert.equal(withdrawn.outcome, 'reject');
  assert.ok(withdrawn.reasonCodes.includes('SOURCE_WITHDRAWN'));

  const duplicate = decideAutomaticPublication(candidate, source, {
    now,
    duplicate: 'exact',
  });
  assert.equal(duplicate.outcome, 'reject');
  assert.ok(duplicate.reasonCodes.includes('DUPLICATE_CHECK'));

  const possibleDuplicate = decideAutomaticPublication(candidate, source, {
    now,
    duplicate: 'possible',
  });
  assert.equal(possibleDuplicate.outcome, 'hold');
  assert.ok(possibleDuplicate.reasonCodes.includes('POSSIBLE_DUPLICATE'));

  const unsafe = decideAutomaticPublication({
    ...candidate,
    officialApplicationUrl: 'https://127.0.0.1/apply',
  }, source, { now });
  assert.equal(unsafe.outcome, 'reject');
  assert.ok(unsafe.reasonCodes.includes('APPLICATION_URL_SAFE'));
});

test('complete discovered candidates remain unpublished until administrator approval', async () => {
  const applied: string[] = [];
  const result = await processAutomaticOpportunity(candidate, source, {
    async apply(decision) {
      applied.push(decision.outcome);
      return 'applied';
    },
  }, { now });
  assert.equal(result.outcome, 'hold');
  assert.ok(result.reasonCodes.includes('ADMIN_REVIEW_REQUIRED'));
  assert.deepEqual(applied, ['hold']);
});

test('automatic discovery never enters the publication race path', async () => {
  const applied: string[] = [];
  const result = await processAutomaticOpportunity(candidate, source, {
    async apply(decision) {
      applied.push(decision.outcome);
      return decision.outcome === 'publish' ? 'duplicate' : 'applied';
    },
  }, { now });
  assert.equal(result.outcome, 'hold');
  assert.deepEqual(applied, ['hold']);
});

test('global circuit breaker opens only after consecutive recent failures', () => {
  assert.equal(shouldOpenGlobalDiscoveryCircuit(['failed', 'failed', 'failed']), true);
  assert.equal(shouldOpenGlobalDiscoveryCircuit(['failed', 'completed', 'failed']), false);
  assert.equal(shouldOpenGlobalDiscoveryCircuit(['failed', 'failed']), false);
});
