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
  qualification: null,
  institution: null,
  fieldOfStudy: 'Agricultural Science',
  studyStatus: null,
  yearOfStudy: null,
  expectedGraduationYear: null,
  interests: ['Crop production'],
  opportunityCategories: [],
  skills: ['Data capture'],
  location: 'Gauteng',
  preferredProvinces: [],
  careerGoals: null,
  deadlineAlertsEnabled: true,
  matchNotificationsEnabled: true,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
} as const;

function assertNoEligibilityClaim(reasons: string[]): void {
  assert.ok(!reasons.some((reason) =>
    /\b(eligible|eligibility|qualify|qualifies|qualified)\b/i.test(reason),
  ));
}

test('matching scores use weighted profile signals and explain matched details', () => {
  const result = buildOpportunityMatch(opportunity, {
    ...baseProfile,
    preferredProvinces: ['Gauteng'],
  });

  assert.equal(result.matchScore, 65);
  assert.equal(result.matchReasons.length, 5);
  assert.ok(result.matchReasons.some((reason) =>
    reason === 'Your field of study (Agricultural Science) matches the agricultural focus of this opportunity.',
  ));
  assert.ok(result.matchReasons.some((reason) =>
    reason.includes('profile preferred location "Gauteng"') &&
    reason.includes('listing location "Gauteng"'),
  ));
  assertNoEligibilityClaim(result.matchReasons);
});

test('Agriculture/Agricultural explanation is natural and deduplicated without changing the score', () => {
  const agriculturalListing = {
    ...opportunity,
    title: '',
    description: 'Agricultural studies have an agricultural focus.',
    category: '',
    requirements: [],
    educationRequirements: [],
    eligibilityRequirements: [],
    skillsRequirements: [],
    location: 'South Africa',
  };
  const agricultureProfile = {
    ...baseProfile,
    educationLevel: null,
    qualification: null,
    institution: null,
    fieldOfStudy: 'Agriculture',
    studyStatus: null,
    yearOfStudy: null,
    expectedGraduationYear: null,
    interests: [],
    opportunityCategories: [],
    skills: [],
    location: 'Gauteng',
    preferredProvinces: [],
  };

  const result = buildOpportunityMatch(agriculturalListing, agricultureProfile);
  const fieldOfStudyReason = result.matchReasons.find((reason) =>
    reason.includes('field of study'),
  );

  assert.equal(result.matchScore, 15);
  assert.equal(
    fieldOfStudyReason,
    'Your field of study (Agriculture) matches the agricultural focus of this opportunity.',
  );
  assert.ok(fieldOfStudyReason);
  assert.doesNotMatch(fieldOfStudyReason, /agricultural\s+agricultural/i);
  assert.ok(!result.matchReasons.some((reason) => reason.includes('preferred location')));
});

test('unmatched profile details lower the score rather than increasing it', () => {
  const result = buildOpportunityMatch(opportunity, {
    ...baseProfile,
    fieldOfStudy: 'Marine Biology',
    interests: ['Ocean conservation'],
    skills: ['Underwater surveying'],
  });

  assert.equal(result.matchScore, 10);
  assert.deepEqual(result.matchReasons, [
    `Profile match: profile education level "Bachelor's degree" matches listing requirements "Bachelor's degree".`,
  ]);
});

