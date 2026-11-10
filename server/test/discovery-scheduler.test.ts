import assert from 'node:assert/strict';
import test from 'node:test';

import { createDiscoveryScheduler } from '../src/services/discovery-scheduler.js';
import { startOpportunityDiscoveryScheduler } from '../src/services/opportunity-discovery-scheduler.js';

test('scheduler skips overlapping runs and allows a later retry', async () => {
  let releaseRun: (() => void) | undefined;
  let runCount = 0;
  const scheduler = createDiscoveryScheduler(
    12 * 60 * 60 * 1_000,
    async () => {
      runCount += 1;
      await new Promise<void>((resolve) => { releaseRun = resolve; });
    },
    () => assert.fail('Unexpected scheduler error.'),
  );

  const firstRun = scheduler.runOnce();
  assert.equal(await scheduler.runOnce(), false);
  assert.equal(runCount, 1);
  releaseRun?.();
  assert.equal(await firstRun, true);

  const retryRun = scheduler.runOnce();
  assert.equal(runCount, 2);
  releaseRun?.();
  assert.equal(await retryRun, true);
});

test('scheduler reports failed runs and can run again afterwards', async () => {
  const errors: unknown[] = [];
  let runCount = 0;
  const scheduler = createDiscoveryScheduler(
    12 * 60 * 60 * 1_000,
    async () => {
      runCount += 1;
      if (runCount === 1) throw new Error('source unavailable');
    },
    (error) => errors.push(error),
  );

  await assert.rejects(scheduler.runOnce(), /source unavailable/);
  assert.equal(await scheduler.runOnce(), true);
  assert.equal(runCount, 2);
  assert.deepEqual(errors, []);
});

test('scheduler runs immediately, then periodically, and waits for active work when stopped', async () => {
  let runCount = 0;
  const scheduler = createDiscoveryScheduler(
    10,
    async () => { runCount += 1; },
    () => assert.fail('Unexpected scheduler error.'),
  );
  scheduler.start();
  await new Promise((resolve) => setTimeout(resolve, 35));
  await scheduler.stop();
  const stoppedCount = runCount;
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.ok(stoppedCount >= 2);
  assert.equal(runCount, stoppedCount);
});

test('scheduler starts its first run immediately and schedules later runs at the interval', async () => {
  let runCount = 0;
  const scheduler = createDiscoveryScheduler(
    100,
    async () => { runCount += 1; },
    () => assert.fail('Unexpected scheduler error.'),
  );
  scheduler.start();
  assert.equal(runCount, 1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(runCount, 1);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await scheduler.stop();

  assert.equal(runCount, 2);
});

test('opportunity discovery scheduler start is idempotent', async () => {
  let runCount = 0;
  const runDiscovery = async () => { runCount += 1; };
  const firstStop = startOpportunityDiscoveryScheduler(12 * 60 * 60 * 1_000, runDiscovery);
  const secondStop = startOpportunityDiscoveryScheduler(12 * 60 * 60 * 1_000, runDiscovery);

  assert.strictEqual(secondStop, firstStop);
  assert.equal(runCount, 1);
  await firstStop();
});
