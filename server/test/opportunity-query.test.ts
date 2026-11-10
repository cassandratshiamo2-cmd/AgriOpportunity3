import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getOpportunityListingSort,
  parseOpportunityListingFilters,
} from '../src/services/opportunity-query.js';
import { isValidIsoDate } from '../src/routes/route-utils.js';

test('listing filters accept full-text search, category, location, and closing-date bounds', () => {
  const parsed = parseOpportunityListingFilters({
    search: '  soil  science ',
    category: 'Internship',
    location: 'Pretoria',
    closingAfter: '2026-11-10',
    closingBefore: '2026-12-31',
  });

  assert.deepEqual(parsed, {
    filters: {
      search: 'soil science',
      category: 'Internship',
      location: 'Pretoria',
      closingAfter: '2026-11-10',
      closingBefore: '2026-12-31',
    },
  });
});

test('listing filters reject invalid dates, reversed date ranges, categories, and repeated query values', () => {
  assert.ok('error' in parseOpportunityListingFilters({ closingAfter: '2026-02-31' }));
  assert.ok('error' in parseOpportunityListingFilters({
    closingAfter: '2026-12-31',
    closingBefore: '2026-11-10',
  }));
  assert.ok('error' in parseOpportunityListingFilters({ category: 'Other' }));
  assert.ok('error' in parseOpportunityListingFilters({ search: ['multiple', 'values'] }));
});

test('listing sort defaults to relevance for searches and validates explicit sort choices', () => {
  assert.equal(getOpportunityListingSort({}, false), 'newest');
  assert.equal(getOpportunityListingSort({}, true), 'relevance');
  assert.equal(getOpportunityListingSort({ sort: 'closingDate' }, false), 'closingDate');
  assert.equal(getOpportunityListingSort({ sort: 'relevance' }, false), null);
  assert.equal(getOpportunityListingSort({ sort: 'unknown' }, true), null);
});

test('calendar date validation rejects impossible application dates', () => {
  assert.equal(isValidIsoDate('2026-02-28'), true);
  assert.equal(isValidIsoDate('2026-02-31'), false);
});
