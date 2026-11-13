import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AssistedDiscoveryError,
  extractAssistedOpportunityFromUrl,
  fetchAssistedOpportunityPage,
  isPublicIpv4Address,
  validateAssistedDiscoveryUrl,
  type AssistedDiscoveryNetwork,
  type SafePageResponse,
} from '../src/services/assisted-opportunity-discovery.js';

const sourceUrl = 'https://opportunities.example.org/agriculture/internship';
const publicAddress = { address: '93.184.216.34', family: 4 };

function response(
  statusCode: number,
  contentType = '',
  body = '',
  location?: string,
): SafePageResponse {
  return {
    statusCode,
    headers: {
      'content-type': contentType,
      location,
    },
    body: Buffer.from(body),
  };
}

function networkForPage(
  pageResponse: SafePageResponse,
  robotsResponse = response(404),
  overrides: Partial<AssistedDiscoveryNetwork> = {},
): AssistedDiscoveryNetwork {
  return {
    resolve: async () => [publicAddress],
    request: async (url) => url.pathname === '/robots.txt' ? robotsResponse : pageResponse,
    pause: async () => undefined,
    ...overrides,
  };
}

test('assisted URL validation rejects unsafe protocols, hosts, credentials, and ports', () => {
  for (const url of [
    'http://example.org/opportunity',
    'file:///etc/passwd',
    'https://localhost/opportunity',
    'https://service.internal/opportunity',
    'https://127.0.0.1/opportunity',
    'https://169.254.169.254/latest/meta-data',
    'https://user:password@example.org/opportunity',
    'https://example.org:8443/opportunity',
  ]) {
    assert.throws(
      () => validateAssistedDiscoveryUrl(url),
      AssistedDiscoveryError,
      url,
    );
  }
  assert.equal(
    validateAssistedDiscoveryUrl('https://opportunities.example.org/opening#section').hash,
    '',
  );
});

test('public IPv4 check rejects special-use and private ranges', () => {
  assert.equal(isPublicIpv4Address('93.184.216.34'), true);
  for (const address of [
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.1.1',
    '172.20.1.1',
    '192.168.1.1',
    '198.18.0.1',
    '203.0.113.1',
    '224.0.0.1',
    '255.255.255.255',
  ]) {
    assert.equal(isPublicIpv4Address(address), false, address);
  }
});

test('page fetch pins the request to a validated public DNS address and respects robots rules', async () => {
  const requests: Array<{ url: string; address: string }> = [];
  const network: AssistedDiscoveryNetwork = {
    resolve: async () => [publicAddress],
    request: async (url, address) => {
      requests.push({ url: url.toString(), address });
      return url.pathname === '/robots.txt'
        ? response(200, 'text/plain', 'User-agent: *\nDisallow: /private')
        : response(200, 'text/html', '<html><body>Internship</body></html>');
    },
    pause: async () => undefined,
  };
  const page = await fetchAssistedOpportunityPage(sourceUrl, network);

  assert.equal(page.finalUrl, sourceUrl);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(({ address }) => address === publicAddress.address));
});

test('page fetch rejects a private DNS answer before making an HTTPS request', async () => {
  let requests = 0;
  await assert.rejects(
    fetchAssistedOpportunityPage(sourceUrl, {
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
      request: async () => {
        requests += 1;
        return response(200, 'text/html');
      },
    }),
    (error: unknown) =>
      error instanceof AssistedDiscoveryError && error.code === 'UNSAFE_DESTINATION',
  );
  assert.equal(requests, 0);
});

test('redirects to private or different hosts are rejected without requesting the destination', async () => {
  for (const location of [
    'https://127.0.0.1/admin',
    'https://other.example.org/opportunity',
  ]) {
    const requested: string[] = [];
    await assert.rejects(
      fetchAssistedOpportunityPage(sourceUrl, {
        resolve: async () => [publicAddress],
        request: async (url) => {
          requested.push(url.toString());
          return url.pathname === '/robots.txt'
            ? response(404)
            : response(302, '', '', location);
        },
      }),
      (error: unknown) =>
        error instanceof AssistedDiscoveryError && error.code === 'REDIRECT_REJECTED',
    );
    assert.deepEqual(requested, [
      'https://opportunities.example.org/robots.txt',
      sourceUrl,
    ]);
  }
});

