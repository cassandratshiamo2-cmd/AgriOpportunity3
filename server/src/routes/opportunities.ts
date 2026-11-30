import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import {
  opportunities,
  profiles,
} from '../db/schema/index.js';
import {
  buildOpportunityLocationVector,
  buildOpportunitySearchVector,
} from '../db/schema/opportunity-search.js';
import { authenticate } from '../middleware/authenticate.js';
import { buildOpportunityMatch } from '../services/opportunity-matching.js';
import { toPublicOpportunity } from '../services/opportunity-api-response.js';
import {
  getOpportunityListingSort,
  opportunityCategorySchema as categorySchema,
  parseOpportunityListingFilters,
  type OpportunityListingFilters,
} from '../services/opportunity-query.js';
import {
  getAuthenticatedUserId,
  parseInteger,
} from './route-utils.js';
import { createOpportunityWriteRouter } from './opportunity-write-routes.js';

function addListingFilters(
  filters: ReturnType<typeof and>[],
  parsed: OpportunityListingFilters,
): void {
  if (parsed.search) {
    const vector = buildOpportunitySearchVector({
      title: opportunities.title,
      organisation: opportunities.organisation,
      description: opportunities.description,
      location: opportunities.location,
      category: opportunities.category,
    });
    const terms = sql`plainto_tsquery('simple', ${parsed.search})`;
    filters.push(sql`${vector} @@ ${terms}`);
  }
  if (parsed.category) {
    filters.push(eq(opportunities.category, parsed.category));
  }
  if (parsed.location) {
    const locationVector = buildOpportunityLocationVector(opportunities.location);
    const locationTerms = sql`plainto_tsquery('simple', ${parsed.location})`;
    filters.push(sql`${locationVector} @@ ${locationTerms}`);
  }
  if (parsed.closingAfter) {
    filters.push(gte(opportunities.closingDate, parsed.closingAfter));
  }
  if (parsed.closingBefore) {
    filters.push(lte(opportunities.closingDate, parsed.closingBefore));
  }
}

export interface PublicOpportunityListStore {
  list(
    filters: OpportunityListingFilters,
    page: number,
    pageSize: number,
    sort: NonNullable<ReturnType<typeof getOpportunityListingSort>>,
  ): Promise<{ items: (typeof opportunities.$inferSelect)[]; total: number }>;
}

type OpportunityProfile = typeof profiles.$inferSelect;
type OpportunityRecord = typeof opportunities.$inferSelect;
type ListingSort = NonNullable<ReturnType<typeof getOpportunityListingSort>>;

export interface RecommendedOpportunityStore {
  findProfile(userId: string): Promise<OpportunityProfile | undefined>;
  list(
    filters: OpportunityListingFilters,
    sort: ListingSort,
    pagination?: { page: number; pageSize: number },
  ): Promise<{ items: OpportunityRecord[]; total: number }>;
}

const databaseRecommendedOpportunityStore: RecommendedOpportunityStore = {
  async findProfile(userId) {
    const [profile] = await getDatabase()
      .select()
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1);
    return profile;
  },
  async list(parsedFilters, sort, pagination) {
    const filters = [
      eq(opportunities.status, 'published'),
      sql`${opportunities.closingDate} >= CURRENT_DATE`,
    ];
    addListingFilters(filters, parsedFilters);

    const vector = buildOpportunitySearchVector({
      title: opportunities.title,
      organisation: opportunities.organisation,
      description: opportunities.description,
      location: opportunities.location,
      category: opportunities.category,
    });
    const terms = sql`plainto_tsquery('simple', ${parsedFilters.search})`;
    const orderBy = sort === 'closingDate'
      ? [asc(opportunities.closingDate), desc(opportunities.createdAt)]
      : sort === 'relevance' && parsedFilters.search
        ? [sql`ts_rank(${vector}, ${terms}) DESC`, desc(opportunities.closingDate)]
        : [desc(opportunities.createdAt), desc(opportunities.closingDate)];
    const listingQuery = getDatabase()
      .select()
      .from(opportunities)
      .where(and(...filters))
      .orderBy(...orderBy);
    if (pagination) {
      const where = and(...filters);
      const offset = (pagination.page - 1) * pagination.pageSize;
      const [items, [{ total }]] = await Promise.all([
        listingQuery.limit(pagination.pageSize).offset(offset),
        getDatabase()
          .select({ total: sql<number>`count(*)::int` })
          .from(opportunities)
          .where(where),
      ]);
      return { items, total };
    }

    const items = await listingQuery;
    return { items, total: items.length };
  },
};

