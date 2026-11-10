export type CareerGoalId =
  | 'extension-officer'
  | 'agricultural-researcher'
  | 'farm-manager';

export type CareerCategory =
  | 'Bursary'
  | 'Programme'
  | 'Internship'
  | 'Learnership'
  | 'Graduate placement'
  | 'Job';

export type CareerMilestone = {
  id: string;
  title: string;
  description: string;
  categories: CareerCategory[];
};

export type CareerPath = {
  id: CareerGoalId;
  title: string;
  summary: string;
  skillsToExplore: string[];
  milestones: CareerMilestone[];
};

export const careerPaths: CareerPath[] = [
  {
    id: 'extension-officer',
    title: 'Agricultural Extension Officer',
    summary:
      'Explore practical guidance and support for farming communities, including sharing useful technical information with producers.',
    skillsToExplore: [
      'Communication',
      'Sharing technical information',
      'Working with farming communities',
    ],
    milestones: [
      {
        id: 'extension-foundation',
        title: 'Build an agricultural foundation',
        description:
          'Explore relevant learning and identify study options that suit your interests.',
        categories: ['Bursary', 'Programme'],
      },
      {
        id: 'extension-practice',
        title: 'Gain practical field exposure',
        description:
          'Look for supervised opportunities to learn about producers’ day-to-day needs.',
        categories: ['Internship', 'Learnership'],
      },
      {
        id: 'extension-graduate',
        title: 'Explore graduate experience',
        description:
          'Build experience communicating technical information and working with communities.',
        categories: ['Graduate placement', 'Programme'],
      },
      {
        id: 'extension-role',
        title: 'Explore extension roles',
        description:
          'Review roles and their listed qualifications, locations and application details.',
        categories: ['Job'],
      },
    ],
  },
  {
    id: 'agricultural-researcher',
    title: 'Agricultural Researcher',
    summary:
      'Explore a path focused on asking questions, collecting evidence and contributing to improvements in agriculture.',
    skillsToExplore: [
      'Observation',
      'Data collection',
      'Clear communication',
    ],
    milestones: [
      {
        id: 'research-study',
        title: 'Choose a study area',
        description:
          'Explore agricultural disciplines and learning routes relevant to your interests.',
        categories: ['Bursary', 'Programme'],
      },
      {
        id: 'research-skills',
        title: 'Develop research skills',
        description:
          'Build experience with observation, data collection and clear communication.',
        categories: ['Internship', 'Learnership'],
      },
      {
        id: 'research-project',
        title: 'Contribute to a research project',
        description:
          'Look for supervised placements or programmes with a practical research component.',
        categories: ['Graduate placement', 'Programme'],
      },
      {
        id: 'research-role',
        title: 'Explore research roles',
        description:
          'Compare listed research roles with your education and experience.',
        categories: ['Job'],
      },
    ],
  },
  {
    id: 'farm-manager',
    title: 'Farm Manager',
    summary:
      'Explore a path focused on coordinating farm operations, people and production.',
    skillsToExplore: [
      'Planning',
      'Communication',
      'Team coordination',
      'Agricultural production practices',
    ],
    milestones: [
      {
        id: 'manager-foundation',
        title: 'Learn core farm practices',
        description:
          'Build a practical foundation in agricultural production and safe work practices.',
        categories: ['Learnership', 'Programme'],
      },
      {
        id: 'manager-experience',
        title: 'Gain on-farm experience',
        description:
          'Look for hands-on roles that help you understand daily production operations.',
        categories: ['Internship', 'Job'],
      },
      {
        id: 'manager-leadership',
        title: 'Develop coordination skills',
        description:
          'Build experience with planning, communication and supporting a team.',
        categories: ['Programme', 'Graduate placement'],
      },
      {
        id: 'manager-role',
        title: 'Explore farm leadership roles',
        description:
          'Review role descriptions and compare their expectations with your experience.',
        categories: ['Job'],
      },
    ],
  },
];

export type CareerProfile = {
  educationLevel: string | null;
  fieldOfStudy: string | null;
  interests: string[];
};

export function getCareerRecommendations(
  profile: CareerProfile | null,
): { careerPath: CareerPath; matchCount: number }[] {
  if (!profile) {
    return careerPaths.map((careerPath) => ({ careerPath, matchCount: 0 }));
  }

  const profileTerms = [
    profile.fieldOfStudy ?? '',
    profile.educationLevel ?? '',
    ...profile.interests,
  ]
    .flatMap((value) => value.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((term) => term.length > 2);

  return careerPaths
    .map((careerPath) => {
      const careerText = [
        careerPath.title,
        careerPath.summary,
        ...careerPath.skillsToExplore,
        ...careerPath.milestones.flatMap(({ title, description }) => [title, description]),
      ]
        .join(' ')
        .toLowerCase();
      const matchCount = new Set(
        profileTerms.filter((term) => careerText.includes(term)),
      ).size;
      return { careerPath, matchCount };
    })
    .sort((left, right) => right.matchCount - left.matchCount);
}

export function getCareerPathProgress(
  milestones: CareerMilestone[],
  completedMilestoneIds: string[],
): { completedCount: number; totalCount: number; percentage: number } {
  const completed = new Set(completedMilestoneIds);
  const completedCount = milestones.filter(({ id }) => completed.has(id)).length;
  return {
    completedCount,
    totalCount: milestones.length,
    percentage: milestones.length === 0
      ? 0
      : Math.round((completedCount / milestones.length) * 100),
  };
}

export function toggleCareerMilestone(
  completedMilestoneIds: string[],
  milestoneId: string,
): string[] {
  if (!careerPaths.some(({ milestones }) => milestones.some(({ id }) => id === milestoneId))) {
    throw new Error('Career milestone is not recognized.');
  }
  return completedMilestoneIds.includes(milestoneId)
    ? completedMilestoneIds.filter((id) => id !== milestoneId)
    : [...completedMilestoneIds, milestoneId];
}
