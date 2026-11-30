import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import { notifications, opportunities } from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { getAuthenticatedUserId, parseInteger } from './route-utils.js';

type NotificationRecord = typeof notifications.$inferSelect;
export type NotificationListItem = NotificationRecord & {
  opportunityStatus: typeof opportunities.$inferSelect.status | null;
  opportunityClosingDate: string | null;
};

export type NotificationStore = {
  list(userId: string, limit: number, offset: number): Promise<NotificationListItem[]>;
  countUnread(userId: string): Promise<number>;
  markAllRead(userId: string, readAt: Date): Promise<number>;
  markRead(userId: string, notificationId: string, readAt: Date):
    Promise<NotificationRecord | undefined>;
  delete(userId: string, notificationId: string): Promise<boolean>;
};

const databaseNotificationStore: NotificationStore = {
  async list(userId, limit, offset) {
    const rows = await getDatabase()
      .select()
      .from(notifications)
      .leftJoin(opportunities, eq(notifications.opportunityId, opportunities.id))
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(limit)
      .offset(offset);
    return rows.map(({ notifications: notification, opportunities: opportunity }) => ({
      ...notification,
      opportunityStatus: opportunity?.status ?? null,
      opportunityClosingDate: opportunity?.closingDate ?? null,
    }));
  },
  async countUnread(userId) {
    const [result] = await getDatabase()
      .select({ unreadCount: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
      ));
    return result?.unreadCount ?? 0;
  },
  async markAllRead(userId, readAt) {
    const items = await getDatabase()
      .update(notifications)
      .set({ readAt })
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
      .returning({ id: notifications.id });
    return items.length;
  },
  async markRead(userId, notificationId, readAt) {
    const [notification] = await getDatabase()
      .update(notifications)
      .set({ readAt })
      .where(and(
        eq(notifications.id, notificationId),
        eq(notifications.userId, userId),
      ))
      .returning();
    return notification;
  },
  async delete(userId, notificationId) {
    const [deleted] = await getDatabase()
      .delete(notifications)
      .where(and(
        eq(notifications.id, notificationId),
        eq(notifications.userId, userId),
      ))
      .returning({ id: notifications.id });
    return Boolean(deleted);
  },
};

export function createNotificationsRouter(
  store: NotificationStore = databaseNotificationStore,
  authenticateUser: RequestHandler = authenticate,
): Router {
  const router = Router();
  router.use(authenticateUser);

  router.get('/', async (request, response) => {
    const userId = getAuthenticatedUserId(request, response);
    if (!userId) return;
    const limit = parseInteger(request.query.limit, 50, 1, 100);
    if (!limit) {
      response.status(400).json({ error: 'Limit must be between 1 and 100.' });
      return;
    }
    const offset = parseInteger(request.query.offset, 0, 0, 1_000_000_000);
    if (offset === undefined) {
      response.status(400).json({ error: 'Offset must be a non-negative integer.' });
      return;
    }
    const [rows, unreadCount] = await Promise.all([
      store.list(userId, limit + 1, offset),
      store.countUnread(userId),
    ]);
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    response.json({
      items,
      delivery: 'in-app',
      hasMore,
      nextOffset: hasMore ? offset + limit : null,
      unreadCount,
    });
  });

  router.patch('/read-all', async (request, response) => {
    const userId = getAuthenticatedUserId(request, response);
    if (!userId) return;
    const updated = await store.markAllRead(userId, new Date());
    response.json({ updated });
  });

  router.patch('/:id/read', async (request, response) => {
    const userId = getAuthenticatedUserId(request, response);
    if (!userId) return;
    const id = z.string().uuid().safeParse(request.params.id);
    if (!id.success) {
      response.status(400).json({ error: 'Notification ID is invalid.' });
      return;
    }
    const notification = await store.markRead(userId, id.data, new Date());
    if (!notification) {
      response.status(404).json({ error: 'Notification not found.' });
      return;
    }
    response.json({ notification });
  });

  router.delete('/:id', async (request, response) => {
    const userId = getAuthenticatedUserId(request, response);
    if (!userId) return;
    const id = z.string().uuid().safeParse(request.params.id);
    if (!id.success) {
      response.status(400).json({ error: 'Notification ID is invalid.' });
      return;
    }
    if (!await store.delete(userId, id.data)) {
      response.status(404).json({ error: 'Notification not found.' });
      return;
    }
    response.status(204).end();
  });

  return router;
}

export default createNotificationsRouter();
