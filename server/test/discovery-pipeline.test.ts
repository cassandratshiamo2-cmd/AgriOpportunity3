import assert from 'node:assert/strict';
import test from 'node:test';

import type { opportunityDiscoveryCandidates } from '../src/db/schema/index.js';
import {
  createAdvertIdentifier,
  discoverHtmlSource,
  extractOfficialAdvertLinks,
  parseAdvertText,
} from '../src/services/html-opportunity-discovery-adapter.js';
import { getHtmlDiscoverySource } from '../src/services/html-discovery-sources.js';
import { getAutomaticPublicationErrors } from '../src/services/discovery-publishing.js';
import { serializeDiscoveryPermissionNotes } from '../src/services/discovery-permission.js';

const source = getHtmlDiscoverySource(
  'https://www.namc.co.za/careers/advertised-vacancies/',
);
assert.ok(source);

const sourcePage = `<main><section>
  <p>Current agricultural internship vacancy. Closing date: 30 November 2099.
  Location: Pretoria.</p>
  <a href="/uploads/agricultural-internship-advert.pdf">Agricultural Internship</a>
  <a href="/uploads/agricultural-internship-advert.pdf?utm_source=notice">Agricultural Internship</a>
  <a href="https://apply.namc.example/apply">Apply online</a>
</section></main>`;

function makeCandidate(
  overrides: Partial<typeof opportunityDiscoveryCandidates.$inferSelect> = {},
): typeof opportunityDiscoveryCandidates.$inferSelect {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    sourceId: '00000000-0000-4000-8000-000000000002',
    runId: null,
    externalIdentifier: 'https://www.namc.co.za/uploads/agricultural-internship-advert.pdf',
    canonicalUrl: 'https://www.namc.co.za/uploads/agricultural-internship-advert.pdf',
    sourceUrl: source.pageUrl,
    advertUrl: 'https://www.namc.co.za/uploads/agricultural-internship-advert.pdf',
    title: 'Agricultural Internship',
    description: 'Practical experience in agricultural field research.',
    category: 'Internship',
    organisation: source.organisation,
    location: 'Pretoria',
    requirements: ['Agricultural diploma required'],
    educationRequirements: [],
    eligibilityRequirements: ['Agricultural diploma required'],
    skillsRequirements: [],
    closingDate: '2099-11-30',
    officialApplicationUrl: 'https://apply.namc.example/apply',
    status: 'pending_review',
    verificationStatus: 'unverified',
    lastCheckedAt: new Date('2026-11-09T00:00:00.000Z'),
    reviewNotes: null,
    reviewedBy: null,
    reviewedAt: null,
    opportunityId: null,
    createdAt: new Date('2026-11-09T00:00:00.000Z'),
    updatedAt: new Date('2026-11-09T00:00:00.000Z'),
    ...overrides,
  };
}