test('robots denial prevents fetching the opportunity page', async () => {
  const requested: string[] = [];
  await assert.rejects(
    fetchAssistedOpportunityPage(sourceUrl, {
      resolve: async () => [publicAddress],
      request: async (url) => {
        requested.push(url.toString());
        return response(200, 'text/plain', 'User-agent: *\nDisallow: /');
      },
    }),
    (error: unknown) =>
      error instanceof AssistedDiscoveryError && error.code === 'ROBOTS_DENIED',
  );
  assert.deepEqual(requested, ['https://opportunities.example.org/robots.txt']);
});

test('structured opportunity extraction keeps factual metadata and a short description', async () => {
  const html = `<html><head>
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "JobPosting",
        "title": "Agricultural Internship - Crop Research",
        "datePosted": "2026-10-01",
        "validThrough": "2026-12-15T23:59:59Z",
        "hiringOrganization": { "@type": "Organization", "name": "Research Institute" },
        "jobLocation": { "@type": "Place", "address": {
          "addressLocality": "Pretoria", "addressRegion": "Gauteng"
        }},
        "qualifications": "Agriculture or crop science degree",
        "skills": ["Field research"]
      }
    </script>
  </head><body>
    <h1>Agricultural Internship - Crop Research</h1>
    <p>Minimum requirements:</p>
    <ul><li>Degree in agriculture or crop science</li></ul>
    <h2>How to apply</h2><p>Apply online before the closing date.</p>
    <a href="https://apply.example.org/internship">Apply online</a>
  </body></html>`;
  const extraction = await extractAssistedOpportunityFromUrl(
    sourceUrl,
    networkForPage(response(200, 'text/html; charset=utf-8', html)),
  );

  assert.equal(extraction.candidate.title, 'Agricultural Internship - Crop Research');
  assert.equal(extraction.candidate.organisation, 'Research Institute');
  assert.equal(extraction.candidate.category, 'Internship');
  assert.equal(extraction.candidate.location, 'Pretoria, Gauteng');
  assert.equal(extraction.candidate.openingDate, '2026-10-01');
  assert.equal(extraction.candidate.closingDate, '2026-12-15');
  assert.equal(
    extraction.candidate.officialApplicationUrl,
    'https://apply.example.org/internship',
  );
  assert.match(extraction.candidate.description ?? '', /original advertisement/);
  assert.doesNotMatch(extraction.candidate.description ?? '', /Field research/);
  assert.match(extraction.candidate.requirements.join(' '), /crop science/i);
  assert.match(extraction.candidate.applicationInstructions ?? '', /Apply online/i);
  assert.equal(extraction.candidate.sourceUrl, sourceUrl);
  assert.equal(extraction.candidate.advertUrl, sourceUrl);
  assert.ok(extraction.warnings.some((warning) => /unverified/i.test(warning)));
});

test('incomplete opportunity pages expose missing fields instead of inventing details', async () => {
  const html = '<html><body><h1>Agricultural Internship</h1><p>Apply for an internship.</p></body></html>';
  const extraction = await extractAssistedOpportunityFromUrl(
    sourceUrl,
    networkForPage(response(200, 'text/html', html)),
  );

  assert.equal(extraction.candidate.organisation, null);
  assert.equal(extraction.candidate.closingDate, null);
  assert.equal(extraction.candidate.officialApplicationUrl, null);
  assert.ok(extraction.missingFields.includes('organisation'));
  assert.ok(extraction.missingFields.includes('closing date'));
  assert.ok(extraction.missingFields.includes('official application URL'));
});

test('application links resolving to private addresses are omitted and flagged', async () => {
  const html = `<html><head>
    <script type="application/ld+json">
      {"@type":"JobPosting","title":"Agricultural Internship",
       "hiringOrganization":{"@type":"Organization","name":"Research Institute"}}
    </script>
  </head><body>
    <h1>Agricultural Internship</h1>
    <p>How to apply: Apply online through the official portal.</p>
    <a href="https://apply.example.org/internship">Apply online</a>
  </body></html>`;
  const extraction = await extractAssistedOpportunityFromUrl(
    sourceUrl,
    networkForPage(response(200, 'text/html', html), response(404), {
      resolve: async (hostname) => hostname === 'apply.example.org'
        ? [{ address: '10.0.0.5', family: 4 }]
        : [publicAddress],
    }),
  );

  assert.equal(extraction.candidate.officialApplicationUrl, null);
  assert.ok(extraction.missingFields.includes('official application URL'));
  assert.ok(extraction.warnings.some((warning) => /public addresses/i.test(warning)));
});