export function createRecommendedOpportunityHandler(
  store: RecommendedOpportunityStore = databaseRecommendedOpportunityStore,
): RequestHandler {
  return async (request: Request, response: Response) => {
    const userId = getAuthenticatedUserId(request, response);
    if (!userId) return;

    const includeUnmatched = request.query.includeUnmatched === 'true';
    if (
      request.query.includeUnmatched !== undefined &&
      request.query.includeUnmatched !== 'true' &&
      request.query.includeUnmatched !== 'false'
    ) {
      response.status(400).json({ error: 'includeUnmatched must be true or false.' });
      return;
    }
    const page = parseInteger(request.query.page, 1, 1, 1_000_000);
    const pageSize = parseInteger(request.query.pageSize, 20, 1, 100);
    if (!page || !pageSize) {
      response.status(400).json({ error: 'Page and pageSize must be valid positive integers.' });
      return;
    }

    const profile = await store.findProfile(userId);
    if (!profile) {
      response.status(404).json({ error: 'Profile not found.' });
      return;
    }

    const parsedFilters = parseOpportunityListingFilters(request.query);
    if ('error' in parsedFilters) {
      response.status(400).json({ error: parsedFilters.error });
      return;
    }
    const sort = getOpportunityListingSort(
      request.query,
      Boolean(parsedFilters.filters.search),
    );
    if (!sort) {
      response.status(400).json({
        error: 'Sort must be relevance (with search), closingDate, or newest.',
      });
      return;
    }

    const listings = await store.list(
      parsedFilters.filters,
      sort,
      includeUnmatched ? { page, pageSize } : undefined,
    );
    const scored = listings.items.map((opportunity) => ({
      opportunity,
      ...buildOpportunityMatch(opportunity, profile),
    }));
    const results = includeUnmatched
      ? scored
      : scored
        .filter((item) => item.matchScore > 0)
        .sort((left, right) => sort === 'closingDate'
          ? (
            left.opportunity.closingDate.localeCompare(right.opportunity.closingDate) ||
            right.matchScore - left.matchScore)
          : (
            right.matchScore - left.matchScore ||
            left.opportunity.closingDate.localeCompare(right.opportunity.closingDate)));
    response.json({
      items: (includeUnmatched ? results : results.slice(0, 20))
        .map((item) => ({
          ...item,
          opportunity: toPublicOpportunity(item.opportunity),
        })),
      total: includeUnmatched ? listings.total : results.length,
      ...(includeUnmatched ? { page, pageSize } : {}),
      note: 'Profile matches are based on available details and do not guarantee an application outcome.',
    });
  };
}

const databasePublicOpportunityListStore: PublicOpportunityListStore = {
  async list(parsedFilters, page, pageSize, sort) {
    const filters = [
      eq(opportunities.status, 'published'),
      sql`${opportunities.closingDate} >= CURRENT_DATE`,
    ];
    addListingFilters(filters, parsedFilters);

    const where = and(...filters);
    const offset = (page - 1) * pageSize;
    const vector = buildOpportunitySearchVector({
      title: opportunities.title,
      organisation: opportunities.organisation,
      description: opportunities.description,
      location: opportunities.location,
      category: opportunities.category,
    });
    const terms = sql`plainto_tsquery('simple', ${parsedFilters.search})`;
    const orderBy = sort === 'closingDate'
      ? [asc(opportunities.closingDate), desc(opportunities.createdAt)]
      : sort === 'relevance' && parsedFilters.search
        ? [sql`ts_rank(${vector}, ${terms}) DESC`, desc(opportunities.closingDate)]
        : [desc(opportunities.createdAt), desc(opportunities.closingDate)];
    const [items, [{ total }]] = await Promise.all([
      getDatabase()
        .select()
        .from(opportunities)
        .where(where)
        .orderBy(...orderBy)
        .limit(pageSize)
        .offset(offset),
      getDatabase()
        .select({ total: sql<number>`count(*)::int` })
        .from(opportunities)
        .where(where),
    ]);
    return { items, total };
  },
};

export function createPublicOpportunityListHandler(
  store: PublicOpportunityListStore = databasePublicOpportunityListStore,
): RequestHandler {
  return async (request: Request, response: Response) => {
    const page = parseInteger(request.query.page, 1, 1, 1_000_000);
    const pageSize = parseInteger(request.query.pageSize, 20, 1, 100);
    if (!page || !pageSize) {
      response.status(400).json({ error: 'Page and pageSize must be valid positive integers.' });
      return;
    }

    const parsedFilters = parseOpportunityListingFilters(request.query);
    if ('error' in parsedFilters) {
      response.status(400).json({ error: parsedFilters.error });
      return;
    }
    const sort = getOpportunityListingSort(
      request.query,
      Boolean(parsedFilters.filters.search),
    );
    if (!sort) {
      response.status(400).json({
        error: 'Sort must be relevance (with search), closingDate, or newest.',
      });
      return;
    }
    const result = await store.list(parsedFilters.filters, page, pageSize, sort);
    response.json({
      ...result,
      items: result.items.map(toPublicOpportunity),
      page,
      pageSize,
    });
  };
}

const router = Router();

router.get('/recommended', authenticate, createRecommendedOpportunityHandler());

router.get('/', createPublicOpportunityListHandler());

router.get('/:id', async (request, response) => {
  const id = z.string().uuid().safeParse(request.params.id);
  if (!id.success) {
    response.status(400).json({ error: 'Opportunity ID is invalid.' });
    return;
  }
  const [opportunity] = await getDatabase()
    .select()
    .from(opportunities)
    .where(and(
      eq(opportunities.id, id.data),
      eq(opportunities.status, 'published'),
      sql`${opportunities.closingDate} >= CURRENT_DATE`,
    ))
    .limit(1);
  if (!opportunity) {
    response.status(404).json({ error: 'Opportunity not found.' });
    return;
  }
  response.json({ opportunity: toPublicOpportunity(opportunity) });
});

router.use(createOpportunityWriteRouter());

export default router;
