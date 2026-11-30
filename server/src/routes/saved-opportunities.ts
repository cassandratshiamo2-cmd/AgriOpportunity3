import { and, desc, eq, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import { opportunities, savedOpportunities } from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { requestClosingReminderSync } from '../services/notification-service.js';
import { toPublicOpportunity } from '../services/opportunity-api-response.js';
import { getAuthenticatedUserId } from './route-utils.js';

const router = Router();
router.use(authenticate);

router.get('/', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const items = await getDatabase()
    .select({ savedAt: savedOpportunities.createdAt, opportunity: opportunities })
    .from(savedOpportunities)
    .innerJoin(opportunities, eq(savedOpportunities.opportunityId, opportunities.id))
    .where(and(
      eq(savedOpportunities.userId, userId),
      eq(opportunities.status, 'published'),
      sql`${opportunities.closingDate} >= CURRENT_DATE`,
    ))
    .orderBy(desc(savedOpportunities.createdAt));
  response.json({
    items: items.map((item) => ({
      ...item,
      opportunity: toPublicOpportunity(item.opportunity),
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
  const [saved] = await getDatabase()
    .insert(savedOpportunities)
    .values({ userId, opportunityId: opportunity.id })
    .onConflictDoNothing()
    .returning();
  if (saved) requestClosingReminderSync();
  response.status(saved ? 201 : 200).json({ saved: true });
});

router.delete('/:opportunityId', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const id = z.string().uuid().safeParse(request.params.opportunityId);
  if (!id.success) {
    response.status(400).json({ error: 'Opportunity ID is invalid.' });
    return;
  }
  await getDatabase()
    .delete(savedOpportunities)
    .where(and(
      eq(savedOpportunities.userId, userId),
      eq(savedOpportunities.opportunityId, id.data),
    ));
  response.status(204).end();
});

export default router;
