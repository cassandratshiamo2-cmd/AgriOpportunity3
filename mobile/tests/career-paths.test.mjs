import assert from 'node:assert/strict';
import test from 'node:test';

import {
  careerPaths,
  getCareerPathProgress,
  getCareerRecommendations,
  toggleCareerMilestone,
} from '../src/data/career-paths.ts';

test('career pathways present the original roles with practical milestone guidance', () => {
  assert.deepEqual(
    careerPaths.map(({ id }) => id),
    ['extension-officer', 'agricultural-researcher', 'farm-manager'],
  );
  assert.ok(careerPaths.every((path) => path.summary.length > 0));
  assert.ok(careerPaths.every((path) => path.milestones.length === 4));
  assert.ok(careerPaths.every((path) =>
    path.milestones.every((milestone) =>
      milestone.title.length > 0 &&
      milestone.description.length > 0 &&
      milestone.categories.length > 0,
    ),
  ));
});

test('career suggestions prioritize pathways that overlap saved profile information', () => {
  const recommendations = getCareerRecommendations({
    educationLevel: 'Diploma',
    fieldOfStudy: 'Agricultural Research',
    interests: ['Research', 'Data collection'],
  });

  assert.equal(recommendations[0].careerPath.id, 'agricultural-researcher');
  assert.ok(recommendations[0].matchCount > recommendations[1].matchCount);
});

test('milestone progress counts completed steps and rounds a percentage', () => {
  const milestones = careerPaths[0].milestones;

  assert.deepEqual(getCareerPathProgress(milestones, []), {
    completedCount: 0,
    totalCount: 4,
    percentage: 0,
  });
  assert.deepEqual(getCareerPathProgress(milestones, [
    'extension-foundation',
    'extension-practice',
  ]), {
    completedCount: 2,
    totalCount: 4,
    percentage: 50,
  });
  assert.deepEqual(getCareerPathProgress(milestones, milestones.map(({ id }) => id)), {
    completedCount: 4,
    totalCount: 4,
    percentage: 100,
  });
});

test('marking and unmarking a milestone updates journey progress', () => {
  const milestones = careerPaths[0].milestones;
  const firstStep = milestones[0].id;
  const completed = toggleCareerMilestone([], firstStep);

  assert.deepEqual(completed, [firstStep]);
  assert.deepEqual(getCareerPathProgress(milestones, completed), {
    completedCount: 1,
    totalCount: 4,
    percentage: 25,
  });
  assert.deepEqual(toggleCareerMilestone(completed, firstStep), []);
});
