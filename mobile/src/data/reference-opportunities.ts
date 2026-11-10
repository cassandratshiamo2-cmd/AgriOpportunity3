import type { Opportunity } from '@/components/opportunity-card';

type ReferenceCategory =
  | 'Bursaries'
  | 'Internships'
  | 'Learnerships'
  | 'Graduate Placements'
  | 'Programmes'
  | 'Jobs';

type ReferenceOpportunity = {
  id: string;
  title: string;
  organisation: string;
  category: ReferenceCategory;
  location: string;
  description: string;
  closingDate: string;
};

export type ReferenceMatchProfile = {
  educationLevel: string | null;
  fieldOfStudy: string | null;
  interests: string[];
  location: string | null;
};

const referenceCatalogue: ReferenceOpportunity[] = [
  {
    id: 'agribank-bursary',
    title: 'Agricultural Studies Bursary',
    organisation: 'Land and Agricultural Development Bank',
    category: 'Bursaries',
    location: 'Centurion, Gauteng',
    description:
      'Financial support for South African students pursuing studies in agriculture, agribusiness and related fields.',
    closingDate: '30 November 2026',
  },
  {
    id: 'grain-internship',
    title: 'Crop Research Intern',
    organisation: 'GrainSA Research',
    category: 'Internships',
    location: 'Bethlehem, Free State',
    description:
      'Support field trials, collect crop data and learn from a team advancing sustainable grain production.',
    closingDate: '12 December 2026',
  },
  {
    id: 'agri-skills-learnership',
    title: 'Agricultural Skills Learnership',
    organisation: 'GreenFields Training',
    category: 'Learnerships',
    location: 'Paarl, Western Cape',
    description:
      'A practical introduction to farm operations, workplace safety and modern horticultural practices.',
    closingDate: '5 December 2026',
  },
  {
    id: 'graduate-extension',
    title: 'Graduate Agricultural Extension Officer',
    organisation: 'Department of Agriculture',
    category: 'Graduate Placements',
    location: 'Polokwane, Limpopo',
    description:
      'Work alongside local producers to share practical guidance and support resilient farming communities.',
    closingDate: '18 December 2026',
  },
  {
    id: 'young-farmer-programme',
    title: 'Young Farmer Development Programme',
    organisation: 'Ubuntu Rural Development',
    category: 'Programmes',
    location: 'Mthatha, Eastern Cape',
    description:
      'Build business, production and market-readiness skills through mentorship and hands-on learning.',
    closingDate: '15 January 2027',
  },
  {
    id: 'farm-technician',
    title: 'Junior Farm Technician',
    organisation: 'Harvest Valley Co-operative',
    category: 'Jobs',
    location: 'Nelspruit, Mpumalanga',
    description:
      'Help maintain irrigation systems, monitor crop health and keep daily farm operations running smoothly.',
    closingDate: '8 January 2027',
  },
];

const categoryMap: Record<ReferenceCategory, string> = {
  Bursaries: 'Bursary',
  Internships: 'Internship',
  Learnerships: 'Learnership',
  'Graduate Placements': 'Graduate placement',
  Programmes: 'Programme',
  Jobs: 'Job',
};

export const referenceOpportunities: Opportunity[] = referenceCatalogue.map((item) => ({
  ...item,
  category: categoryMap[item.category],
  isSample: true,
}));

export type ReferenceRecommendation = Opportunity & {
  matchScore: number;
  matchReasons: string[];
};

function includesIgnoreCase(text: string, value: string): boolean {
  return value.trim().length > 0 && text.toLowerCase().includes(value.trim().toLowerCase());
}

const ignoredInterestWords = new Set(['and', 'for', 'in', 'of', 'the', 'to']);

function matchesReferenceInterest(text: string, interest: string): boolean {
  const words = interest.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const meaningfulWords = words.filter((word) => !ignoredInterestWords.has(word));
  if (meaningfulWords.length === 0) return false;
  const listingWords = new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const overlap = meaningfulWords.filter((word) => listingWords.has(word)).length;
  return overlap > 0 && overlap / meaningfulWords.length >= 0.5;
}

export function getReferenceRecommendations(
  profile: ReferenceMatchProfile | null,
): ReferenceRecommendation[] {
  if (!profile || profile.interests.length === 0) return [];

  return referenceOpportunities
    .map((opportunity) => {
      const text = `${opportunity.title} ${opportunity.description}`;
      const interest = profile.interests.find((value) =>
        categoryMap[value as ReferenceCategory] === opportunity.category ||
        matchesReferenceInterest(`${opportunity.category} ${text}`, value),
      );
      const fieldMatch = includesIgnoreCase(text, profile.fieldOfStudy ?? '');
      const educationMatch = includesIgnoreCase(text, profile.educationLevel ?? '');
      const profileLocations = (profile.location ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      const locationMatches = profileLocations.filter((value) =>
        includesIgnoreCase(opportunity.location, value),
      );
      const matchReasons = [
        ...(interest ? [`Matches your selected interest in ${interest}.`] : []),
        ...(fieldMatch
          ? [`Your field of study (${profile.fieldOfStudy}) is mentioned in the listing.`]
          : []),
        ...(educationMatch
          ? [`Your education level (${profile.educationLevel}) is mentioned in the listing.`]
          : []),
        ...(locationMatches.length > 0
          ? [`The listed location includes ${locationMatches.join(', ')} from your profile.`]
          : []),
        'Sample/reference listing only; availability and details have not been verified.',
      ];

      return {
        ...opportunity,
        matchScore:
          (interest ? 70 : 0) +
          (fieldMatch || educationMatch ? 20 : 0) +
          (locationMatches.length > 0 ? 10 : 0),
        matchReasons,
      };
    })
    .filter((opportunity) => opportunity.matchScore >= 70)
    .sort((left, right) => right.matchScore - left.matchScore);
}

export function filterReferenceOpportunities(
  items: Opportunity[],
  options: { search?: string; category?: string | null; location?: string },
): Opportunity[] {
  const search = options.search?.trim().toLowerCase() ?? '';
  const location = options.location?.trim().toLowerCase() ?? '';
  return items.filter((opportunity) => {
    const matchesSearch = !search || [
      opportunity.title,
      opportunity.organisation,
      opportunity.location,
      opportunity.description ?? '',
    ].some((value) => value.toLowerCase().includes(search));
    const matchesCategory = !options.category || opportunity.category === options.category;
    const matchesLocation = !location ||
      opportunity.location.toLowerCase().includes(location);
    return matchesSearch && matchesCategory && matchesLocation;
  });
}

export function getReferenceOpportunity(id: string): Opportunity | undefined {
  return referenceOpportunities.find((opportunity) => opportunity.id === id);
}