test('profiles without matching criteria receive no recommendation score', () => {
  const result = buildOpportunityMatch(opportunity, {
    ...baseProfile,
    educationLevel: null,
    qualification: null,
    institution: null,
    fieldOfStudy: null,
    studyStatus: null,
    yearOfStudy: null,
    expectedGraduationYear: null,
    interests: [],
    opportunityCategories: [],
    skills: [],
    location: null,
    preferredProvinces: [],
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

  assert.equal(agriculturalProfile.matchScore, 55);
  assert.equal(unrelatedProfile.matchScore, 0);
  assert.notDeepEqual(agriculturalProfile.matchReasons, unrelatedProfile.matchReasons);
});

test('agricultural interests, selected categories and preferred provinces personalize matches', () => {
  const opportunityInAnimalProduction = {
    ...opportunity,
    title: 'Animal Production Bursary',
    category: 'Bursary',
    description: 'Study animal production and sustainable livestock farming in Free State.',
    requirements: ['Agriculture students'],
    educationRequirements: [],
    eligibilityRequirements: [],
    skillsRequirements: [],
    location: 'Free State',
  };
  const cropProfile = {
    ...baseProfile,
    interests: ['Crop production'],
    opportunityCategories: ['Internship'],
    preferredProvinces: ['Gauteng'],
    location: null,
  };
  const animalProfile = {
    ...baseProfile,
    interests: ['Animal production'],
    opportunityCategories: ['Bursary'],
    preferredProvinces: ['Free State'],
    location: null,
  };

  const cropMatch = buildOpportunityMatch(opportunityInAnimalProduction, cropProfile);
  const animalMatch = buildOpportunityMatch(opportunityInAnimalProduction, animalProfile);

  assert.equal(cropMatch.matchScore, 0);
  assert.ok(animalMatch.matchScore > cropMatch.matchScore);
  assert.ok(animalMatch.matchReasons.some((reason) => reason.includes('Animal production')));
  assert.ok(animalMatch.matchReasons.some((reason) => reason.includes('Bursary')));
});

test('missing profile signals remain in the denominator rather than inflating the score', () => {
  const result = buildOpportunityMatch(opportunity, {
    ...baseProfile,
    educationLevel: null,
    fieldOfStudy: null,
    interests: [],
    skills: [],
    location: null,
  });

  assert.equal(result.matchScore, 0);
});

function scoreOnlyFieldOfStudy(profileValue: string, listingText: string): number {
  const fieldOnlyProfile = {
    ...baseProfile,
    educationLevel: null,
    qualification: null,
    institution: null,
    fieldOfStudy: profileValue,
    studyStatus: null,
    yearOfStudy: null,
    expectedGraduationYear: null,
    interests: [],
    opportunityCategories: [],
    skills: [],
    location: null,
    preferredProvinces: [],
  };
  const textOnlyOpportunity = {
    ...opportunity,
    title: listingText,
    description: '',
    category: '',
    requirements: [],
    educationRequirements: [],
    eligibilityRequirements: [],
    skillsRequirements: [],
    location: '',
  };
  return buildOpportunityMatch(textOnlyOpportunity, fieldOnlyProfile).matchScore;
}

const agriculturalWordPairs = [
  ['Agriculture', 'Agricultural'],
  ['Farm', 'Farms'],
  ['Farm', 'Farming'],
  ['Farms', 'Farming'],
  ['Sustainable', 'Sustainability'],
] as const;

for (const [profileWord, listingWord] of agriculturalWordPairs) {
  test(`agricultural word family matches ${profileWord} profile to ${listingWord} listing`, () => {
    assert.equal(scoreOnlyFieldOfStudy(profileWord, listingWord), 15);
  });
  test(`agricultural word family matches ${listingWord} profile to ${profileWord} listing`, () => {
    assert.equal(scoreOnlyFieldOfStudy(listingWord, profileWord), 15);
  });
}

test('agricultural matching does not broaden to unrelated terms', () => {
  assert.equal(scoreOnlyFieldOfStudy('Agriculture', 'Agronomy'), 0);
  assert.equal(scoreOnlyFieldOfStudy('Farm', 'Farmer'), 0);
});

function scoreOnlyLocation(
  profileLocation: string,
  listingLocation: string,
  preferredProvinces: string[] = [],
): ReturnType<typeof buildOpportunityMatch> {
  const locationOnlyProfile = {
    ...baseProfile,
    educationLevel: null,
    qualification: null,
    institution: null,
    fieldOfStudy: null,
    studyStatus: null,
    yearOfStudy: null,
    expectedGraduationYear: null,
    interests: [],
    opportunityCategories: [],
    skills: [],
    location: profileLocation,
    preferredProvinces,
  };
  const locationOnlyOpportunity = {
    ...opportunity,
    title: '',
    description: '',
    category: '',
    requirements: [],
    educationRequirements: [],
    eligibilityRequirements: [],
    skillsRequirements: [],
    location: listingLocation,
  };
  return buildOpportunityMatch(locationOnlyOpportunity, locationOnlyProfile);
}

test('nationwide South African opportunity matches a provincial preference', () => {
  const result = scoreOnlyLocation('', 'South Africa', ['Gauteng']);

  assert.equal(result.matchScore, 10);
  assert.deepEqual(result.matchReasons, [
    'Profile match: preferred location "Gauteng" matches nationwide listing location "South Africa".',
  ]);
  assertNoEligibilityClaim(result.matchReasons);
});

test('matching uses preferred provinces and ignores the personal location', () => {
  assert.equal(scoreOnlyLocation('Gauteng', 'Nationwide').matchScore, 0);
  assert.equal(scoreOnlyLocation('Gauteng', 'Pretoria, South Africa').matchScore, 0);
  assert.equal(scoreOnlyLocation('', 'Pretoria, South Africa', ['Gauteng']).matchScore, 0);
  const result = scoreOnlyLocation('Limpopo', 'Gauteng', ['Gauteng']);
  assert.equal(result.matchScore, 10);
  assert.ok(result.matchReasons.some((reason) =>
    reason.includes('preferred location "Gauteng"'),
  ));
});

function scoreOnlyCategory(
  opportunityCategories: string[],
  interests: string[] = [],
): ReturnType<typeof buildOpportunityMatch> {
  const categoryOnlyProfile = {
    ...baseProfile,
    educationLevel: null,
    qualification: null,
    institution: null,
    fieldOfStudy: null,
    studyStatus: null,
    yearOfStudy: null,
    expectedGraduationYear: null,
    interests,
    opportunityCategories,
    skills: [],
    location: null,
    preferredProvinces: [],
  };
  const categoryOnlyOpportunity = {
    ...opportunity,
    title: '',
    description: '',
    category: 'Bursary',
    requirements: [],
    educationRequirements: [],
    eligibilityRequirements: [],
    skillsRequirements: [],
    location: '',
  };
  return buildOpportunityMatch(categoryOnlyOpportunity, categoryOnlyProfile);
}

test('one selected matching category earns the full existing category weight', () => {
  const result = scoreOnlyCategory(['Bursary']);

  assert.equal(result.matchScore, 10);
  assert.deepEqual(result.matchReasons, [
    'Profile match: category preference "Bursary" matches listing category "Bursary".',
  ]);
  assertNoEligibilityClaim(result.matchReasons);
});

test('multiple selected categories still earn the category weight only once', () => {
  const result = scoreOnlyCategory(['Bursary', 'Internship', 'Job']);

  assert.equal(result.matchScore, 10);
  assert.equal(scoreOnlyCategory(['Bursary', 'Bursary'], ['Bursary']).matchScore, 10);
  assertNoEligibilityClaim(result.matchReasons);
});

test('legacy category interests continue to match opportunity categories', () => {
  const result = scoreOnlyCategory([], ['bursary']);

  assert.equal(result.matchScore, 10);
  assert.ok(result.matchReasons[0]?.includes('category preference "bursary"'));
});
