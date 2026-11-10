import assert from 'node:assert/strict';
import test from 'node:test';

import { getOpportunityExternalLinks } from '../src/services/opportunity-external-links.ts';

test('opportunity links expose official application, advert and source destinations in order', () => {
  assert.deepEqual(getOpportunityExternalLinks({
    officialApplicationUrl: 'https://agency.example.org/apply/123',
    advertUrl: 'https://agency.example.org/vacancies/123',
    sourceUrl: 'https://agency.example.org/vacancies',
  }), [
    {
      url: 'https://agency.example.org/apply/123',
      label: 'Visit official application site',
    },
    {
      url: 'https://agency.example.org/vacancies/123',
      label: 'View original advert',
    },
    {
      url: 'https://agency.example.org/vacancies',
      label: 'Visit source website',
    },
  ]);
});

test('source links can provide a destination when an application URL is absent', () => {
  assert.deepEqual(getOpportunityExternalLinks({
    advertUrl: 'https://agency.example.org/vacancies/123',
    sourceUrl: 'https://agency.example.org/vacancies',
  }).map(({ label }) => label), [
    'View original advert',
    'Visit source website',
  ]);
});

test('unsafe, invalid, and duplicate destinations are not offered', () => {
  assert.deepEqual(getOpportunityExternalLinks({
    officialApplicationUrl: 'javascript:alert(1)',
    advertUrl: 'http://agency.example.org/vacancies/123',
    sourceUrl: 'https://agency.example.org/vacancies/123',
  }), [{
    url: 'https://agency.example.org/vacancies/123',
    label: 'Visit source website',
  }]);

  assert.deepEqual(getOpportunityExternalLinks({}), []);
});