test('database-sized fields stay within schema limits and oversized facts are flagged', async () => {
  const longUrl = `https://opportunities.example.org/${'a'.repeat(600)}`;
  const html = `<html><head>
    <script type="application/ld+json">
      ${JSON.stringify({
        '@type': 'JobPosting',
        title: 'Agricultural Internship',
        hiringOrganization: { '@type': 'Organization', name: 'O'.repeat(201) },
        jobLocation: { address: { addressLocality: 'L'.repeat(201) } },
      })}
    </script>
  </head><body><h1>Agricultural Internship</h1></body></html>`;
  const extraction = await extractAssistedOpportunityFromUrl(
    longUrl,
    networkForPage(response(200, 'text/html', html)),
  );

  assert.equal(extraction.candidate.organisation, null);
  assert.equal(extraction.candidate.location, null);
  assert.ok(extraction.candidate.externalIdentifier.length <= 500);
  assert.ok(extraction.missingFields.includes('organisation'));
  assert.ok(extraction.missingFields.includes('location'));
  assert.ok(extraction.warnings.some((warning) => /organisation.*field length/i.test(warning)));
  assert.ok(extraction.warnings.some((warning) => /location.*field length/i.test(warning)));
});

test('non-opportunity pages and unsupported content types are rejected', async () => {
  await assert.rejects(
    extractAssistedOpportunityFromUrl(
      sourceUrl,
      networkForPage(response(200, 'text/html', '<html><body>Welcome</body></html>')),
    ),
    (error: unknown) =>
      error instanceof AssistedDiscoveryError && error.code === 'INVALID_PAGE',
  );
  await assert.rejects(
    extractAssistedOpportunityFromUrl(
      sourceUrl,
      networkForPage(response(200, 'application/json', '{"status":"ok"}')),
    ),
    (error: unknown) =>
      error instanceof AssistedDiscoveryError && error.code === 'UNSUPPORTED_CONTENT_TYPE',
  );
});

test('listing pages with page-wide opportunity metadata are rejected instead of conflated', async () => {
  const html = `<html><head><title>Department of Agriculture - Vacancies</title></head>
    <body>
      <h1>Department of Agriculture - Vacancies</h1>
      <p>2027 Bursary awards. Closing date: 2026-12-15.</p>
      <a href="https://apply.example.org/bursary">Apply online</a>
    </body></html>`;
  await assert.rejects(
    extractAssistedOpportunityFromUrl(
      'https://www.nda.gov.za/index.php/vacancies',
      networkForPage(response(200, 'text/html', html)),
    ),
    (error: unknown) =>
      error instanceof AssistedDiscoveryError && error.code === 'INVALID_PAGE',
  );
});

test('pages containing multiple structured job postings are rejected', async () => {
  const job = (title: string) => ({
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title,
    hiringOrganization: { '@type': 'Organization', name: 'Research Institute' },
  });
  const html = `<html><head>
    <script type="application/ld+json">${JSON.stringify([job('Internship A'), job('Internship B')])}</script>
  </head><body><h1>Current agricultural opportunities</h1></body></html>`;
  await assert.rejects(
    extractAssistedOpportunityFromUrl(
      sourceUrl,
      networkForPage(response(200, 'text/html', html)),
    ),
    (error: unknown) =>
      error instanceof AssistedDiscoveryError && error.code === 'INVALID_PAGE',
  );
});

test('access-denied source responses are not retried or bypassed', async () => {
  const requested: string[] = [];
  await assert.rejects(
    fetchAssistedOpportunityPage(sourceUrl, {
      resolve: async () => [publicAddress],
      request: async (url) => {
        requested.push(url.toString());
        return url.pathname === '/robots.txt'
          ? response(404)
          : response(403, 'text/html', 'Sign in');
      },
    }),
    (error: unknown) =>
      error instanceof AssistedDiscoveryError && error.code === 'ACCESS_RESTRICTED',
  );
  assert.deepEqual(requested, [
    'https://opportunities.example.org/robots.txt',
    sourceUrl,
  ]);
});
