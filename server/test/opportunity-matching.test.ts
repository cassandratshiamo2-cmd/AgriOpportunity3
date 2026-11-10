import assert from 'node:assert/strict';
import test from 'node:test';

import { buildOpportunityMatch } from '../src/services/opportunity-matching.js';

const opportunity = {
  title: 'Agricultural Science Internship',
  description: 'Practical crop production work in Gauteng.',
  category: 'Internship',
  organisation: 'Example Organisation',
  organizationId: null,
  requirements: ['Bachelor of Agricultural Science'],
  educationRequirements: ["Bachelor's degree"],
  eligibilityRequirements: ['Agricultural science students'],
  skillsRequirements: ['Crop production', 'Data capture'],
  location: 'Gauteng, South Africa',
  closingDate: '2099-12-31',
  officialApplicationUrl: 'https://example.org/apply',
  sourceName: null,
  sourceUrl: null,
  advertUrl: null,
  sourceId: null,
  sourceExternalId: null,
  canonicalUrl: null,
  verificationStatus: 'verified',
  lastCheckedAt: null,
  status: 'published',
  id: '00000000-0000-4000-8000-000000000001',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
} as const;

const baseProfile = {
  id: '00000000-0000-4000-8000-000000000002',
  userId: '00000000-0000-4000-8000-000000000003',
  fullName: 'Test Student',
  educationLevel: "Bachelor's degree",
  institution: null,
  fieldOfStudy: 'Agricultural Science',
  interests: ['Crop production'],
  skills: ['Data capture'],
  location: 'Gauteng',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
} as const;

test('matching scores use weighted profile signals and explain matched details', () => {
  const result = buildOpportunityMatch(opportunity, baseProfile);

  assert.equal(result.matchScore, 100);
  assert.equal(result.matchReasons.length, 5);
  assert.ok(result.matchReasons.some((reason) => reason.includes('Agricultural Science')));
  assert.ok(result.matchReasons.some((reason) => reason.includes('Gauteng')));
});

test('unmatched profile details lower the score rather than increasing it', () => {
  const result = buildOpportunityMatch(opportunity, {
    ...baseProfile,
    fieldOfStudy: 'Marine Biology',
    interests: ['Ocean conservation'],
    skills: ['Underwater surveying'],
  });

  assert.equal(result.matchScore, 37);
  assert.deepEqual(result.matchReasons, [
    "Relevant to your education level: Bachelor's degree",
    'Located in your preferred area: Gauteng, South Africa',
  ]);
});

test('profiles without matching criteria receive no recommendation score', () => {
  const result = buildOpportunityMatch(opportunity, {
    ...baseProfile,
    educationLevel: null,
    institution: null,
    fieldOfStudy: null,
    interests: [],
    skills: [],
    location: null,
  });

  assert.deepEqual(result, { matchScore: 0, matchReasons: [] });
});

test('separate profiles receive independent match results for the same opportunity', () => {
  const agriculturalProfile = buildOpportunityMatch(opportunity, baseProfile);
  const unrelatedProfile = buildOpportunityMatch(opportunity, {
    ...baseProfile,
    userId: '00000000-0000-4000-8000-000000000004',
    educationLevel: 'High school',
    fieldOfStudy: 'Marine Biology',
    institution: 'Coastal University',
    interests: ['Ocean conservation'],
    skills: ['Underwater surveying'],
    location: 'Western Cape',
  });

  assert.equal(agriculturalProfile.matchScore, 100);
  assert.equal(unrelatedProfile.matchScore, 0);
  assert.notDeepEqual(agriculturalProfile.matchReasons, unrelatedProfile.matchReasons);
});
