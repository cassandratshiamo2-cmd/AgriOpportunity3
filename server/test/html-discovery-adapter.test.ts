import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createAdvertIdentifier,
  discoverHtmlSource,
  DiscoveryAdapterError,
  extractClosingDate,
  extractOfficialAdvertLinks,
  parseAdvertText,
} from '../src/services/html-opportunity-discovery-adapter.js';
import {
  getHtmlDiscoverySource,
  isAllowlistedAdvertUrl,
} from '../src/services/html-discovery-sources.js';
import { isExpiredIsoDate } from '../src/services/discovery-validation.js';

const source = getHtmlDiscoverySource(
  'https://www.namc.co.za/careers/advertised-vacancies/',
);
assert.ok(source);

test('parser keeps only official same-host advert documents', () => {
  const links = extractOfficialAdvertLinks(
    `<main>
      <section>
        <p>Current vacancy. Closing date: 30 November 2099.</p>
        <a href="/uploads/agricultural-technician-advert.pdf">Agricultural Technician vacancy</a>
        <a href="https://outside.example/other-job.pdf">External job advert</a>
      </section>
    </main>`,
    source,
  );
  assert.equal(links.length, 1);
  assert.equal(
    links[0].url,
    'https://www.namc.co.za/uploads/agricultural-technician-advert.pdf',
  );
  assert.equal(extractClosingDate(links[0].context), '2099-11-30');
});

test('document parsing preserves separate source, advert, and application URLs', () => {
  const [link] = extractOfficialAdvertLinks(
    `<main><section><p>Job vacancy. Closing date: 30 November 2099.</p>
      <a href="/uploads/field-technician-advert.pdf">Field Technician vacancy</a>
      <a href="https://namc.simplify.hr/">Apply online</a>
    </section></main>`,
    source,
  );
  const candidate = parseAdvertText(
    source,
    link,
    'Field Technician\nJob vacancy\nClosing date: 30 November 2099\nLocation: Pretoria\nMinimum requirements: Diploma in agriculture',
  );
  assert.equal(candidate.sourceUrl, source.pageUrl);
  assert.equal(candidate.advertUrl, link.url);
  assert.equal(candidate.officialApplicationUrl, 'https://namc.simplify.hr/');
  assert.equal(candidate.closingDate, '2099-11-30');
  assert.equal(candidate.category, 'Job');
  assert.equal(candidate.location, 'Pretoria');
  assert.ok(candidate.requirements.includes('Diploma in agriculture'));
});

test('an unrelated page-wide application portal is not assigned to a listing', () => {
  const [link] = extractOfficialAdvertLinks(
    `<main>
      <section><p>Agricultural job vacancy</p>
        <a href="/uploads/job-advert.pdf">Agricultural Field Officer</a>
      </section>
      <aside><a href="https://outside.example/apply">Apply now</a></aside>
    </main>`,
    source,
  );
  assert.equal(link.applicationUrl, null);
});

test('an application URL printed in the advert is extracted without fetching it', () => {
  const [link] = extractOfficialAdvertLinks(
    `<main><section><p>Agricultural job vacancy</p>
      <a href="/uploads/job-advert.pdf">Agricultural Field Officer</a>
    </section></main>`,
    source,
  );
  const candidate = parseAdvertText(
    source,
    link,
    'Agricultural Field Officer\nTo apply online, visit https://apply.example.org/submit.',
  );
  assert.equal(candidate.officialApplicationUrl, 'https://apply.example.org/submit');
});

test('missing closing dates remain missing and expired dates are identifiable', () => {
  assert.equal(extractClosingDate('Applications are open now.'), null);
  assert.equal(isExpiredIsoDate('2026-10-19', new Date('2026-11-09T00:00:00Z')), true);
  const candidate = parseAdvertText(
    source,
    {
      url: 'https://www.namc.co.za/uploads/advert.pdf',
      label: 'Agricultural Internship',
      context: 'Internship advert',
    },
    'Agricultural Internship\nApply online',
    '<main></main>',
  );
  assert.equal(candidate.closingDate, null);
  assert.equal(candidate.officialApplicationUrl, null);
});

