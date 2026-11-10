import type { Opportunity } from '@/components/opportunity-card';
import type { CareerMilestone, CareerPath } from '@/data/career-paths';

export type PublishedOpportunity = Opportunity & {
  verificationStatus?: 'verified' | 'unverified';
};

export type CareerOpportunityMatch = PublishedOpportunity & {
  matchScore?: number;
  matchReasons?: string[];
};

export type CareerPathOpportunityFeed = {
  byMilestoneId: Record<string, CareerOpportunityMatch[]>;
  matchError: string | null;
};

export type PublishedOpportunityPage = {
  items: PublishedOpportunity[];
  total: number;
};

export type RecommendedOpportunity = {
  opportunity: PublishedOpportunity;
  matchScore: number;
  matchReasons: string[];
};

export async function loadCareerPathOpportunityFeed(
  path: CareerPath,
  fetchPublished: (category: string, page: number, pageSize: number) =>
    Promise<PublishedOpportunityPage>,
  fetchRecommended?: (category: string) => Promise<RecommendedOpportunity[]>,
): Promise<CareerPathOpportunityFeed> {
  const categories = [...new Set(
    path.milestones.flatMap(({ categories: milestoneCategories }) => milestoneCategories),
  )];
  const opportunitiesByCategory = new Map<string, CareerOpportunityMatch[]>();
  let matchError: string | null = null;

  await Promise.all(categories.map(async (category) => {
    const pageSize = 100;
    const firstPage = await fetchPublished(category, 1, pageSize);
    const publishedItems = [...firstPage.items];
    const pages = Math.ceil(firstPage.total / pageSize);
    if (pages > 1) {
      const laterPages = await Promise.all(
        Array.from({ length: pages - 1 }, (_, index) =>
          fetchPublished(category, index + 2, pageSize)),
      );
      for (const page of laterPages) publishedItems.push(...page.items);
    }

    const published = publishedItems.filter(
      (opportunity) => !opportunity.isSample && opportunity.category === category,
    );
    const matchById = new Map<string, RecommendedOpportunity>();
    if (fetchRecommended) {
      try {
        const recommended = await fetchRecommended(category);
        for (const item of recommended) matchById.set(item.opportunity.id, item);
      } catch (error) {
        matchError ??= error instanceof Error
          ? error.message
          : 'Personalized match information is unavailable.';
      }
    }

    opportunitiesByCategory.set(
      category,
      published.map((opportunity) => {
        const match = matchById.get(opportunity.id);
        return match
          ? {
              ...opportunity,
              matchScore: match.matchScore,
              matchReasons: match.matchReasons,
            }
          : opportunity;
      }),
    );
  }));

  return {
    byMilestoneId: Object.fromEntries(
      path.milestones.map((milestone) => [
        milestone.id,
        getCareerMilestoneOpportunities(milestone, opportunitiesByCategory),
      ]),
    ),
    matchError,
  };
}

export function getCareerMilestoneOpportunities(
  milestone: CareerMilestone,
  opportunitiesByCategory: Map<string, CareerOpportunityMatch[]>,
): CareerOpportunityMatch[] {
  const seen = new Set<string>();
  return milestone.categories.flatMap(
    (category) => (opportunitiesByCategory.get(category) ?? [])
      .filter((opportunity) => opportunity.category === category),
  ).filter((opportunity) => {
    if (opportunity.isSample || seen.has(opportunity.id)) return false;
    seen.add(opportunity.id);
    return true;
  });
}

export function getOpportunityVerificationLabel(
  opportunity: PublishedOpportunity,
): string {
  if (opportunity.verificationStatus === 'verified') return 'VERIFIED LISTING';
  if (opportunity.verificationStatus === 'unverified') return 'PUBLISHED · NOT VERIFIED';
  return 'PUBLISHED · STATUS UNAVAILABLE';
}

export function getOpportunityDetailsRoute(id: string): {
  pathname: '/opportunity/[id]';
  params: { id: string };
} {
  return { pathname: '/opportunity/[id]', params: { id } };
}
