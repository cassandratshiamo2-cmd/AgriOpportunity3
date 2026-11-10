import assert from 'node:assert/strict';
import test from 'node:test';

import {
  filterReferenceOpportunities,
  getReferenceOpportunity,
  getReferenceRecommendations,
  referenceOpportunities,
} from '../src/data/reference-opportunities.ts';

test('reference catalogue contains the six unchanged original records and marks them as samples', () => {
  assert.equal(referenceOpportunities.length, 6);
  assert.equal(getReferenceOpportunity('agribank-bursary')?.title, 'Agricultural Studies Bursary');
  assert.equal(getReferenceOpportunity('farm-technician')?.title, 'Junior Farm Technician');
  assert.ok(referenceOpportunities.every((opportunity) => opportunity.isSample));
});

test('reference matching applies the original 70/20/10 weights and changes with profile data', () => {
  const baseline = getReferenceRecommendations({
    interests: ['Agribusiness'],
    fieldOfStudy: null,
    educationLevel: null,
    location: null,
  });
  const bursary = baseline.find(({ id }) => id === 'agribank-bursary');
  assert.equal(bursary?.matchScore, 70);

  const improved = getReferenceRecommendations({
    interests: ['Agribusiness'],
    fieldOfStudy: 'agriculture',
    educationLevel: 'students',
    location: 'Centurion, Gauteng',
  }).find(({ id }) => id === 'agribank-bursary');
  assert.equal(improved?.matchScore, 100);
  assert.equal(improved?.matchReasons.some((reason) => reason.includes('Centurion')), true);
  assert.equal(getReferenceRecommendations({
    interests: [],
    fieldOfStudy: 'agriculture',
    educationLevel: null,
    location: null,
  }).length, 0);
});

test('reference catalogue search and category filters work together', () => {
  const result = filterReferenceOpportunities(referenceOpportunities, {
    search: 'crop research',
    category: 'Internship',
  });
  assert.deepEqual(result.map(({ id }) => id), ['grain-internship']);
  assert.deepEqual(filterReferenceOpportunities(referenceOpportunities, {
    search: 'not a listing',
  }), []);
});
