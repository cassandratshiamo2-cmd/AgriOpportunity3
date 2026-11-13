import type { opportunities, profiles } from '../db/schema/index.js';

type Opportunity = typeof opportunities.$inferSelect;
type Profile = typeof profiles.$inferSelect;

const weights = {
  fieldOfStudy: 15,
  educationLevel: 10,
  qualification: 10,
  studyEligibility: 10,
  skills: 15,
  interests: 15,
  opportunityCategories: 10,
  preferredProvinces: 10,
  institution: 5,
} as const;
const opportunityCategories = [
  'Bursary',
  'Internship',
  'Learnership',
  'Graduate placement',
  'Programme',
  'Job',
];

// Only these reviewed agricultural word forms are equivalent; all other tokens stay exact.
const wordFamilyCanonicalForms: Record<string, string> = {
  agriculture: 'agriculture',
  agricultural: 'agriculture',
  farm: 'farm',
  farms: 'farm',
  farming: 'farm',
  sustainable: 'sustainable',
  sustainability: 'sustainable',
};

const nationwideLocationValues = new Set(['south africa', 'nationwide']);

type MatchTextSource = {
  label: string;
  text: string;
};

function normalizedWords(value: string): string[] {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/['’]/g, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu)
    ?.map((word) => wordFamilyCanonicalForms[word] ?? word) ?? [];
}

function matchesText(value: string, text: string): boolean {
  const words = normalizedWords(value);
  const textWords = new Set(normalizedWords(text));
  if (words.length === 0) return false;
  const matchedWords = words.filter((word) => textWords.has(word)).length;
  return matchedWords === words.length ||
    matchedWords >= Math.ceil(words.length * 0.6);
}

function valuesMatch(values: string[], text: string): string[] {
  return values.filter((value) => matchesText(value, text));
}

function getMatchingTerms(value: string, text: string): string[] {
  const valueWords = new Set(normalizedWords(value));
  const textWords = text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];
  const matchingTerms = new Map<string, string>();
  for (const word of textWords) {
    const matchingWord = normalizedWords(word).find((normalizedWord) =>
      valueWords.has(normalizedWord),
    );
    if (matchingWord && !matchingTerms.has(matchingWord)) {
      matchingTerms.set(matchingWord, word);
    }
    if (matchingTerms.size === 4) break;
  }
  return [...matchingTerms.values()];
}

function describeMatches(
  signal: string,
  matchedValues: string[],
  sources: MatchTextSource[],
): string {
  if (signal === 'field of study' && matchedValues.length === 1) {
    const value = matchedValues[0];
    const hasAgriculturalEvidence = value && sources.some(({ text }) =>
      getMatchingTerms(value, text).some((term) =>
        normalizedWords(term).includes('agriculture'),
      ),
    );
    if (hasAgriculturalEvidence) {
      return `Your field of study (${value}) matches the agricultural focus of this opportunity.`;
    }
  }

  const descriptions = matchedValues.slice(0, 3).map((value) => {
    const source = sources.find(({ text }) => matchesText(value, text)) ??
      sources.find(({ text }) => getMatchingTerms(value, text).length > 0);
    if (!source) return `profile ${signal} "${value}" matches listing text`;

    const terms = getMatchingTerms(value, source.text);
    return `profile ${signal} "${value}" matches listing ${source.label} "${terms.join(' ')}"`;
  });
  if (matchedValues.length > descriptions.length) {
    descriptions.push(`${matchedValues.length - descriptions.length} more matching ${signal} value(s)`);
  }
  return `Profile match: ${descriptions.join('; ')}.`;
}

function joinSourceText(sources: MatchTextSource[]): string {
  return sources.map(({ text }) => text).join(' ');
}

function isNationwideLocation(location: string): boolean {
  return nationwideLocationValues.has(normalizedWords(location).join(' '));
}

