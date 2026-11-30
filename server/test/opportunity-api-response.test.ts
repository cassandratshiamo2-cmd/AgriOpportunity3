import assert from 'node:assert/strict';
import test from 'node:test';

import { toPublicOpportunity } from '../src/services/opportunity-api-response.js';

test('public opportunity responses omit the legacy requirements field', () => {
  const opportunity = {
    id: '00000000-0000-4000-8000-000000000001',
    title: 'Agricultural internship',
    eligibilityRequirements: ['Internal legacy data'],
  } as Parameters<typeof toPublicOpportunity>[0];

  assert.deepEqual(toPublicOpportunity(opportunity), {
    id: opportunity.id,
    title: opportunity.title,
  });
});
