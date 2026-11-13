import assert from 'node:assert/strict';
import test from 'node:test';

import type { opportunities, profiles } from '../src/db/schema/index.js';
import {
  shouldSendDeadlineReminder,
  shouldSendMatchNotification,
} from '../src/services/notification-service.js';

type Profile = typeof profiles.$inferSelect;
type Opportunity = typeof opportunities.$inferSelect;

const profile: Profile = {
  id: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000002',
  fullName: 'Test Learner',
  educationLevel: 'Diploma',
  qualification: 'Diploma in Animal Production',
  institution: null,
  fieldOfStudy: 'Animal Science',
  studyStatus: 'Currently studying',
  yearOfStudy: 2,
  expectedGraduationYear: 2028,
  interests: ['Animal production'],
  opportunityCategories: ['Bursary'],
  skills: [],
  location: 'Limpopo',
  preferredProvinces: ['Limpopo'],
  careerGoals: null,
  deadlineAlertsEnabled: true,
  matchNotificationsEnabled: true,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const opportunity: Opportunity = {
  id: '00000000-0000-4000-8000-000000000003',
  title: 'Animal Production Bursary',
  description: 'Study animal production.',
  category: 'Bursary',
  organisation: 'Agricultural College',
  organizationId: null,
  requirements: [],
  educationRequirements: [],
  eligibilityRequirements: [],
  skillsRequirements: [],
  location: 'Limpopo',
  openingDate: null,
  closingDate: '2099-12-31',
  fundingBenefits: null,
  applicationInstructions: null,
  officialApplicationUrl: 'https://example.invalid/apply',
  sourceName: null,
  sourceUrl: null,
  advertUrl: null,
  sourceId: null,
  sourceExternalId: null,
  canonicalUrl: null,
  verificationStatus: 'unverified',
  lastCheckedAt: null,
  status: 'published',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

test('match and deadline alerts respect saved notification preferences', () => {
  assert.equal(shouldSendMatchNotification(profile, opportunity), true);
  assert.equal(shouldSendMatchNotification({
    ...profile,
    matchNotificationsEnabled: false,
  }, opportunity), false);

  assert.equal(shouldSendDeadlineReminder(true), true);
  assert.equal(shouldSendDeadlineReminder(null), true);
  assert.equal(shouldSendDeadlineReminder(false), false);
});
