import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RequestHandler } from 'express';
import express from 'express';
import test from 'node:test';

import {
  createNotificationsRouter,
  type NotificationListItem,
  type NotificationStore,
} from '../src/routes/notifications.js';

const firstUserId = '00000000-0000-4000-8000-000000000001';
const secondUserId = '00000000-0000-4000-8000-000000000002';

function makeNotification(
  id: string,
  userId: string,
  readAt: Date | null,
  createdAt: Date,
  opportunityStatus: NotificationListItem['opportunityStatus'] = 'published',
  opportunityClosingDate: string | null = null,
): NotificationListItem {
  return {
    id,
    userId,
    opportunityId: null,
    type: 'new_match',
    title: 'Agricultural opportunity',
    body: 'Review this opportunity.',
    dedupeKey: `new-match:${id}`,
    readAt,
    createdAt,
    opportunityStatus,
    opportunityClosingDate,
  };
}

function makeMemoryStore(initialItems: NotificationListItem[]) {
  const items = new Map(initialItems.map((item) => [item.id, { ...item }]));
  const store: NotificationStore = {
    async list(userId, limit, offset) {
      return [...items.values()]
        .filter((item) => item.userId === userId)
        .sort((first, second) => second.createdAt.getTime() - first.createdAt.getTime())
        .slice(offset, offset + limit);
    },
    async countUnread(userId) {
      return [...items.values()]
        .filter((item) => item.userId === userId && item.readAt === null)
        .length;
    },
    async markAllRead(userId, readAt) {
      let updated = 0;
      for (const [id, item] of items) {
        if (item.userId === userId && item.readAt === null) {
          items.set(id, { ...item, readAt });
          updated += 1;
        }
      }
      return updated;
    },
    async markRead(userId, id, readAt) {
      const item = items.get(id);
      if (!item || item.userId !== userId) return undefined;
      const updated = { ...item, readAt };
      items.set(id, updated);
      return updated;
    },
    async delete(userId, id) {
      const item = items.get(id);
      if (!item || item.userId !== userId) return false;
      return items.delete(id);
    },
  };
  return { store, items };
}

