import assert from 'node:assert/strict';
import test from 'node:test';

import { runIsolatedSourceJobs } from '../src/services/isolated-source-jobs.js';

test('one candidate processing failure does not discard later candidates', async () => {
  const processed: string[] = [];
  const failed: string[] = [];
  const results = await runIsolatedSourceJobs(
    ['first', 'unavailable', 'last'],
    async (candidate) => {
      if (candidate === 'unavailable') throw new Error('injected candidate failure');
      processed.push(candidate);
      return candidate;
    },
    (candidate) => {
      failed.push(candidate);
    },
  );

  assert.deepEqual(processed, ['first', 'last']);
  assert.deepEqual(results, ['first', 'last']);
  assert.deepEqual(failed, ['unavailable']);
});
