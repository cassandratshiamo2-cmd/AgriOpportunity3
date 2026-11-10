import type { opportunities, profiles } from '../db/schema/index.js';

type Opportunity = typeof opportunities.$inferSelect;
type Profile = typeof profiles.$inferSelect;

const weights = {
  fieldOfStudy: 25,
  educationLevel: 20,
  skills: 20,
  interests: 15,
  location: 15,
  institution: 5,
} as const;

function normalizedWords(value: string): string[] {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/['’]/g, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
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

export function buildOpportunityMatch(
  opportunity: Opportunity,
  profile: Profile,
): { matchScore: number; matchReasons: string[] } {
  const allText = [
    opportunity.title,
    opportunity.description,
    opportunity.category,
    ...opportunity.requirements,
    ...opportunity.educationRequirements,
    ...opportunity.eligibilityRequirements,
    ...opportunity.skillsRequirements,
  ].join(' ');
  const educationText = [
    ...opportunity.educationRequirements,
    ...opportunity.eligibilityRequirements,
    ...opportunity.requirements,
  ].join(' ');
  const skillsText = [
    ...opportunity.skillsRequirements,
    ...opportunity.requirements,
    opportunity.description,
    opportunity.title,
  ].join(' ');
  const interestText = [
    opportunity.title,
    opportunity.category,
    opportunity.description,
    ...opportunity.requirements,
  ].join(' ');

  const features: Array<{
    weight: number;
    values: string[];
    text: string;
    reason: (matched: string[]) => string;
  }> = [
    {
      weight: weights.fieldOfStudy,
      values: profile.fieldOfStudy ? [profile.fieldOfStudy] : [],
      text: allText,
      reason: () => `Related to your field of study: ${profile.fieldOfStudy}`,
    },
    {
      weight: weights.educationLevel,
      values: profile.educationLevel ? [profile.educationLevel] : [],
      text: educationText,
      reason: () => `Relevant to your education level: ${profile.educationLevel}`,
    },
    {
      weight: weights.skills,
      values: profile.skills,
      text: skillsText,
      reason: (matched) => `Matches your skills: ${matched.slice(0, 3).join(', ')}`,
    },
    {
      weight: weights.interests,
      values: profile.interests,
      text: interestText,
      reason: (matched) => `Matches your interests: ${matched.slice(0, 3).join(', ')}`,
    },
    {
      weight: weights.location,
      values: profile.location ? [profile.location] : [],
      text: opportunity.location,
      reason: () => `Located in your preferred area: ${opportunity.location}`,
    },
    {
      weight: weights.institution,
      values: profile.institution ? [profile.institution] : [],
      text: allText,
      reason: () => `Mentions your institution: ${profile.institution}`,
    },
  ];

  let applicableWeight = 0;
  let earnedWeight = 0;
  const matchReasons: string[] = [];

  for (const feature of features) {
    const values = feature.values.filter((value) => value.trim().length > 0);
    if (values.length === 0) continue;

    applicableWeight += feature.weight;
    const matched = valuesMatch(values, feature.text);
    if (matched.length === 0) continue;

    earnedWeight += feature.weight * (matched.length / values.length);
    matchReasons.push(feature.reason(matched));
  }

  return {
    matchScore: applicableWeight === 0
      ? 0
      : Math.round((earnedWeight / applicableWeight) * 100),
    matchReasons,
  };
}
