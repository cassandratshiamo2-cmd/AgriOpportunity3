import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildClosingReminderNotifications,
  createCoalescedSyncTrigger,
  selectNewlyReservedNotifications,
  syncClosingReminderNotifications,
  type ClosingReminderCandidate,
  type DeadlineReminderNotification,
  type DeadlineReminderSyncDependencies,
  synchronizeNotificationsWithDedupe,
  type NotificationSynchronizationResult,
} from '../src/services/notification-service.js';

const notification = {
  userId: '00000000-0000-4000-8000-000000000001',
  dedupeKey: 'closing-soon:00000000-0000-4000-8000-000000000002:2099-12-31',
};

const testUserId = '00000000-0000-4000-8000-000000000003';
const testOpportunityId = '00000000-0000-4000-8000-000000000004';

function makeCandidate(
  overrides: Partial<ClosingReminderCandidate> = {},
): ClosingReminderCandidate {
  return {
    userId: testUserId,
    opportunityId: testOpportunityId,
    title: 'Agricultural opportunity',
    closingDate: '2099-12-31',
    opportunityStatus: 'published',
    deadlineAlertsEnabled: true,
    daysUntilClosing: 7,
    ...overrides,
  };
}

function createMemoryReminderRepository(initialCandidates: ClosingReminderCandidate[]) {
  let candidates = initialCandidates;
  const ledger = new Set<string>();
  const items = new Map<string, Pick<
    DeadlineReminderNotification,
    'userId' | 'opportunityId' | 'type' | 'title' | 'body' | 'dedupeKey'
  >>();

  const dependencies: DeadlineReminderSyncDependencies = {
    async loadCandidates() {
      return candidates;
    },
    async insertOnce(values) {
      const newlyReservedKeys: Array<{ userId: string; dedupeKey: string }> = [];
      for (const value of values) {
        const dedupeKeys = [
          value.dedupeKey,
          ...(value.legacyDedupeKey ? [value.legacyDedupeKey] : []),
        ];
        for (const dedupeKey of dedupeKeys) {
          const identity = JSON.stringify([value.userId, dedupeKey]);
          if (ledger.has(identity)) continue;
          ledger.add(identity);
          newlyReservedKeys.push({ userId: value.userId, dedupeKey });
        }
      }

      const newlyReserved = selectNewlyReservedNotifications(values, newlyReservedKeys);
      for (const value of newlyReserved) {
        items.set(JSON.stringify([value.userId, value.dedupeKey]), {
          userId: value.userId,
          opportunityId: value.opportunityId,
          type: value.type,
          title: value.title,
          body: value.body,
          dedupeKey: value.dedupeKey,
        });
      }
      return { status: 'synchronized' };
    },
  };

  return {
    dependencies,
    items,
    setCandidates(nextCandidates: ClosingReminderCandidate[]) {
      candidates = nextCandidates;
    },
    deleteNotification(userId: string, dedupeKey: string) {
      return items.delete(JSON.stringify([userId, dedupeKey]));
    },
  };
}

function missingDedupeTableError(): Error {
  const postgresError = Object.assign(
    new Error('relation "notification_dedupe_keys" does not exist'),
    { code: '42P01' },
  );
  return Object.assign(new Error('Failed query: insert into notification_dedupe_keys'), {
    cause: postgresError,
  });
}

test('a missing dedupe table returns unavailable without repeatedly logging database errors', async () => {
  let insertCalls = 0;
  let warnings = 0;
  const previousWarn = console.warn;
  console.warn = () => { warnings += 1; };
  try {
    const insert = async () => {
      insertCalls += 1;
      throw missingDedupeTableError();
    };
    const first = await synchronizeNotificationsWithDedupe([notification], insert);
    const second = await synchronizeNotificationsWithDedupe([notification], insert);

    assert.deepEqual(first, {
      status: 'unavailable',
      reason: 'dedupe_table_missing',
    } satisfies NotificationSynchronizationResult);
    assert.deepEqual(second, first);
    assert.equal(insertCalls, 2);
    assert.equal(warnings, 1);
  } finally {
    console.warn = previousWarn;
  }
});

