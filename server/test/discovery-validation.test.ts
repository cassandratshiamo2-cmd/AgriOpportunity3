import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canonicalizeUrl,
  discoveryCandidateEditSchema,
  discoverySourceInputSchema,
  isExpiredIsoDate,
  isValidIsoDate,
  validateCandidateForApproval,
} from '../src/services/discovery-validation.js';
import { normalizeOpportunitySearch } from '../src/db/schema/opportunity-search.js';

test('canonical URLs remove tracking data and normalize host and trailing slash', () => {
  assert.equal(
    canonicalizeUrl('https://EXAMPLE.org/roles/?utm_source=feed&b=2&a=1#apply'),
    'https://example.org/roles?a=1&b=2',
  );
});

test('closing date validation rejects invalid calendar dates and identifies expiry', () => {
  assert.equal(isValidIsoDate('2026-02-28'), true);
  assert.equal(isValidIsoDate('2026-02-30'), false);
  assert.equal(isValidIsoDate('28-02-2026'), false);
  assert.equal(isExpiredIsoDate('2026-06-30', new Date('2026-07-01T00:00:00Z')), true);
  assert.equal(isExpiredIsoDate('2026-07-01', new Date('2026-07-01T00:00:00Z')), false);
});

test('opportunity search normalizes user input into bounded full-text terms', () => {
  assert.equal(
    normalizeOpportunitySearch('  Agricultural  Science & Forestry!!!  '),
    'Agricultural Science Forestry',
  );
  assert.equal(normalizeOpportunitySearch('!!!'), '');
  assert.ok(normalizeOpportunitySearch('a '.repeat(60)).length <= 100);
});

test('source registry input requires HTTPS URLs', () => {
  assert.equal(discoverySourceInputSchema.safeParse({
    name: 'Official Source',
    baseUrl: 'http://example.org/feed',
    sourceType: 'rss',
  }).success, false);
  assert.equal(discoverySourceInputSchema.safeParse({
    name: 'Official Source',
    baseUrl: 'https://example.org/feed',
    sourceType: 'rss',
    enabled: true,
  }).success, true);
});

test('HTML sources are restricted to the configured official page allowlist', () => {
  assert.equal(discoverySourceInputSchema.safeParse({
    name: 'Official NAMC vacancies',
    baseUrl: 'https://www.namc.co.za/careers/advertised-vacancies/',
    sourceType: 'html',
    enabled: false,
  }).success, true);
  assert.equal(discoverySourceInputSchema.safeParse({
    name: 'Unapproved page',
    baseUrl: 'https://www.namc.co.za/other-page/',
    sourceType: 'html',
  }).success, false);
});

test('candidate edits reject insecure application URLs and approval rejects incomplete data', () => {
  assert.equal(discoveryCandidateEditSchema.safeParse({
    officialApplicationUrl: 'http://example.org/apply',
  }).success, false);
  assert.equal(discoveryCandidateEditSchema.safeParse({
    closingDate: '2026-02-30',
  }).success, false);
  const errors = validateCandidateForApproval({
    title: 'Agricultural Internship',
    description: 'A practical agricultural internship programme.',
    category: 'Internship',
    organisation: 'Official Agriculture Institute',
    location: 'Gauteng',
    closingDate: '2026-06-30',
    officialApplicationUrl: 'https://example.org/apply',
    sourceUrl: 'https://example.org/opportunities/internship',
  }, new Date('2026-07-01T00:00:00Z'));
  assert.ok(errors.includes('Expired opportunities cannot be approved.'));
});

test('reviewer candidate edits accept verified advert-detail fields with date validation', () => {
  assert.equal(discoveryCandidateEditSchema.safeParse({
    openingDate: '2026-07-01',
    fundingBenefits: 'Tuition support and stipend',
    applicationInstructions: 'Submit the application online.',
  }).success, true);
  assert.equal(discoveryCandidateEditSchema.safeParse({
    openingDate: '2026-02-30',
  }).success, false);
  assert.equal(discoveryCandidateEditSchema.safeParse({
    fundingBenefits: 'x'.repeat(4_001),
  }).success, false);
});