test('canonical advert identifiers deduplicate query tracking variants', () => {
  assert.equal(
    createAdvertIdentifier('https://www.namc.co.za/advert.pdf?utm_source=newsletter'),
    createAdvertIdentifier('https://www.namc.co.za/advert.pdf'),
  );
});

test('advert URL allowlist rejects host changes, credentials, and non-advert files', () => {
  assert.equal(
    isAllowlistedAdvertUrl(source.pageUrl, 'https://outside.example/advert.pdf'),
    false,
  );
  assert.equal(
    isAllowlistedAdvertUrl(source.pageUrl, 'https://user:pass@www.namc.co.za/advert.pdf'),
    false,
  );
  assert.equal(
    isAllowlistedAdvertUrl(source.pageUrl, 'https://www.namc.co.za/advert.html'),
    false,
  );
});

test('a failed source request is surfaced as a safe adapter error', async () => {
  const requests: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
    return new Response('unavailable', {
      status: 503,
      headers: { 'content-type': 'text/html' },
    });
  };
  await assert.rejects(
    discoverHtmlSource(source, fetcher, async () => undefined),
    (error: unknown) =>
      error instanceof DiscoveryAdapterError &&
      error.code === 'SOURCE_HTTP_ERROR' &&
      error.statusCode === 503,
  );
  assert.equal(requests.length, 4);
  assert.ok(requests.every((url) => new URL(url).hostname === 'www.namc.co.za'));
});

test('temporary source failures are retried with bounded attempts', async () => {
  const attempts = new Map<string, number>();
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/robots.txt')) {
      return new Response('User-agent: *\nAllow: /', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    }
    const count = (attempts.get(url) ?? 0) + 1;
    attempts.set(url, count);
    if (count === 1) return new Response('temporarily unavailable', { status: 503 });
    return new Response('<main>No current adverts.</main>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  };
  const pauses: number[] = [];
  const result = await discoverHtmlSource(
    source,
    fetcher,
    async (milliseconds) => { pauses.push(milliseconds); },
  );

  assert.equal(result.candidates.length, 0);
  assert.equal([...attempts.values()][0], 2);
  assert.ok(pauses.includes(1_000));
});

test('a failed advert document is retained as an incomplete review candidate', async () => {
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/robots.txt')) {
      return new Response('User-agent: *\nAllow: /', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    }
    if (url.endsWith('/careers/advertised-vacancies/')) {
      return new Response(
        `<main><section><p>Agricultural job vacancy</p>
          <a href="/uploads/field-officer-advert.pdf">Field Officer vacancy</a>
        </section></main>`,
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }
    return new Response('not available', { status: 503 });
  };
  const result = await discoverHtmlSource(source, fetcher, async () => undefined);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].advertUrl, 'https://www.namc.co.za/uploads/field-officer-advert.pdf');
  assert.equal(result.candidates[0].closingDate, null);
  assert.equal(result.candidates[0].officialApplicationUrl, null);
  assert.deepEqual(result.warnings, ['ADVERT_DOCUMENT_UNAVAILABLE_OR_UNREADABLE']);
});

test('external redirects are rejected without requesting the destination', async () => {
  const requests: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
    return new Response('', {
      status: 302,
      headers: { location: 'https://outside.example/advert.pdf' },
    });
  };
  await assert.rejects(
    discoverHtmlSource(source, fetcher, async () => undefined),
    (error: unknown) =>
      error instanceof DiscoveryAdapterError &&
      error.code === 'SOURCE_REDIRECT_REJECTED',
  );
  assert.equal(requests.length, 2);
});

test('robots.txt exclusions stop page requests', async () => {
  const requests: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    return new Response('User-agent: *\nDisallow: /careers/', {
      status: 200,
      headers: { 'content-type': 'text/plain' },
    });
  };
  await assert.rejects(
    discoverHtmlSource(source, fetcher, async () => undefined),
    (error: unknown) =>
      error instanceof DiscoveryAdapterError &&
      error.code === 'ROBOTS_DENIED',
  );
  assert.equal(requests.length, 1);
});
