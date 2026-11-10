import assert from 'node:assert/strict';
import test from 'node:test';

import {
  careerPaths,
  getCareerPathProgress,
  toggleCareerMilestone,
} from '../src/data/career-paths.ts';
import {
  getCareerMilestoneOpportunities,
  getOpportunityDetailsRoute,
  getOpportunityVerificationLabel,
  loadCareerPathOpportunityFeed,
} from '../src/services/career-opportunity-feed.ts';

function listing(overrides = {}) {
  return {
    id: 'real-listing-1',
    title: 'Agricultural opportunity',
    organisation: 'Listed organisation',
    category: 'Bursary',
    location: 'Gauteng',
    closingDate: '2026-12-01',
    verificationStatus: 'verified',
    sourceName: 'Official source',
    ...overrides,
  };
}

test('all career milestones filter results to their configured categories', () => {
  for (const path of careerPaths) {
    for (const milestone of path.milestones) {
      const byCategory = new Map([
        ['Bursary', [listing({ id: 'bursary', category: 'Bursary' })]],
        ['Programme', [listing({ id: 'programme', category: 'Programme' })]],
        ['Internship', [listing({ id: 'internship', category: 'Internship' })]],
        ['Learnership', [listing({ id: 'learnership', category: 'Learnership' })]],
        ['Graduate placement', [
          listing({ id: 'graduate', category: 'Graduate placement' }),
        ]],
        ['Job', [listing({ id: 'job', category: 'Job' })]],
        ['Unrelated', [listing({ id: 'unrelated', category: 'Unrelated' })]],
      ]);

      const result = getCareerMilestoneOpportunities(milestone, byCategory);
      assert.deepEqual(
        result.map(({ category }) => category),
        milestone.categories,
        `${path.title}: ${milestone.title}`,
      );
    }
  }
});

test('published database results appear under their relevant milestones with match details', async () => {
  const path = careerPaths.find(({ id }) => id === 'extension-officer');
  const result = await loadCareerPathOpportunityFeed(
    path,
    async (category) => ({
      items: [listing({ id: `listing-${category}`, category })],
      total: 1,
    }),
    async (category) => [{
      opportunity: listing({ id: `listing-${category}`, category }),
      matchScore: 80,
      matchReasons: ['Matches your study field.'],
    }],
  );

  const firstStep = result.byMilestoneId['extension-foundation'];
  assert.deepEqual(firstStep.map(({ category }) => category), ['Bursary', 'Programme']);
  assert.equal(firstStep[0].matchScore, 80);
  assert.deepEqual(firstStep[0].matchReasons, ['Matches your study field.']);
  assert.equal(result.matchError, null);
});

test('sample/reference items are excluded and never labeled as verified vacancies', async () => {
  const path = careerPaths[0];
  const result = await loadCareerPathOpportunityFeed(path, async (category) => ({
    items: [
      listing({ id: `real-${category}`, category }),
      listing({ id: `sample-${category}`, category, isSample: true }),
    ],
    total: 2,
  }));
  const displayed = Object.values(result.byMilestoneId).flat();

  assert.ok(displayed.every(({ isSample }) => !isSample));
  assert.equal(getOpportunityVerificationLabel(
    listing({ verificationStatus: 'unverified' }),
  ), 'PUBLISHED · NOT VERIFIED');
  assert.equal(getOpportunityVerificationLabel(
    listing({ verificationStatus: undefined }),
  ), 'PUBLISHED · STATUS UNAVAILABLE');
});

test('empty published results remain empty so UI can provide category-filtered Explore links', async () => {
  const result = await loadCareerPathOpportunityFeed(
    careerPaths[0],
    async () => ({ items: [], total: 0 }),
  );

  assert.deepEqual(result.byMilestoneId['extension-foundation'], []);
});

test('published opportunity API failures can be retried without changing milestone progress', async () => {
  const milestoneId = 'extension-foundation';
  const completed = toggleCareerMilestone([], milestoneId);
  let attempts = 0;
  const fetchPublished = async (category) => {
    attempts += 1;
    if (attempts === 1) throw new Error('Temporary API failure.');
    return { items: [listing({ id: category, category })], total: 1 };
  };

  await assert.rejects(
    loadCareerPathOpportunityFeed(careerPaths[0], fetchPublished),
    /Temporary API failure/,
  );
  const retryResult = await loadCareerPathOpportunityFeed(careerPaths[0], fetchPublished);

  assert.ok(retryResult.byMilestoneId[ milestoneId ].length > 0);
  assert.deepEqual(completed, [milestoneId]);
  assert.deepEqual(getCareerPathProgress(careerPaths[0].milestones, completed), {
    completedCount: 1,
    totalCount: 4,
    percentage: 25,
  });
});

test('opportunity activation opens the existing detail route without completing milestones', () => {
  assert.deepEqual(getOpportunityDetailsRoute('db-listing-id'), {
    pathname: '/opportunity/[id]',
    params: { id: 'db-listing-id' },
  });
  assert.deepEqual(getCareerPathProgress(careerPaths[0].milestones, []), {
    completedCount: 0,
    totalCount: 4,
    percentage: 0,
  });
});
