import { z } from 'zod';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';

import { getDatabase } from '../db/client.js';
import {
  applications,
  notifications,
  opportunities,
  opportunityDiscoveryCandidates,
  savedOpportunities,
} from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/require-role.js';
import { opportunityStatus } from '../db/schema/opportunities.js';
import { toPublicOpportunity } from '../services/opportunity-api-response.js';
import { parseInteger } from './route-utils.js';

type OpportunityStatus = typeof opportunityStatus.enumValues[number];
type Opportunity = typeof opportunities.$inferSelect;

export interface AdminOpportunityListStore {
  list(
    status: OpportunityStatus | undefined,
    page: number,
    pageSize: number,
    search?: string,
  ): Promise<{ items: Opportunity[]; total: number }>;
  deleteOpportunity(id: string): Promise<DeleteOpportunityResult>;
}

export type OpportunityDependencyCounts = {
  applications: number;
  savedOpportunities: number;
  notifications: number;
  discoveryCandidates: number;
};

export type DeleteOpportunityResult =
  | { status: 'deleted' }
  | { status: 'not_found' }
  | { status: 'not_deletable' }
  | { status: 'dependent_records'; dependentRecords: OpportunityDependencyCounts };

const deletableOpportunityStatuses: OpportunityStatus[] = ['draft', 'closed'];

export function canDeleteOpportunity(status: OpportunityStatus): boolean {
  return deletableOpportunityStatuses.includes(status);
}

const databaseStore: AdminOpportunityListStore = {
  async list(status, page, pageSize, search) {
    const filters = status ? [eq(opportunities.status, status)] : [];
    if (search) {
      const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      filters.push(or(
        ilike(opportunities.title, pattern),
        ilike(opportunities.organisation, pattern),
        ilike(opportunities.location, pattern),
      )!);
    }
    const where = filters.length ? and(...filters) : undefined;
    const offset = (page - 1) * pageSize;
    const [items, [{ total }]] = await Promise.all([
      getDatabase()
        .select()
        .from(opportunities)
        .where(where)
        .orderBy(desc(opportunities.updatedAt), desc(opportunities.createdAt))
        .limit(pageSize)
        .offset(offset),
      getDatabase()
        .select({ total: sql<number>`count(*)::int` })
        .from(opportunities)
        .where(where),
    ]);
    return { items, total };
  },

  async deleteOpportunity(id) {
    return getDatabase().transaction(async (transaction) => {
      const [opportunity] = await transaction
        .select({ id: opportunities.id, status: opportunities.status })
        .from(opportunities)
        .where(eq(opportunities.id, id))
        .for('update');
      if (!opportunity) return { status: 'not_found' };
      if (!canDeleteOpportunity(opportunity.status)) return { status: 'not_deletable' };

      const [counts] = await transaction
        .select({
          applications: sql<number>`(
            SELECT count(*)::int
            FROM ${applications}
            WHERE ${applications.opportunityId} = ${id}
          )`,
          savedOpportunities: sql<number>`(
            SELECT count(*)::int
            FROM ${savedOpportunities}
            WHERE ${savedOpportunities.opportunityId} = ${id}
          )`,
          notifications: sql<number>`(
            SELECT count(*)::int
            FROM ${notifications}
            WHERE ${notifications.opportunityId} = ${id}
          )`,
          discoveryCandidates: sql<number>`(
            SELECT count(*)::int
            FROM ${opportunityDiscoveryCandidates}
            WHERE ${opportunityDiscoveryCandidates.opportunityId} = ${id}
          )`,
        })
        .from(opportunities)
        .where(eq(opportunities.id, id))
        .limit(1);
      if (!counts) return { status: 'not_found' };

      const dependentRecords = {
        applications: Number(counts.applications),
        savedOpportunities: Number(counts.savedOpportunities),
        notifications: Number(counts.notifications),
        discoveryCandidates: Number(counts.discoveryCandidates),
      };
      if (Object.values(dependentRecords).some((count) => count > 0)) {
        return { status: 'dependent_records', dependentRecords };
      }

      const [deleted] = await transaction
        .delete(opportunities)
        .where(and(
          eq(opportunities.id, id),
          inArray(opportunities.status, deletableOpportunityStatuses),
        ))
        .returning({ id: opportunities.id });
      return deleted ? { status: 'deleted' } : { status: 'not_deletable' };
    });
  },
};

export function createAdminOpportunityRouter(
  store: AdminOpportunityListStore = databaseStore,
  authentication: RequestHandler = authenticate,
) {
  const router = Router();
  router.use(authentication, requireRole('admin'));

  router.get('/', async (request, response) => {
    const page = parseInteger(request.query.page, 1, 1, 1_000_000);
    const pageSize = parseInteger(request.query.pageSize, 100, 1, 100);
    const statusValue = request.query.status;
    const searchValue = request.query.search;
    const status = statusValue === undefined
      ? undefined
      : opportunityStatus.enumValues.find((value) => value === statusValue);
    const search = typeof searchValue === 'string' ? searchValue.trim() : undefined;
    if (
      !page ||
      !pageSize ||
      (statusValue !== undefined && !status) ||
      (searchValue !== undefined &&
        (typeof searchValue !== 'string' || (search?.length ?? 0) > 100))
    ) {
      response.status(400).json({ error: 'Opportunity list filters are invalid.' });
      return;
    }

    const result = await store.list(status, page, pageSize, search || undefined);
    response.json({
      ...result,
      items: result.items.map(toPublicOpportunity),
      page,
      pageSize,
    });
  });

  router.delete('/:id', async (request, response) => {
    const id = z.string().uuid().safeParse(request.params.id);
    if (!id.success) {
      response.status(400).json({ error: 'Opportunity ID is invalid.' });
      return;
    }

    const result = await store.deleteOpportunity(id.data);
    if (result.status === 'not_found') {
      response.status(404).json({ error: 'Opportunity not found.' });
      return;
    }
    if (result.status === 'not_deletable') {
      response.status(409).json({
        error: 'Only draft or archived opportunities can be permanently deleted.',
      });
      return;
    }
    if (result.status === 'dependent_records') {
      const { applications, savedOpportunities, notifications, discoveryCandidates } =
        result.dependentRecords;
      const relatedRecordSummary = [
        applications ? `${applications} application${applications === 1 ? '' : 's'}` : null,
        savedOpportunities
          ? `${savedOpportunities} saved opportunity record${savedOpportunities === 1 ? '' : 's'}`
          : null,
        notifications ? `${notifications} notification${notifications === 1 ? '' : 's'}` : null,
        discoveryCandidates
          ? `${discoveryCandidates} discovery review record${discoveryCandidates === 1 ? '' : 's'}`
          : null,
      ].filter((summary): summary is string => summary !== null);
      response.status(409).json({
        error: `Cannot permanently delete this opportunity because it has related ${relatedRecordSummary.join(', ')}.`,
        dependentRecords: result.dependentRecords,
      });
      return;
    }
    response.status(204).end();
  });

  return router;
}
