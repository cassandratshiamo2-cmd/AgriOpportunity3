import assert from 'node:assert/strict';
import test from 'node:test';

import { isDiscoverySourceDue } from '../src/services/discovery-polling.js';

test('a source is not due before its configured interval even when scheduler ticks sooner', () => {
  const lastCheckedAt = new Date('2026-11-13T00:00:00.000Z');
  assert.equal(
    isDiscoverySourceDue(
      lastCheckedAt,
      720,
      new Date('2026-11-13T01:00:00.000Z'),
    ),
    false,
  );
});

test('a source becomes due at the configured interval boundary', () => {
  const lastCheckedAt = new Date('2026-11-13T00:00:00.000Z');
  assert.equal(
    isDiscoverySourceDue(
      lastCheckedAt,
      720,
      new Date('2026-11-13T12:00:00.000Z'),
    ),
    true,
  );
});

test('a source without a previous check is immediately due', () => {
  assert.equal(isDiscoverySourceDue(null, 60, new Date()), true);
});
