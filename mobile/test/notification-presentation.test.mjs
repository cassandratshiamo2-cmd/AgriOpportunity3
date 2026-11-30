import assert from 'node:assert/strict';
import test from 'node:test';

import {
  filterNotificationsByReadStatus,
  getNotificationOpportunityRoute,
  getNotificationUnavailableReason,
  markNotificationsRead,
  removeNotificationById,
} from '../src/services/notification-presentation.ts';

const notifications = [
  { id: 'unread', readAt: null },
  { id: 'read', readAt: '2026-01-02T00:00:00.000Z' },
];

test('notification history can show all, unread, and read items', () => {
  assert.deepEqual(
    filterNotificationsByReadStatus(notifications, 'all').map(({ id }) => id),
    ['unread', 'read'],
  );
  assert.deepEqual(
    filterNotificationsByReadStatus(notifications, 'unread').map(({ id }) => id),
    ['unread'],
  );
  assert.deepEqual(
    filterNotificationsByReadStatus(notifications, 'read').map(({ id }) => id),
    ['read'],
  );
});

test('mark all read updates unread items without changing prior read timestamps', () => {
  assert.deepEqual(markNotificationsRead(notifications, '2026-02-01T00:00:00.000Z'), [
    { id: 'unread', readAt: '2026-02-01T00:00:00.000Z' },
    { id: 'read', readAt: '2026-01-02T00:00:00.000Z' },
  ]);
});

test('deleting one notification removes only that item from the visible list', () => {
  const items = [
    { id: 'keep-1', readAt: null },
    { id: 'delete', readAt: '2026-01-01T00:00:00.000Z' },
    { id: 'keep-2', readAt: null },
  ];

  assert.deepEqual(
    removeNotificationById(items, 'delete').map(({ id }) => id),
    ['keep-1', 'keep-2'],
  );
});

test('notification navigation still opens opportunity details when an opportunity is linked', () => {
  assert.deepEqual(
    getNotificationOpportunityRoute({ opportunityId: 'opportunity-1' }),
    {
      pathname: '/opportunity/[id]',
      params: { id: 'opportunity-1' },
    },
  );
  assert.equal(getNotificationOpportunityRoute({ opportunityId: null }), null);
});

test('archived and expired opportunity notifications explain unavailability', () => {
  assert.equal(getNotificationUnavailableReason({
    type: 'new_match',
    opportunityId: 'opportunity-1',
    opportunityStatus: 'closed',
  }), 'Archived opportunity — no longer available.');
  assert.equal(getNotificationUnavailableReason({
    type: 'closing_soon',
    opportunityId: 'opportunity-2',
    opportunityStatus: 'published',
    opportunityClosingDate: '2026-11-18',
  }, new Date('2026-11-18T21:59:00.000Z')), null);
  assert.equal(getNotificationUnavailableReason({
    type: 'closing_soon',
    opportunityId: 'opportunity-2',
    opportunityStatus: 'published',
    opportunityClosingDate: '2026-11-18',
  }, new Date('2026-11-18T22:00:00.000Z')), 'Expired opportunity — its closing date has passed.');
  assert.equal(getNotificationUnavailableReason({
    type: 'closing_soon',
    opportunityId: 'opportunity-2',
    opportunityStatus: 'published',
    opportunityClosingDate: '2026-11-17',
  }, new Date('2026-11-18T22:00:00.000Z')), 'Expired opportunity — its closing date has passed.');
});

test('mocked notification response uses presentation helpers for three deadline reminders', () => {
  const response = {
    delivery: 'in-app',
    hasMore: false,
    nextOffset: null,
    items: [
      {
        id: 'deadline-7',
        type: 'closing_soon',
        opportunityId: 'opportunity-1',
        readAt: null,
      },
      {
        id: 'deadline-3',
        type: 'closing_soon',
        opportunityId: 'opportunity-1',
        readAt: null,
      },
      {
        id: 'deadline-1',
        type: 'closing_soon',
        opportunityId: 'opportunity-1',
        readAt: '2026-02-01T00:00:00.000Z',
      },
    ],
  };
  const reminders = response.items;

  assert.deepEqual(
    filterNotificationsByReadStatus(reminders, 'all').map(({ id }) => id),
    ['deadline-7', 'deadline-3', 'deadline-1'],
  );
  assert.deepEqual(
    filterNotificationsByReadStatus(reminders, 'unread').map(({ id }) => id),
    ['deadline-7', 'deadline-3'],
  );
  assert.deepEqual(
    filterNotificationsByReadStatus(reminders, 'read').map(({ id }) => id),
    ['deadline-1'],
  );
  assert.deepEqual(
    reminders.map((reminder) => getNotificationOpportunityRoute(reminder)),
    reminders.map(() => ({
      pathname: '/opportunity/[id]',
      params: { id: 'opportunity-1' },
    })),
  );

  const markedRead = markNotificationsRead(reminders, '2026-02-02T00:00:00.000Z');
  assert.deepEqual(
    filterNotificationsByReadStatus(markedRead, 'unread'),
    [],
  );
  assert.deepEqual(
    filterNotificationsByReadStatus(markedRead, 'read').map(({ id }) => id),
    ['deadline-7', 'deadline-3', 'deadline-1'],
  );
  assert.deepEqual(
    removeNotificationById(markedRead, 'deadline-3').map(({ id }) => id),
    ['deadline-7', 'deadline-1'],
  );
});
