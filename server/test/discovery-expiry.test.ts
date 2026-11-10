import assert from 'node:assert/strict';
import test from 'node:test';

import { closeExpiredOpportunitiesIfConfiguredSources } from '../src/services/discovery-expiry.js';

test('an empty scheduled source list causes zero opportunity expiry updates', async () => {
  let opportunityUpdateCount = 0;
  const updated = await closeExpiredOpportunitiesIfConfiguredSources(
    true,
    [],
    async () => {
      opportunityUpdateCount += 1;
    },
  );

  assert.equal(updated, false);
  assert.equal(opportunityUpdateCount, 0);
});

test('configured scheduled sources retain expiry updates', async () => {
  let opportunityUpdateCount = 0;
  const updated = await closeExpiredOpportunitiesIfConfiguredSources(
    true,
    ['https://official.example/opportunities'],
    async () => {
      opportunityUpdateCount += 1;
    },
  );

  assert.equal(updated, true);
  assert.equal(opportunityUpdateCount, 1);
});

test('manual discovery retains existing expiry updates', async () => {
  let opportunityUpdateCount = 0;
  const updated = await closeExpiredOpportunitiesIfConfiguredSources(
    false,
    undefined,
    async () => {
      opportunityUpdateCount += 1;
    },
  );

  assert.equal(updated, true);
  assert.equal(opportunityUpdateCount, 1);
});