test('successful dedupe insertion reports synchronized', async () => {
  let inserted: readonly typeof notification[] = [];
  const result = await synchronizeNotificationsWithDedupe(
    [notification],
    async (values) => { inserted = values; },
  );

  assert.deepEqual(result, { status: 'synchronized' });
  assert.deepEqual(inserted, [notification]);
});

test('unrelated database failures are propagated', async () => {
  const databaseError = new Error('database connection failed');

  await assert.rejects(
    synchronizeNotificationsWithDedupe([notification], async () => {
      throw databaseError;
    }),
    (error: unknown) => error === databaseError,
  );
});

test('overlapping reminder sync requests coalesce into one follow-up sync', async () => {
  let releaseFirstSync!: () => void;
  const firstSync = new Promise<void>((resolve) => {
    releaseFirstSync = resolve;
  });
  let syncCalls = 0;
  const requestSync = createCoalescedSyncTrigger(async () => {
    syncCalls += 1;
    if (syncCalls === 1) await firstSync;
  }, (error) => assert.fail(`Unexpected sync error: ${String(error)}`));

  const firstRequest = requestSync();
  const secondRequest = requestSync();
  requestSync();
  assert.equal(syncCalls, 1);

  releaseFirstSync();
  await Promise.all([firstRequest, secondRequest]);
  assert.equal(syncCalls, 2);
});

test('coalesced reminder sync errors are reported without rejecting requests', async () => {
  const failure = new Error('reminder sync failed');
  const reportedErrors: unknown[] = [];
  let syncCalls = 0;
  const requestSync = createCoalescedSyncTrigger(async () => {
    syncCalls += 1;
    if (syncCalls === 1) throw failure;
  }, (error) => reportedErrors.push(error));

  await requestSync();
  await requestSync();

  assert.deepEqual(reportedErrors, [failure]);
  assert.equal(syncCalls, 2);
});

test('reminder sync creates independent 7-, 3-, and 1-day notifications', async () => {
  const repository = createMemoryReminderRepository([]);
  const expectedReminders = [
    {
      daysUntilClosing: 7,
      dedupeKey: `closing-soon:${testOpportunityId}:2099-12-31:7d`,
      body: 'Agricultural opportunity closes in 7 days (2099-12-31).',
    },
    {
      daysUntilClosing: 3,
      dedupeKey: `closing-soon:${testOpportunityId}:2099-12-31:3d`,
      body: 'Agricultural opportunity closes in 3 days (2099-12-31).',
    },
    {
      daysUntilClosing: 1,
      dedupeKey: `closing-soon:${testOpportunityId}:2099-12-31:1d`,
      body: 'Agricultural opportunity closes tomorrow (2099-12-31).',
    },
  ];

  for (const expected of expectedReminders) {
    repository.setCandidates([
      makeCandidate({ daysUntilClosing: expected.daysUntilClosing }),
    ]);
    const result = await syncClosingReminderNotifications(repository.dependencies);
    assert.deepEqual(result, { status: 'synchronized' });

    const reminder = repository.items.get(
      JSON.stringify([testUserId, expected.dedupeKey]),
    );
    assert.ok(reminder);
    assert.equal(reminder.dedupeKey, expected.dedupeKey);
    assert.equal(reminder.body, expected.body);
  }

  assert.equal(repository.items.size, expectedReminders.length);
});

