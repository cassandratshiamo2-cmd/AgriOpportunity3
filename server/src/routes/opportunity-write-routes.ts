import { and, eq } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import { opportunities, organizationMemberships } from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { recordNewOpportunityNotifications } from '../services/notification-service.js';
import { opportunityCategorySchema as categorySchema } from '../services/opportunity-query.js';
import { getAuthenticatedUserId, isValidIsoDate } from './route-utils.js';

type Opportunity = typeof opportunities.$inferSelect;
type OpportunityInsert = typeof opportunities.$inferInsert;
type OpportunityUpdate = Partial<OpportunityInsert>;

const opportunityInputSchema = z.object({
  title: z.string().trim().min(3).max(250),
  description: z.string().trim().min(10),
  category: categorySchema,
  organisation: z.string().trim().min(2).max(200),
  organizationId: z.string().uuid().nullable().optional(),
  requirements: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  educationRequirements: z.array(z.string().trim().min(1).max(250)).max(30).default([]),
  eligibilityRequirements: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  skillsRequirements: z.array(z.string().trim().min(1).max(150)).max(50).default([]),
  location: z.string().trim().min(2).max(200),
  closingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  officialApplicationUrl: z.string().url().refine((value) => new URL(value).protocol === 'https:'),
  sourceName: z.string().trim().max(200).nullable().optional(),
  sourceUrl: z.string().url().refine((value) => new URL(value).protocol === 'https:').nullable().optional(),
  status: z.enum(['draft', 'published', 'closed']).optional(),
});

const opportunityPatchSchema = opportunityInputSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'At least one field is required.',
);

export interface OpportunityWriteStore {
  hasOrganizationMembership(userId: string, organizationId: string): Promise<boolean>;
  findOpportunity(id: string): Promise<Opportunity | undefined>;
  createOpportunity(values: OpportunityInsert): Promise<Opportunity | undefined>;
  updateOpportunity(id: string, values: OpportunityUpdate): Promise<Opportunity | undefined>;
}

export interface OpportunityWriteDependencies {
  authenticate: RequestHandler;
  store: OpportunityWriteStore;
  notifyPublished(opportunity: Opportunity): Promise<void>;
}

const databaseStore: OpportunityWriteStore = {
  async hasOrganizationMembership(userId, organizationId) {
    const [membership] = await getDatabase()
      .select({ id: organizationMemberships.id })
      .from(organizationMemberships)
      .where(and(
        eq(organizationMemberships.organizationId, organizationId),
        eq(organizationMemberships.userId, userId),
      ))
      .limit(1);
    return Boolean(membership);
  },

  async findOpportunity(id) {
    const [opportunity] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, id))
      .limit(1);
    return opportunity;
  },

  async createOpportunity(values) {
    const [opportunity] = await getDatabase()
      .insert(opportunities)
      .values(values)
      .returning();
    return opportunity;
  },

  async updateOpportunity(id, values) {
    const [opportunity] = await getDatabase()
      .update(opportunities)
      .set(values)
      .where(eq(opportunities.id, id))
      .returning();
    return opportunity;
  },
};

const defaultDependencies: OpportunityWriteDependencies = {
  authenticate,
  store: databaseStore,
  notifyPublished: recordNewOpportunityNotifications,
};

export function createOpportunityWriteRouter(
  dependencies: OpportunityWriteDependencies = defaultDependencies,
) {
  const router = Router();

  router.post('/', dependencies.authenticate, async (request, response, next) => {
    const userId = getAuthenticatedUserId(request, response);
    const actor = request.authenticatedUser;
    if (!userId || !actor) return;

    const input = opportunityInputSchema.safeParse(request.body);
    if (!input.success || !isValidIsoDate(input.data?.closingDate ?? '')) {
      response.status(400).json({ error: 'Opportunity details are invalid.' });
      return;
    }

    const organizationId = input.data.organizationId ?? null;
    if (actor.role !== 'admin' && input.data.status === 'published') {
      response.status(403).json({ error: 'Only an administrator can publish opportunities.' });
      return;
    }
    if (
      actor.role !== 'admin' &&
      (!organizationId ||
        !await dependencies.store.hasOrganizationMembership(userId, organizationId))
    ) {
      response.status(403).json({ error: 'You cannot manage listings for this organization.' });
      return;
    }

    try {
      const opportunity = await dependencies.store.createOpportunity({
        ...input.data,
        organizationId,
        status: input.data.status ?? 'draft',
      });
      if (opportunity?.status === 'published' && actor.role === 'admin') {
        await dependencies.notifyPublished(opportunity);
      }
      response.status(201).json({ opportunity });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:id', dependencies.authenticate, async (request, response, next) => {
    const userId = getAuthenticatedUserId(request, response);
    const actor = request.authenticatedUser;
    if (!userId || !actor) return;

    const id = z.string().uuid().safeParse(request.params.id);
    const input = opportunityPatchSchema.safeParse(request.body);
    if (
      !id.success ||
      !input.success ||
      (input.data.closingDate !== undefined && !isValidIsoDate(input.data.closingDate))
    ) {
      response.status(400).json({ error: 'Opportunity ID or details are invalid.' });
      return;
    }

    const existing = await dependencies.store.findOpportunity(id.data);
    if (!existing) {
      response.status(404).json({ error: 'Opportunity not found.' });
      return;
    }

    if (actor.role !== 'admin') {
      if (existing.status === 'published') {
        response.status(403).json({ error: 'Published listings can only be modified by an administrator.' });
        return;
      }
      if (input.data.status === 'published') {
        response.status(403).json({ error: 'Only an administrator can publish opportunities.' });
        return;
      }
      const targetOrganizationId = input.data.organizationId === undefined
        ? existing.organizationId
        : input.data.organizationId;
      if (
        targetOrganizationId !== existing.organizationId ||
        !existing.organizationId ||
        !await dependencies.store.hasOrganizationMembership(userId, existing.organizationId)
      ) {
        response.status(403).json({ error: 'You cannot manage this opportunity.' });
        return;
      }
    }

    try {
      const opportunity = await dependencies.store.updateOpportunity(id.data, {
        ...input.data,
        updatedAt: new Date(),
      });
      if (
        opportunity?.status === 'published' &&
        existing.status !== 'published' &&
        actor.role === 'admin'
      ) {
        await dependencies.notifyPublished(opportunity);
      }
      response.json({ opportunity });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