const approvedSource = {
  name: source.name,
  baseUrl: source.pageUrl,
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

test('mocked source response parses one canonical advert and keeps failures review-only', async () => {
  const requestedUrls: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    requestedUrls.push(url);
    if (url.endsWith('/robots.txt')) {
      return new Response('User-agent: *\nAllow: /', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    }
    if (url === source.pageUrl) {
      return new Response(sourcePage, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    return new Response('temporarily unavailable', { status: 503 });
  };

  const result = await discoverHtmlSource(
    source,
    fetcher,
    async () => undefined,
  );

  assert.equal(result.candidates.length, 1);
  assert.equal(
    result.candidates[0].sourceUrl,
    'https://www.namc.co.za/careers/advertised-vacancies/',
  );
  assert.equal(
    createAdvertIdentifier(result.candidates[0].advertUrl),
    'https://www.namc.co.za/uploads/agricultural-internship-advert.pdf',
  );
  assert.equal(result.candidates[0].closingDate, '2099-11-30');
  assert.equal(
    result.candidates[0].officialApplicationUrl,
    'https://apply.namc.example/apply',
  );
  assert.deepEqual(result.warnings, ['ADVERT_DOCUMENT_UNAVAILABLE_OR_UNREADABLE']);
  assert.ok(requestedUrls.every((url) =>
    new URL(url).hostname === 'www.namc.co.za'));

  const reviewCandidate = makeCandidate({
    description: result.candidates[0].description,
    title: result.candidates[0].title,
    category: result.candidates[0].category,
    location: result.candidates[0].location,
    requirements: result.candidates[0].requirements,
    eligibilityRequirements: result.candidates[0].eligibilityRequirements,
  });
  assert.ok(
    getAutomaticPublicationErrors(
      reviewCandidate,
      approvedSource,
      new Date('2026-11-09T12:00:00.000Z'),
    ).length > 0,
    'unreadable/incomplete mock adverts must not pass automatic publication checks',
  );
});

test('parsed test advert passes complete-future-date and HTTPS publication eligibility checks', () => {
  const [link] = extractOfficialAdvertLinks(sourcePage, source);
  assert.ok(link);
  const parsed = parseAdvertText(
    source,
    link,
    'Agricultural Internship\n' +
      'Closing date: 30 November 2099\n' +
      'Location: Pretoria\n' +
      'Minimum requirements:\nAgricultural diploma required\n' +
      'To apply online, visit https://apply.namc.example/apply',
  );

  const candidate = makeCandidate({
    sourceUrl: parsed.sourceUrl,
    advertUrl: parsed.advertUrl,
    externalIdentifier: parsed.externalIdentifier,
    canonicalUrl: parsed.externalIdentifier,
    title: parsed.title,
    description: parsed.description,
    category: parsed.category,
    organisation: parsed.organisation,
    location: parsed.location,
    requirements: parsed.requirements,
    eligibilityRequirements: parsed.eligibilityRequirements,
    closingDate: parsed.closingDate,
    officialApplicationUrl: parsed.officialApplicationUrl,
  });

  assert.equal(parsed.closingDate, '2099-11-30');
  assert.equal(parsed.officialApplicationUrl, 'https://apply.namc.example/apply');
  assert.deepEqual(
    getAutomaticPublicationErrors(
      candidate,
      approvedSource,
      new Date('2026-11-09T12:00:00.000Z'),
    ),
    [],
  );
});

test('HTML parser extracts opening dates, stated benefits, and application instructions', () => {
  const [link] = extractOfficialAdvertLinks(sourcePage, source);
  assert.ok(link);
  const parsed = parseAdvertText(
    source,
    link,
    'Agricultural Internship\n' +
      'Opening date: 1 January 2099\n' +
      'Funding benefits: Monthly stipend and travel allowance\n' +
      'How to apply:\nSubmit the completed online form.\n' +
      'Closing date: 30 November 2099',
  );
  assert.equal(parsed.openingDate, '2099-01-01');
  assert.equal(parsed.fundingBenefits, 'Monthly stipend and travel allowance');
  assert.equal(parsed.applicationInstructions, 'Submit the completed online form.');
});

test('expired, missing-date, and non-HTTPS links fail publication checks', () => {
  const today = new Date('2026-11-09T12:00:00.000Z');
  const expiredErrors = getAutomaticPublicationErrors(
    makeCandidate({ closingDate: '2026-11-08' }),
    approvedSource,
    today,
  );
  const missingDateErrors = getAutomaticPublicationErrors(
    makeCandidate({ closingDate: null }),
    approvedSource,
    today,
  );
  const insecureUrlErrors = getAutomaticPublicationErrors(
    makeCandidate({ officialApplicationUrl: 'http://apply.namc.example/apply' }),
    approvedSource,
    today,
  );

  assert.ok(expiredErrors.some((error) => error.includes('Expired')));
  assert.ok(missingDateErrors.some((error) => error.includes('closing date')));
  assert.ok(insecureUrlErrors.some((error) => error.includes('HTTPS application URL')));
});

test('candidate parsing deduplicates canonical advert URL variants without database access', () => {
  const links = extractOfficialAdvertLinks(sourcePage, source);
  assert.equal(links.length, 1);
  assert.equal(
    createAdvertIdentifier(links[0].url),
    'https://www.namc.co.za/uploads/agricultural-internship-advert.pdf',
  );
});
