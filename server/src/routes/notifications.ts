import { and, desc, eq, isNull } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import { notifications } from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { getAuthenticatedUserId, parseInteger } from './route-utils.js';

const router = Router();
router.use(authenticate);

router.get('/', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const limit = parseInteger(request.query.limit, 50, 1, 100);
  if (!limit) {
    response.status(400).json({ error: 'Limit must be between 1 and 100.' });
    return;
  }
  const items = await getDatabase()
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
  response.json({ items, delivery: 'in-app' });
});

router.patch('/read-all', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const items = await getDatabase()
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  response.json({ updated: items.length });
});

router.patch('/:id/read', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const id = z.string().uuid().safeParse(request.params.id);
  if (!id.success) {
    response.status(400).json({ error: 'Notification ID is invalid.' });
    return;
  }
  const [notification] = await getDatabase()
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(
      eq(notifications.id, id.data),
      eq(notifications.userId, userId),
    ))
    .returning();
  if (!notification) {
    response.status(404).json({ error: 'Notification not found.' });
    return;
  }
  response.json({ notification });
});

export default router;
