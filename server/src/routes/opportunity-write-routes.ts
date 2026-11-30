import { eq } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import { opportunities } from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import {
  recordNewOpportunityNotifications,
  requestClosingReminderSync,
} from '../services/notification-service.js';
import { toPublicOpportunity } from '../services/opportunity-api-response.js';
import { opportunityCategorySchema as categorySchema } from '../services/opportunity-query.js';
import { getAuthenticatedUserId, isValidIsoDate } from './route-utils.js';

type Opportunity = typeof opportunities.$inferSelect;
type OpportunityInsert = typeof opportunities.$inferInsert;
type OpportunityUpdate = Partial<OpportunityInsert>;

const httpsUrlSchema = z.string().url().refine((value) => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
});

const opportunityFieldsSchema = z.object({
  title: z.string().trim().min(3).max(250),
  description: z.string().trim().min(10),
  category: categorySchema,
  organisation: z.string().trim().min(2).max(200),
  organizationId: z.string().uuid().nullable().optional(),
  requirements: z.array(z.string().trim().min(1).max(500)).max(50),
  educationRequirements: z.array(z.string().trim().min(1).max(250)).max(30),
  skillsRequirements: z.array(z.string().trim().min(1).max(150)).max(50),
  location: z.string().trim().min(2).max(200),
  openingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  closingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fundingBenefits: z.string().trim().max(5000).nullable().optional(),
  applicationInstructions: z.string().trim().max(5000).nullable().optional(),
  officialApplicationUrl: httpsUrlSchema,
  sourceName: z.string().trim().max(200).nullable().optional(),
  sourceUrl: httpsUrlSchema.nullable().optional(),
  advertUrl: httpsUrlSchema.nullable().optional(),
  status: z.enum(['draft', 'published', 'closed']).optional(),
});

const opportunityInputSchema = opportunityFieldsSchema.extend({
  requirements: opportunityFieldsSchema.shape.requirements.default([]),
  educationRequirements: opportunityFieldsSchema.shape.educationRequirements.default([]),
  skillsRequirements: opportunityFieldsSchema.shape.skillsRequirements.default([]),
}).strict();

const opportunityPatchSchema = opportunityFieldsSchema.partial().strict().refine(
  (value) => Object.keys(value).length > 0,
  'At least one field is required.',
);

export interface OpportunityWriteStore {
  findOpportunity(id: string): Promise<Opportunity | undefined>;
  createOpportunity(values: OpportunityInsert): Promise<Opportunity | undefined>;
  updateOpportunity(id: string, values: OpportunityUpdate): Promise<Opportunity | undefined>;
}

export interface OpportunityWriteDependencies {
  authenticate: RequestHandler;
  store: OpportunityWriteStore;
  notifyPublished(opportunity: Opportunity): Promise<void>;
  requestDeadlineReminderSync(): void;
}

const databaseStore: OpportunityWriteStore = {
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
  async notifyPublished(opportunity) {
    await recordNewOpportunityNotifications(opportunity);
  },
  requestDeadlineReminderSync: requestClosingReminderSync,
};

export function createOpportunityWriteRouter(
  dependencies: OpportunityWriteDependencies = defaultDependencies,
) {
  const router = Router();

  router.post('/', dependencies.authenticate, async (request, response, next) => {
    const userId = getAuthenticatedUserId(request, response);
    const actor = request.authenticatedUser;
    if (!userId || !actor) return;
    if (actor.role !== 'admin') {
      response.status(403).json({ error: 'Only an administrator can create opportunities.' });
      return;
    }

    const input = opportunityInputSchema.safeParse(request.body);
    if (
      !input.success ||
      !isValidIsoDate(input.data?.closingDate ?? '') ||
      (typeof input.data?.openingDate === 'string' &&
        !isValidIsoDate(input.data.openingDate))
    ) {
      response.status(400).json({ error: 'Opportunity details are invalid.' });
      return;
    }

    const organizationId = input.data.organizationId ?? null;

    try {
      const opportunity = await dependencies.store.createOpportunity({
        ...input.data,
        organizationId,
        status: input.data.status ?? 'draft',
      });
      if (opportunity?.status === 'published') {
        dependencies.requestDeadlineReminderSync();
        await dependencies.notifyPublished(opportunity);
      }
      response.status(201).json({
        opportunity: opportunity ? toPublicOpportunity(opportunity) : opportunity,
      });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:id', dependencies.authenticate, async (request, response, next) => {
    const userId = getAuthenticatedUserId(request, response);
    const actor = request.authenticatedUser;
    if (!userId || !actor) return;
    if (actor.role !== 'admin') {
      response.status(403).json({ error: 'Only an administrator can modify opportunities.' });
      return;
    }

    const id = z.string().uuid().safeParse(request.params.id);
    const input = opportunityPatchSchema.safeParse(request.body);
    if (
      !id.success ||
      !input.success ||
      (input.data.closingDate !== undefined && !isValidIsoDate(input.data.closingDate)) ||
      (typeof input.data.openingDate === 'string' && !isValidIsoDate(input.data.openingDate))
    ) {
      response.status(400).json({ error: 'Opportunity ID or details are invalid.' });
      return;
    }

    const existing = await dependencies.store.findOpportunity(id.data);
    if (!existing) {
      response.status(404).json({ error: 'Opportunity not found.' });
      return;
    }

    try {
      const opportunity = await dependencies.store.updateOpportunity(id.data, {
        ...input.data,
        updatedAt: new Date(),
      });
      if (
        opportunity?.status === 'published' &&
        (
          existing.status !== 'published' ||
          (
            input.data.closingDate !== undefined &&
            existing.closingDate !== opportunity.closingDate
          )
        )
      ) {
        dependencies.requestDeadlineReminderSync();
      }
      if (
        opportunity?.status === 'published' &&
        existing.status !== 'published'
      ) {
        await dependencies.notifyPublished(opportunity);
      }
      response.json({
        opportunity: opportunity ? toPublicOpportunity(opportunity) : opportunity,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