export function buildOpportunityMatch(
  opportunity: Opportunity,
  profile: Profile,
): { matchScore: number; matchReasons: string[] } {
  const allTextSources = [
    { label: 'title', text: opportunity.title },
    { label: 'description', text: opportunity.description },
    { label: 'category', text: opportunity.category },
    { label: 'requirements', text: opportunity.requirements.join(' ') },
    { label: 'requirements', text: opportunity.educationRequirements.join(' ') },
    { label: 'requirements', text: opportunity.eligibilityRequirements.join(' ') },
    { label: 'requirements', text: opportunity.skillsRequirements.join(' ') },
  ];
  const educationSources = [
    { label: 'requirements', text: opportunity.educationRequirements.join(' ') },
    { label: 'requirements', text: opportunity.eligibilityRequirements.join(' ') },
    { label: 'requirements', text: opportunity.requirements.join(' ') },
  ];
  const eligibilitySources = [
    { label: 'requirements', text: opportunity.eligibilityRequirements.join(' ') },
    { label: 'requirements', text: opportunity.educationRequirements.join(' ') },
    { label: 'requirements', text: opportunity.requirements.join(' ') },
  ];
  const skillsSources = [
    { label: 'skills requirements', text: opportunity.skillsRequirements.join(' ') },
    { label: 'requirements', text: opportunity.requirements.join(' ') },
    { label: 'description', text: opportunity.description },
    { label: 'title', text: opportunity.title },
  ];
  const interestSources = [
    { label: 'title', text: opportunity.title },
    { label: 'description', text: opportunity.description },
    { label: 'requirements', text: opportunity.requirements.join(' ') },
  ];
  const allText = joinSourceText(allTextSources);
  const educationText = joinSourceText(educationSources);
  const eligibilityText = joinSourceText(eligibilitySources);
  const skillsText = joinSourceText(skillsSources);
  const interestText = joinSourceText(interestSources);
  const legacyCategories = profile.interests.filter((interest) =>
    opportunityCategories.some((category) =>
      category.toLocaleLowerCase() === interest.trim().toLocaleLowerCase(),
    ),
  );
  const careerInterests = profile.interests.filter((interest) =>
    !legacyCategories.includes(interest),
  );
  const preferredProvinces = profile.preferredProvinces.length
    ? profile.preferredProvinces
    : profile.location ? [profile.location] : [];
  const studyEligibilityValues = [
    profile.studyStatus,
    profile.yearOfStudy ? `Year ${profile.yearOfStudy}` : null,
    profile.expectedGraduationYear
      ? String(profile.expectedGraduationYear)
      : null,
  ].filter((value): value is string => Boolean(value));

  const features: Array<{
    weight: number;
    values: string[];
    text: string;
    matchValues?: (values: string[]) => string[];
    fullWeightOnAnyMatch?: boolean;
    reason: (matched: string[]) => string;
  }> = [
    {
      weight: weights.fieldOfStudy,
      values: profile.fieldOfStudy ? [profile.fieldOfStudy] : [],
      text: allText,
      reason: (matched) => describeMatches('field of study', matched, allTextSources),
    },
    {
      weight: weights.educationLevel,
      values: profile.educationLevel ? [profile.educationLevel] : [],
      text: educationText,
      reason: (matched) => describeMatches('education level', matched, educationSources),
    },
    {
      weight: weights.qualification,
      values: profile.qualification ? [profile.qualification] : [],
      text: educationText,
      reason: (matched) => describeMatches('qualification', matched, educationSources),
    },
    {
      weight: weights.studyEligibility,
      values: studyEligibilityValues,
      text: eligibilityText,
      reason: (matched) => describeMatches('study details', matched, eligibilitySources),
    },
    {
      weight: weights.skills,
      values: profile.skills,
      text: skillsText,
      reason: (matched) => describeMatches('skills', matched, skillsSources),
    },
    {
      weight: weights.interests,
      values: careerInterests,
      text: interestText,
      reason: (matched) => describeMatches('interests', matched, interestSources),
    },
    {
      weight: weights.opportunityCategories,
      values: [...new Set([...profile.opportunityCategories, ...legacyCategories])],
      text: opportunity.category,
      fullWeightOnAnyMatch: true,
      reason: (matched) => `Profile match: category preference "${matched.join(', ')}" matches listing category "${opportunity.category}".`,
    },
    {
      weight: weights.preferredProvinces,
      values: preferredProvinces,
      text: opportunity.location,
      matchValues: (values) => isNationwideLocation(opportunity.location)
        ? values
        : valuesMatch(values, opportunity.location),
      reason: (matched) => isNationwideLocation(opportunity.location)
        ? `Profile match: preferred location "${matched.join(', ')}" matches nationwide listing location "${opportunity.location}".`
        : describeMatches('preferred location', matched, [
            { label: 'location', text: opportunity.location },
          ]),
    },
    {
      weight: weights.institution,
      values: profile.institution ? [profile.institution] : [],
      text: allText,
      reason: (matched) => describeMatches('institution', matched, allTextSources),
    },
  ];

  let earnedWeight = 0;
  const matchReasons: string[] = [];

  for (const feature of features) {
    const values = feature.values.filter((value) => value.trim().length > 0);
    if (values.length === 0) continue;

    const matched = feature.matchValues
      ? feature.matchValues(values)
      : valuesMatch(values, feature.text);
    if (matched.length === 0) continue;

    earnedWeight += feature.weight * (
      feature.fullWeightOnAnyMatch ? 1 : matched.length / values.length
    );
    matchReasons.push(feature.reason(matched));
  }

  return {
    matchScore: Math.round(earnedWeight),
    matchReasons,
  };
}