test('repeated reminder syncs do not recreate notifications after deletion', async () => {
  const repository = createMemoryReminderRepository([]);
  for (const daysUntilClosing of [7, 3, 1] as const) {
    const dedupeKey =
      `closing-soon:${testOpportunityId}:2099-12-31:${daysUntilClosing}d`;
    repository.setCandidates([makeCandidate({ daysUntilClosing })]);

    await syncClosingReminderNotifications(repository.dependencies);
    assert.equal(
      repository.items.has(JSON.stringify([testUserId, dedupeKey])),
      true,
    );
    await syncClosingReminderNotifications(repository.dependencies);
    assert.equal(repository.items.size, 1);

    assert.equal(repository.deleteNotification(testUserId, dedupeKey), true);
    await syncClosingReminderNotifications(repository.dependencies);
    assert.equal(repository.items.size, 0);
  }
});

test('disabled deadline alerts and ineligible opportunities create no reminders', async () => {
  const repository = createMemoryReminderRepository([
    makeCandidate({ daysUntilClosing: 3, deadlineAlertsEnabled: false }),
    makeCandidate({ daysUntilClosing: 0 }),
    makeCandidate({ daysUntilClosing: -1 }),
    makeCandidate({ daysUntilClosing: 3, opportunityStatus: 'draft' }),
    makeCandidate({ daysUntilClosing: 1, opportunityStatus: 'closed' }),
    makeCandidate({ daysUntilClosing: 7, closingDate: null }),
    makeCandidate({ daysUntilClosing: 7, closingDate: '2026-02-30' }),
  ]);

  await syncClosingReminderNotifications(repository.dependencies);

  assert.deepEqual(buildClosingReminderNotifications([
    makeCandidate({ daysUntilClosing: 3, deadlineAlertsEnabled: false }),
    makeCandidate({ daysUntilClosing: 0 }),
    makeCandidate({ daysUntilClosing: -1 }),
    makeCandidate({ daysUntilClosing: 3, opportunityStatus: 'draft' }),
    makeCandidate({ daysUntilClosing: 1, opportunityStatus: 'closed' }),
    makeCandidate({ daysUntilClosing: 7, closingDate: null }),
    makeCandidate({ daysUntilClosing: 7, closingDate: '2026-02-30' }),
  ]), []);
  assert.equal(repository.items.size, 0);
});

test('missed reminder windows are skipped rather than replayed at a later sync', async () => {
  const repository = createMemoryReminderRepository([]);
  for (const daysUntilClosing of [6, 4, 2]) {
    repository.setCandidates([makeCandidate({ daysUntilClosing })]);
    await syncClosingReminderNotifications(repository.dependencies);
  }
  assert.equal(repository.items.size, 0);

  repository.setCandidates([makeCandidate({ daysUntilClosing: 1 })]);
  await syncClosingReminderNotifications(repository.dependencies);

  assert.deepEqual(
    [...repository.items.values()].map(({ body }) => body),
    ['Agricultural opportunity closes tomorrow (2099-12-31).'],
  );
});

test('same opportunity reminders are independently scoped to each user', async () => {
  const secondUserId = '00000000-0000-4000-8000-000000000005';
  const repository = createMemoryReminderRepository([
    makeCandidate({ daysUntilClosing: 3 }),
    makeCandidate({ userId: secondUserId, daysUntilClosing: 3 }),
  ]);

  await syncClosingReminderNotifications(repository.dependencies);

  assert.equal(repository.items.size, 2);
  const dedupeKey =
    `closing-soon:${testOpportunityId}:2099-12-31:3d`;
  const firstUserKey = JSON.stringify([testUserId, dedupeKey]);
  const secondUserKey = JSON.stringify([secondUserId, dedupeKey]);
  assert.equal(repository.items.has(firstUserKey), true);
  assert.equal(repository.items.has(secondUserKey), true);

  await syncClosingReminderNotifications(repository.dependencies);
  assert.equal(repository.items.size, 2);
  assert.equal(repository.deleteNotification(testUserId, dedupeKey), true);
  await syncClosingReminderNotifications(repository.dependencies);

  assert.equal(repository.items.has(firstUserKey), false);
  assert.equal(repository.items.has(secondUserKey), true);
  assert.equal(repository.items.size, 1);
});
