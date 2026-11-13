import assert from 'node:assert/strict';
import test from 'node:test';

import {
  env,
  readAutomaticOpportunityPublishing,
} from '../src/config/env.js';

test('automatic opportunity publishing is permanently disabled', () => {
  assert.equal(readAutomaticOpportunityPublishing(undefined), false);
  assert.equal(readAutomaticOpportunityPublishing(''), false);
  assert.equal(env.automaticOpportunityPublishingEnabled, false);
});

test('startup rejects attempts to enable automatic publication', () => {
  assert.equal(readAutomaticOpportunityPublishing('false'), false);
  for (const invalid of ['true', 'TRUE', 'yes', '1', ' false ']) {
    assert.throws(() => readAutomaticOpportunityPublishing(invalid), {
      message: 'AUTOMATIC_OPPORTUNITY_PUBLISHING cannot be enabled; discovered opportunities require administrator approval.',
    });
  }
});