async function startNotificationsServer(
  store: NotificationStore,
  context: test.TestContext,
) {
  const app = express();
  const authenticate: RequestHandler = (request, response, next) => {
    const userId = request.header('x-test-user-id');
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    request.authenticatedUser = {
      id: userId,
      email: `${userId}@example.invalid`,
      role: 'user',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    next();
  };
  app.use('/notifications', createNotificationsRouter(store, authenticate));

  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await listening;
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}/notifications`;
}

function userHeaders(userId: string): HeadersInit {
  return { 'x-test-user-id': userId };
}

test('notification history includes old, archived, and expired opportunities', async (context) => {
  const archived = makeNotification(
    '00000000-0000-4000-8000-000000000011',
    firstUserId,
    null,
    new Date('2000-01-01T00:00:00.000Z'),
    'closed',
  );
  const expired = makeNotification(
    '00000000-0000-4000-8000-000000000012',
    firstUserId,
    new Date('2001-01-01T00:00:00.000Z'),
    new Date('2000-01-02T00:00:00.000Z'),
    'published',
    '2000-01-01',
  );
  const { store } = makeMemoryStore([archived, expired]);
  const url = await startNotificationsServer(store, context);

  const response = await fetch(`${url}?limit=100`, {
    headers: userHeaders(firstUserId),
  });
  assert.equal(response.status, 200);
  const body = await response.json() as {
    items: NotificationListItem[];
    hasMore: boolean;
    nextOffset: number | null;
    unreadCount: number;
  };
  assert.deepEqual(body.items.map(({ id }) => id), [expired.id, archived.id]);
  assert.equal(body.items[1].opportunityStatus, 'closed');
  assert.equal(body.items[0].opportunityClosingDate, '2000-01-01');
  assert.equal(body.hasMore, false);
  assert.equal(body.nextOffset, null);
  assert.equal(body.unreadCount, 1);
});

test('older notification history remains pageable beyond the first page', async (context) => {
  const items = [1, 2, 3].map((day) => makeNotification(
    `00000000-0000-4000-8000-00000000001${day}`,
    firstUserId,
    null,
    new Date(`2000-01-0${day}T00:00:00.000Z`),
    day === 1 ? 'closed' : 'published',
    day === 2 ? '2000-01-01' : null,
  ));
  const { store } = makeMemoryStore(items);
  const url = await startNotificationsServer(store, context);

  const firstPage = await fetch(`${url}?limit=2`, {
    headers: userHeaders(firstUserId),
  });
  const firstPageBody = await firstPage.json() as {
    items: NotificationListItem[];
    hasMore: boolean;
    nextOffset: number | null;
    unreadCount: number;
  };
  assert.deepEqual(firstPageBody.items.map(({ id }) => id), [items[2].id, items[1].id]);
  assert.equal(firstPageBody.hasMore, true);
  assert.equal(firstPageBody.nextOffset, 2);
  assert.equal(firstPageBody.unreadCount, 3);

  const secondPage = await fetch(`${url}?limit=2&offset=${firstPageBody.nextOffset}`, {
    headers: userHeaders(firstUserId),
  });
  const secondPageBody = await secondPage.json() as {
    items: NotificationListItem[];
    hasMore: boolean;
    nextOffset: number | null;
  };
  assert.deepEqual(secondPageBody.items.map(({ id }) => id), [items[0].id]);
  assert.equal(secondPageBody.hasMore, false);
});

test('users can delete only their own read or unread notification and retain other history', async (context) => {
  const readId = '00000000-0000-4000-8000-000000000021';
  const unreadId = '00000000-0000-4000-8000-000000000022';
  const otherUserId = '00000000-0000-4000-8000-000000000023';
  const { store, items } = makeMemoryStore([
    makeNotification(
      readId,
      firstUserId,
      new Date('2026-02-01T00:00:00.000Z'),
      new Date('2026-01-01T00:00:00.000Z'),
    ),
    makeNotification(
      unreadId,
      firstUserId,
      null,
      new Date('2026-01-02T00:00:00.000Z'),
    ),
    makeNotification(
      otherUserId,
      secondUserId,
      null,
      new Date('2026-01-03T00:00:00.000Z'),
    ),
  ]);
  const url = await startNotificationsServer(store, context);

  const deleteRead = await fetch(`${url}/${readId}`, {
    method: 'DELETE',
    headers: userHeaders(firstUserId),
  });
  assert.equal(deleteRead.status, 204);
  const afterFirstDelete = await fetch(url, { headers: userHeaders(firstUserId) });
  const afterFirstBody = await afterFirstDelete.json() as {
    items: NotificationListItem[];
    unreadCount: number;
  };
  assert.deepEqual(afterFirstBody.items.map(({ id }) => id), [unreadId]);
  assert.equal(afterFirstBody.unreadCount, 1);

  const deleteUnread = await fetch(`${url}/${unreadId}`, {
    method: 'DELETE',
    headers: userHeaders(firstUserId),
  });
  assert.equal(deleteUnread.status, 204);
  const afterRefresh = await fetch(url, { headers: userHeaders(firstUserId) });
  const afterRefreshBody = await afterRefresh.json() as {
    items: NotificationListItem[];
    unreadCount: number;
  };
  assert.deepEqual(afterRefreshBody.items, []);
  assert.equal(afterRefreshBody.unreadCount, 0);
  assert.equal(items.has(otherUserId), true);

  const deleteAnotherUsersNotification = await fetch(`${url}/${otherUserId}`, {
    method: 'DELETE',
    headers: userHeaders(firstUserId),
  });
  assert.equal(deleteAnotherUsersNotification.status, 404);
  assert.equal(items.has(otherUserId), true);
});

test('notification endpoints require authentication and mark-all-read remains available', async (context) => {
  const unreadId = '00000000-0000-4000-8000-000000000031';
  const secondUnreadId = '00000000-0000-4000-8000-000000000032';
  const { store } = makeMemoryStore([
    makeNotification(unreadId, firstUserId, null, new Date('2026-01-01T00:00:00.000Z')),
    makeNotification(secondUnreadId, firstUserId, null, new Date('2026-01-02T00:00:00.000Z')),
  ]);
  const url = await startNotificationsServer(store, context);

  const unauthenticated = await fetch(url);
  assert.equal(unauthenticated.status, 401);

  const markOneRead = await fetch(`${url}/${unreadId}/read`, {
    method: 'PATCH',
    headers: userHeaders(firstUserId),
  });
  assert.equal(markOneRead.status, 200);

  const markAllRead = await fetch(`${url}/read-all`, {
    method: 'PATCH',
    headers: userHeaders(firstUserId),
  });
  assert.equal(markAllRead.status, 200);
  assert.deepEqual(await markAllRead.json(), { updated: 1 });

  const history = await fetch(url, { headers: userHeaders(firstUserId) });
  const body = await history.json() as {
    items: NotificationListItem[];
    unreadCount: number;
  };
  assert.equal(body.items.length, 2);
  assert.ok(body.items.every((item) => item.readAt));
  assert.equal(body.unreadCount, 0);

  const invalidId = await fetch(`${url}/not-a-uuid`, {
    method: 'DELETE',
    headers: userHeaders(firstUserId),
  });
  assert.equal(invalidId.status, 400);
});
