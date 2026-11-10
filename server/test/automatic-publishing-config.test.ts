import assert from 'node:assert/strict';
import test from 'node:test';

import {
  env,
  readAutomaticOpportunityPublishing,
} from '../src/config/env.js';

test('automatic opportunity publishing defaults to disabled', () => {
  assert.equal(readAutomaticOpportunityPublishing(undefined), false);
  assert.equal(readAutomaticOpportunityPublishing(''), false);
  assert.equal(env.automaticOpportunityPublishingEnabled, false);
});

test('automatic opportunity publishing accepts only explicit boolean strings', () => {
  assert.equal(readAutomaticOpportunityPublishing('true'), true);
  assert.equal(readAutomaticOpportunityPublishing('false'), false);
  for (const invalid of ['TRUE', 'yes', '1', ' true ', 'false ']) {
    assert.throws(() => readAutomaticOpportunityPublishing(invalid), {
      message: 'AUTOMATIC_OPPORTUNITY_PUBLISHING must be either true or false.',
    });
  }
});
