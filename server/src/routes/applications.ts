import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import {
  applicationChecklists,
  applications,
  opportunities,
} from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { toPublicOpportunity } from '../services/opportunity-api-response.js';
import { getAuthenticatedUserId, isValidIsoDate } from './route-utils.js';

const statusSchema = z.enum([
  'Interested',
  'Preparing',
  'Applied',
  'Interview',
  'Successful',
  'Unsuccessful',
]);

const router = Router();
router.use(authenticate);

async function findOwnedApplication(applicationId: string, userId: string) {
  const [application] = await getDatabase()
    .select()
    .from(applications)
    .where(and(
      eq(applications.id, applicationId),
      eq(applications.userId, userId),
    ))
    .limit(1);
  return application;
}

router.get('/', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const rows = await getDatabase()
    .select({ application: applications, opportunity: opportunities })
    .from(applications)
    .innerJoin(opportunities, eq(applications.opportunityId, opportunities.id))
    .where(eq(applications.userId, userId))
    .orderBy(asc(applications.createdAt));
  const ids = rows.map(({ application }) => application.id);
  const checklistRows = ids.length
    ? await getDatabase()
      .select()
      .from(applicationChecklists)
      .where(inArray(applicationChecklists.applicationId, ids))
    : [];
  const checklistByApplication = new Map<string, typeof checklistRows>();
  for (const item of checklistRows) {
    const items = checklistByApplication.get(item.applicationId) ?? [];
    items.push(item);
    checklistByApplication.set(item.applicationId, items);
  }
  response.json({
    items: rows.map(({ application, opportunity }) => ({
      application,
      opportunity: toPublicOpportunity(opportunity),
      checklist: checklistByApplication.get(application.id) ?? [],
    })),
  });
});

router.post('/', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const input = z.object({ opportunityId: z.string().uuid() }).safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: 'Opportunity ID is invalid.' });
    return;
  }
  const [opportunity] = await getDatabase()
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(and(
      eq(opportunities.id, input.data.opportunityId),
      eq(opportunities.status, 'published'),
      sql`${opportunities.closingDate} >= CURRENT_DATE`,
    ))
    .limit(1);
  if (!opportunity) {
    response.status(404).json({ error: 'Opportunity not found.' });
    return;
  }
  const [application] = await getDatabase()
    .insert(applications)
    .values({ userId, opportunityId: opportunity.id })
    .onConflictDoNothing()
    .returning();
  response.status(application ? 201 : 200).json({
    application: application ?? (await getDatabase()
      .select()
      .from(applications)
      .where(and(
        eq(applications.userId, userId),
        eq(applications.opportunityId, opportunity.id),
      ))
      .limit(1))[0],
  });
});

router.patch('/:id', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const id = z.string().uuid().safeParse(request.params.id);
  const input = z.object({
    status: statusSchema.optional(),
    applicationDate: z.string()
      .refine(isValidIsoDate, 'Application date must be a valid YYYY-MM-DD date.')
      .nullable()
      .optional(),
    notes: z.string().max(5000).nullable().optional(),
  }).strict().refine((value) => Object.keys(value).length > 0).safeParse(request.body);
  if (!id.success || !input.success) {
    response.status(400).json({ error: 'Application details are invalid.' });
    return;
  }
  if (!await findOwnedApplication(id.data, userId)) {
    response.status(404).json({ error: 'Application tracker entry not found.' });
    return;
  }
  const [application] = await getDatabase()
    .update(applications)
    .set({ ...input.data, updatedAt: new Date() })
    .where(and(
      eq(applications.id, id.data),
      eq(applications.userId, userId),
    ))
    .returning();
  response.json({
    application,
    note: 'Tracker status is user-reported; this does not submit an external application.',
  });
});

router.delete('/:id', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const id = z.string().uuid().safeParse(request.params.id);
  if (!id.success) {
    response.status(400).json({ error: 'Application tracker entry is invalid.' });
    return;
  }
  const [deleted] = await getDatabase()
    .delete(applications)
    .where(and(
      eq(applications.id, id.data),
      eq(applications.userId, userId),
    ))
    .returning({ id: applications.id });
  if (!deleted) {
    response.status(404).json({ error: 'Application tracker entry not found.' });
    return;
  }
  response.status(204).end();
});

router.put('/:id/checklist', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const id = z.string().uuid().safeParse(request.params.id);
  const input = z.array(z.object({
    taskTitle: z.string().trim().min(1).max(250),
    isCompleted: z.boolean().default(false),
  })).max(50).safeParse(request.body);
  if (!id.success || !input.success) {
    response.status(400).json({ error: 'Checklist details are invalid.' });
    return;
  }
  if (!await findOwnedApplication(id.data, userId)) {
    response.status(404).json({ error: 'Application tracker entry not found.' });
    return;
  }
  const items = await getDatabase().transaction(async (transaction) => {
    await transaction
      .delete(applicationChecklists)
      .where(eq(applicationChecklists.applicationId, id.data));
    if (input.data.length === 0) return [];
    return transaction
      .insert(applicationChecklists)
      .values(input.data.map((item) => ({ ...item, applicationId: id.data })))
      .returning();
  });
  response.json({ items });
});

export default router;
