import assert from 'node:assert/strict';
import test from 'node:test';

import type { opportunityDiscoveryCandidates } from '../src/db/schema/index.js';
import {
  getAutomaticPublicationErrors,
} from '../src/services/discovery-publishing.js';
import { serializeDiscoveryPermissionNotes } from '../src/services/discovery-permission.js';
import { newMatchNotificationDedupeKey } from '../src/services/notification-service.js';

const candidate: typeof opportunityDiscoveryCandidates.$inferSelect = {
  id: '00000000-0000-4000-8000-000000000001',
  sourceId: '00000000-0000-4000-8000-000000000002',
  runId: null,
  externalIdentifier: 'https://www.namc.co.za/uploads/internship-advert.pdf',
  canonicalUrl: 'https://www.namc.co.za/uploads/internship-advert.pdf',
  sourceUrl: 'https://www.namc.co.za/careers/advertised-vacancies/',
  advertUrl: 'https://www.namc.co.za/uploads/internship-advert.pdf',
  title: 'Agricultural Internship',
  description: 'A practical internship opportunity in agricultural science.',
  category: 'Internship',
  organisation: 'National Agricultural Marketing Council',
  location: 'Pretoria',
  requirements: ['Agricultural diploma required'],
  educationRequirements: [],
  eligibilityRequirements: ['Agricultural diploma required'],
  skillsRequirements: [],
  closingDate: '2099-12-31',
  officialApplicationUrl: 'https://www.namc.co.za/apply/internship',
  status: 'pending_review',
  verificationStatus: 'unverified',
  lastCheckedAt: new Date('2026-11-09T00:00:00Z'),
  reviewNotes: null,
  reviewedBy: null,
  reviewedAt: null,
  opportunityId: null,
  createdAt: new Date('2026-11-09T00:00:00Z'),
  updatedAt: new Date('2026-11-09T00:00:00Z'),
};

const source = {
  name: 'NAMC advertised vacancies',
  baseUrl: 'https://www.namc.co.za/careers/advertised-vacancies/',
  sourceType: 'html',
  enabled: true,
  paused: false,
  accessApproved: true,
  termsUrl: 'https://www.namc.co.za/reuse-terms',
  permissionExpiresAt: null,
  permissionScope: ['access', 'extraction', 'storage', 'republication', 'attribution', 'polling'],
  accessNotes: serializeDiscoveryPermissionNotes({
    basis: 'written_permission',
    validFrom: '2026-11-08T00:00:00.000Z',
    reviewedBy: 'Test reviewer',
    reviewedAt: '2026-11-08T00:00:00.000Z',
    permittedContent: ['Internship'],
  }),
} as const;

test('automatic publication requires approved source and complete current official advert details', () => {
  assert.deepEqual(
    getAutomaticPublicationErrors(candidate, source, new Date('2026-11-09T12:00:00Z')),
    [],
  );
});

test('incomplete, expired, insecure-link, and unapproved-source records stay unpublished', () => {
  const errors = getAutomaticPublicationErrors({
    ...candidate,
    location: null,
    requirements: [],
    educationRequirements: [],
    eligibilityRequirements: [],
    closingDate: '2026-11-08',
    officialApplicationUrl: 'http://www.namc.co.za/apply',
  }, { ...source, accessApproved: false }, new Date('2026-11-09T12:00:00Z'));

  assert.ok(errors.some((error) => error.includes('not approved')));
  assert.ok(errors.some((error) => error.includes('location')));
  assert.ok(errors.some((error) => error.includes('requirements')));
  assert.ok(errors.some((error) => error.includes('Expired')));
  assert.ok(errors.some((error) => error.includes('HTTPS application URL')));
});

test('a candidate without a closing date remains unpublished for review', () => {
  const errors = getAutomaticPublicationErrors({
    ...candidate,
    closingDate: null,
  }, source, new Date('2026-11-09T12:00:00Z'));

  assert.ok(errors.includes('A valid closing date is required.'));
});

test('a closing date today does not meet the automatic publication future-date rule', () => {
  const errors = getAutomaticPublicationErrors({
    ...candidate,
    closingDate: '2026-11-09',
  }, source, new Date('2026-11-09T12:00:00Z'));

  assert.ok(errors.includes('Closing date must be in the future.'));
});

test('match notification dedupe keys are stable per opportunity', () => {
  const first = newMatchNotificationDedupeKey(candidate.id);
  const second = newMatchNotificationDedupeKey(candidate.id);

  assert.equal(first, second);
  assert.equal(first, `new-match:${candidate.id}`);
});
