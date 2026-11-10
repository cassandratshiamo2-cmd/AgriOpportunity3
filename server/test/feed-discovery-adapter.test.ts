import assert from 'node:assert/strict';
import test from 'node:test';

import { discoverFeedSource } from '../src/services/feed-opportunity-discovery-adapter.js';

const source = {
  name: 'Authorised test feed',
  baseUrl: 'https://feed.example.invalid/opportunities',
  sourceType: 'api' as const,
  organisation: 'Test Agricultural Organisation',
};

test('JSON feed extracts supported opportunity fields without inventing missing values', async () => {
  const result = await discoverFeedSource(source, async () => ({
    statusCode: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      items: [{
        id: 'notice-123',
        title: 'Agricultural Bursary',
        description: '<p>Support for agriculture students.</p>',
        category: 'Bursary',
        location: 'Pretoria',
        closingDate: '2099-12-30',
        applicationUrl: 'https://apply.example.invalid/form',
        advertUrl: 'https://feed.example.invalid/notices/123',
        requirements: ['Agriculture student'],
        openingDate: '2099-01-01',
        fundingBenefits: 'Tuition and book allowance',
        applicationInstructions: 'Submit the application online.',
      }],
    }),
  }));

  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0]?.sourceUrl, source.baseUrl);
  assert.equal(result.candidates[0]?.title, 'Agricultural Bursary');
  assert.equal(result.candidates[0]?.organisation, source.organisation);
  assert.equal(result.candidates[0]?.description, 'Support for agriculture students.');
  assert.equal(result.candidates[0]?.closingDate, '2099-12-30');
  assert.equal(result.candidates[0]?.openingDate, '2099-01-01');
  assert.equal(result.candidates[0]?.fundingBenefits, 'Tuition and book allowance');
  assert.equal(result.candidates[0]?.applicationInstructions, 'Submit the application online.');
  assert.equal(result.candidates[0]?.officialApplicationUrl, 'https://apply.example.invalid/form');
  assert.deepEqual(result.candidates[0]?.skillsRequirements, []);
  assert.deepEqual(result.warnings, []);
});

test('RSS feed parses Atom/RSS items and retains missing fields as null', async () => {
  const result = await discoverFeedSource({
    ...source,
    sourceType: 'rss',
  }, async () => ({
    statusCode: 200,
    contentType: 'application/rss+xml',
    body: `<rss><channel><item>
      <title>Agricultural Internship</title>
      <description>Hands-on agricultural training.</description>
      <link>https://feed.example.invalid/internship/1</link>
      <category>Internship</category>
    </item></channel></rss>`,
  }));

  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0]?.category, 'Internship');
  assert.equal(result.candidates[0]?.closingDate, null);
  assert.equal(result.candidates[0]?.officialApplicationUrl, null);
});

test('feed content types, JSON shapes, and unsafe links are rejected or retained as missing', async () => {
  await assert.rejects(
    discoverFeedSource(source, async () => ({
      statusCode: 200,
      contentType: 'text/html',
      body: '<html></html>',
    })),
    /JSON content type/,
  );
  await assert.rejects(
    discoverFeedSource(source, async () => ({
      statusCode: 200,
      contentType: 'application/json',
      body: JSON.stringify({ results: [] }),
    })),
    /items array/,
  );

  const result = await discoverFeedSource(source, async () => ({
    statusCode: 200,
    contentType: 'application/json',
    body: JSON.stringify([{
      title: 'Agricultural Job',
      description: 'Work in agricultural services.',
      category: 'Job',
      url: 'https://feed.example.invalid/job/1',
      applicationUrl: 'http://127.0.0.1/internal',
    }]),
  }));
  assert.equal(result.candidates[0]?.officialApplicationUrl, null);
});

test('feed request retries transient failures and honours a bounded Retry-After delay', async () => {
  let attempts = 0;
  const pauses: number[] = [];
  const result = await discoverFeedSource(
    source,
    async () => {
      attempts += 1;
      return attempts < 3
        ? {
            statusCode: 503,
            contentType: 'application/json',
            body: '',
            retryAfter: '120',
          }
        : {
            statusCode: 200,
            contentType: 'application/json',
            body: JSON.stringify([]),
          };
    },
    async (milliseconds) => pauses.push(milliseconds),
  );
  assert.equal(attempts, 3);
  assert.deepEqual(pauses, [60_000, 60_000]);
  assert.deepEqual(result.candidates, []);
});

test('feed marks explicitly withdrawn items without treating ordinary text as status', async () => {
  const result = await discoverFeedSource(source, async () => ({
    statusCode: 200,
    contentType: 'application/json',
    body: JSON.stringify([
      {
        title: 'Agricultural Internship',
        description: 'A new opportunity in agriculture.',
        status: 'withdrawn',
        url: 'https://feed.example.invalid/notice/withdrawn',
      },
      {
        title: 'Agricultural Bursary',
        description: 'This programme replaces a previously withdrawn opportunity.',
        status: 'active',
        url: 'https://feed.example.invalid/notice/active',
      },
    ]),
  }));
  assert.equal(result.candidates[0]?.sourceWithdrawn, true);
  assert.equal(result.candidates[1]?.sourceWithdrawn, false);
});
