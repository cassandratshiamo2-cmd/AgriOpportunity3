import { z } from 'zod';

import { normalizeOpportunitySearch } from '../db/schema/opportunity-search.js';

export const opportunityCategorySchema = z.enum([
  'Bursary',
  'Internship',
  'Learnership',
  'Graduate placement',
  'Programme',
  'Job',
]);

export type OpportunityListingFilters = {
  search: string;
  category?: z.infer<typeof opportunityCategorySchema>;
  location: string;
  closingAfter?: string;
  closingBefore?: string;
};

function isValidDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value;
}

export function parseOpportunityListingFilters(
  query: Record<string, unknown>,
): { filters: OpportunityListingFilters } | { error: string } {
  const searchValue = query.search;
  if (searchValue !== undefined && typeof searchValue !== 'string') {
    return { error: 'Search must be a single text value.' };
  }
  const search = normalizeOpportunitySearch(
    typeof searchValue === 'string' ? searchValue.trim().slice(0, 100) : '',
  );
  const locationValue = query.location;
  if (locationValue !== undefined && typeof locationValue !== 'string') {
    return { error: 'Location must be a single text value.' };
  }
  const location = typeof locationValue === 'string'
    ? normalizeOpportunitySearch(locationValue.trim().slice(0, 100))
    : '';
  const category = opportunityCategorySchema.safeParse(query.category);
  if (query.category !== undefined && !category.success) {
    return { error: 'Category is not supported.' };
  }

  const closingAfter = query.closingAfter;
  if (closingAfter !== undefined &&
      (typeof closingAfter !== 'string' || !isValidDate(closingAfter))) {
    return { error: 'closingAfter must be a valid YYYY-MM-DD date.' };
  }
  const closingBefore = query.closingBefore;
  if (closingBefore !== undefined &&
      (typeof closingBefore !== 'string' || !isValidDate(closingBefore))) {
    return { error: 'closingBefore must be a valid YYYY-MM-DD date.' };
  }
  if (
    typeof closingAfter === 'string' &&
    typeof closingBefore === 'string' &&
    closingAfter > closingBefore
  ) {
    return { error: 'closingAfter cannot be later than closingBefore.' };
  }

  return {
    filters: {
      search,
      ...(category.success && query.category !== undefined
        ? { category: category.data }
        : {}),
      location,
      ...(typeof closingAfter === 'string' ? { closingAfter } : {}),
      ...(typeof closingBefore === 'string' ? { closingBefore } : {}),
    },
  };
}

export function getOpportunityListingSort(
  query: Record<string, unknown>,
  hasSearch: boolean,
): 'relevance' | 'closingDate' | 'newest' | null {
  if (query.sort === undefined) return hasSearch ? 'relevance' : 'newest';
  if (query.sort === 'relevance' && hasSearch) return 'relevance';
  if (query.sort === 'closingDate') return 'closingDate';
  if (query.sort === 'newest') return 'newest';
  return null;
}
