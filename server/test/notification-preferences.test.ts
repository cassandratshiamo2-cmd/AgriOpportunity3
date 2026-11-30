import assert from 'node:assert/strict';
import test from 'node:test';

import { getTableConfig } from 'drizzle-orm/pg-core';

import {
  notificationDedupeKeys,
  notifications,
  type opportunities,
  type profiles,
} from '../src/db/schema/index.js';
import {
  buildClosingReminderNotifications,
  closingReminderDedupeKey,
  getDeadlineReminderInterval,
  getSouthAfricanDateKey,
  isOpportunityEligibleForMatchNotification,
  newMatchNotificationDedupeKey,
  selectNewlyReservedNotifications,
  shouldSendDeadlineReminder,
  shouldSendMatchNotification,
} from '../src/services/notification-service.js';

type Profile = typeof profiles.$inferSelect;
type Opportunity = typeof opportunities.$inferSelect;

const profile: Profile = {
  id: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000002',
  fullName: 'Test Learner',
  educationLevel: 'Diploma',
  qualification: 'Diploma in Animal Production',
  institution: null,
  fieldOfStudy: 'Animal Science',
  studyStatus: 'Currently studying',
  yearOfStudy: 2,
  expectedGraduationYear: 2028,
  interests: ['Animal production'],
  opportunityCategories: ['Bursary'],
  skills: [],
  location: 'Limpopo',
  preferredProvinces: ['Limpopo'],
  careerGoals: null,
  deadlineAlertsEnabled: true,
  matchNotificationsEnabled: true,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const opportunity: Opportunity = {
  id: '00000000-0000-4000-8000-000000000003',
  title: 'Animal Production Bursary',
  description: 'Study animal production.',
  category: 'Bursary',
  organisation: 'Agricultural College',
  organizationId: null,
  requirements: [],
  educationRequirements: [],
  eligibilityRequirements: [],
  skillsRequirements: [],
  location: 'Limpopo',
  openingDate: null,
  closingDate: '2099-12-31',
  fundingBenefits: null,
  applicationInstructions: null,
  officialApplicationUrl: 'https://example.invalid/apply',
  sourceName: null,
  sourceUrl: null,
  advertUrl: null,
  sourceId: null,
  sourceExternalId: null,
  canonicalUrl: null,
  verificationStatus: 'unverified',
  lastCheckedAt: null,
  status: 'published',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

function reminderCandidate(
  overrides: Partial<Parameters<typeof buildClosingReminderNotifications>[0][number]> = {},
) {
  return {
    userId: profile.userId,
    opportunityId: opportunity.id,
    title: opportunity.title,
    closingDate: '2099-12-31',
    opportunityStatus: 'published',
    deadlineAlertsEnabled: true,
    daysUntilClosing: 7,
    ...overrides,
  };
}

function reserveNewlyGeneratedNotifications<T extends {
  userId: string;
  dedupeKey: string;
  legacyDedupeKey?: string;
}>(
  values: readonly T[],
  ledger: Set<string>,
): T[] {
  const newlyReserved: Array<{ userId: string; dedupeKey: string }> = [];
  for (const value of values) {
    const keys = [
      value.dedupeKey,
      ...(value.legacyDedupeKey ? [value.legacyDedupeKey] : []),
    ];
    for (const dedupeKey of keys) {
      const identity = JSON.stringify([value.userId, dedupeKey]);
      if (ledger.has(identity)) continue;
      ledger.add(identity);
      newlyReserved.push({ userId: value.userId, dedupeKey });
    }
  }
  return selectNewlyReservedNotifications(values, newlyReserved);
}

test('match and deadline alerts respect saved notification preferences', () => {
  assert.equal(shouldSendMatchNotification(profile, opportunity), true);
  assert.equal(shouldSendMatchNotification({
    ...profile,
    matchNotificationsEnabled: false,
  }, opportunity), false);

  assert.equal(shouldSendDeadlineReminder(true), true);
  assert.equal(shouldSendDeadlineReminder(null), true);
  assert.equal(shouldSendDeadlineReminder(false), false);
});

test('only published opportunities that have not closed can generate match notifications', () => {
  assert.equal(isOpportunityEligibleForMatchNotification(opportunity, '2026-11-18'), true);
  assert.equal(isOpportunityEligibleForMatchNotification({
    ...opportunity,
    status: 'closed',
  }, '2026-11-18'), false);
  assert.equal(isOpportunityEligibleForMatchNotification({
    ...opportunity,
    closingDate: '2026-11-17',
  }, '2026-11-18'), false);
});

test('match and deadline reminder dedupe keys are stable per opportunity and deadline', () => {
  const matchKey = newMatchNotificationDedupeKey(opportunity.id);
  assert.equal(matchKey, newMatchNotificationDedupeKey(opportunity.id));

  const deadlineKeys = ([7, 3, 1] as const).map((days) =>
    closingReminderDedupeKey(opportunity.id, opportunity.closingDate, days),
  );
  assert.equal(new Set(deadlineKeys).size, 3);
  assert.notEqual(
    deadlineKeys[0],
    closingReminderDedupeKey(opportunity.id, '2099-12-30', 7),
  );
});

for (const daysUntilClosing of [7, 3, 1] as const) {
  test(`${daysUntilClosing}-day deadline reminder is generated on its South African calendar day`, () => {
    const [reminder] = buildClosingReminderNotifications([
      reminderCandidate({ daysUntilClosing }),
    ]);

    assert.ok(reminder);
    assert.equal(reminder.type, 'closing_soon');
    assert.equal(
      reminder.dedupeKey,
      closingReminderDedupeKey(opportunity.id, '2099-12-31', daysUntilClosing),
    );
    assert.match(reminder.body, daysUntilClosing === 1 ? /tomorrow/ : new RegExp(
      `in ${daysUntilClosing} days`,
    ));
  });
}

test('one opportunity gets independent reminders for all three intervals', () => {
  const reminders = buildClosingReminderNotifications(
    ([7, 3, 1] as const).map((daysUntilClosing) =>
      reminderCandidate({ daysUntilClosing }),
    ),
  );

  assert.equal(reminders.length, 3);
  assert.equal(new Set(reminders.map(({ dedupeKey }) => dedupeKey)).size, 3);
  assert.ok(reminders.every((reminder) =>
    reminder.userId === profile.userId &&
    reminder.opportunityId === opportunity.id,
  ));
});

test('repeated scheduler runs reserve each reminder only once', () => {
  const candidates = [reminderCandidate({ daysUntilClosing: 3 })];
  const ledger = new Set<string>();

  const firstRun = reserveNewlyGeneratedNotifications(
    buildClosingReminderNotifications(candidates),
    ledger,
  );
  const repeatedRun = reserveNewlyGeneratedNotifications(
    buildClosingReminderNotifications(candidates),
    ledger,
  );

  assert.equal(firstRun.length, 1);
  assert.deepEqual(repeatedRun, []);
});

test('deleting a notification does not release its persistent reminder key', () => {
  const candidates = [reminderCandidate({ daysUntilClosing: 1 })];
  const ledger = new Set<string>();
  const notificationsInApp: ReturnType<typeof buildClosingReminderNotifications> = [];

  notificationsInApp.push(...reserveNewlyGeneratedNotifications(
    buildClosingReminderNotifications(candidates),
    ledger,
  ));
  notificationsInApp.splice(0, 1);
  const afterDeletion = reserveNewlyGeneratedNotifications(
    buildClosingReminderNotifications(candidates),
    ledger,
  );

  assert.deepEqual(notificationsInApp, []);
  assert.deepEqual(afterDeletion, []);
});

test('a prior single-reminder ledger key prevents a duplicate 7-day reminder', () => {
  const [reminder] = buildClosingReminderNotifications([reminderCandidate()]);
  assert.ok(reminder?.legacyDedupeKey);
  const ledger = new Set([
    JSON.stringify([profile.userId, reminder.legacyDedupeKey]),
  ]);

  const newlyGenerated = reserveNewlyGeneratedNotifications([reminder], ledger);

  assert.deepEqual(newlyGenerated, []);
});

test('deadline alert preference disables reminders', () => {
  assert.deepEqual(
    buildClosingReminderNotifications([
      reminderCandidate({ deadlineAlertsEnabled: false }),
    ]),
    [],
  );
});

test('expired and unpublished opportunities do not generate deadline reminders', () => {
  const reminders = buildClosingReminderNotifications([
    reminderCandidate({ daysUntilClosing: 0 }),
    reminderCandidate({ daysUntilClosing: -1 }),
    reminderCandidate({ daysUntilClosing: 3, opportunityStatus: 'draft' }),
    reminderCandidate({ daysUntilClosing: 1, opportunityStatus: 'closed' }),
  ]);

  assert.deepEqual(reminders, []);
});

test('missing or invalid closing dates do not generate deadline reminders', () => {
  for (const closingDate of [null, '', 'not-a-date', '2026-02-30']) {
    assert.deepEqual(
      buildClosingReminderNotifications([
        reminderCandidate({ closingDate, daysUntilClosing: 7 }),
      ]),
      [],
    );
  }
  assert.equal(getDeadlineReminderInterval('2099-12-31', null), null);
});

test('missed reminder windows are skipped rather than sent together later', () => {
  const reminders = buildClosingReminderNotifications(
    [6, 5, 4, 2].map((daysUntilClosing) =>
      reminderCandidate({ daysUntilClosing }),
    ),
  );

  assert.deepEqual(reminders, []);
});

test('users saving the same opportunity receive independently deduplicated reminders', () => {
  const otherUserId = '00000000-0000-4000-8000-000000000004';
  const reminders = buildClosingReminderNotifications([
    reminderCandidate({ daysUntilClosing: 3 }),
    reminderCandidate({ userId: otherUserId, daysUntilClosing: 3 }),
  ]);
  const ledger = new Set<string>();
  const firstRun = reserveNewlyGeneratedNotifications(reminders, ledger);

  assert.equal(firstRun.length, 2);
  assert.deepEqual(
    firstRun.map(({ userId }) => userId).sort(),
    [profile.userId, otherUserId].sort(),
  );
  assert.equal(firstRun[0].dedupeKey, firstRun[1].dedupeKey);
});

test('deadline reminder changes do not affect match notification eligibility or identity', () => {
  assert.equal(shouldSendMatchNotification(profile, opportunity), true);
  assert.equal(newMatchNotificationDedupeKey(opportunity.id), `new-match:${opportunity.id}`);
});

test('notification dedupe keys are unique per user in the database schema', () => {
  const dedupeConstraint = getTableConfig(notifications).uniqueConstraints.find(
    (constraint) => constraint.getName() === 'notifications_user_dedupe_unique',
  );
  assert.deepEqual(
    dedupeConstraint?.columns.map((column) => column.name),
    ['user_id', 'dedupe_key'],
  );
});

test('deleted notifications remain deduplicated by the persistent key ledger', () => {
  const ledgerConstraint = getTableConfig(notificationDedupeKeys).uniqueConstraints.find(
    (constraint) => constraint.getName() === 'notification_dedupe_keys_user_key_unique',
  );
  assert.deepEqual(
    ledgerConstraint?.columns.map((column) => column.name),
    ['user_id', 'dedupe_key'],
  );

  const candidate = {
    userId: profile.userId,
    dedupeKey: newMatchNotificationDedupeKey(opportunity.id),
  };
  assert.deepEqual(
    selectNewlyReservedNotifications([candidate], []),
    [],
  );
  assert.deepEqual(
    selectNewlyReservedNotifications([candidate], [candidate]),
    [candidate],
  );
});

test('notification generation uses the South African calendar date', () => {
  assert.equal(getSouthAfricanDateKey(new Date('2026-11-18T21:59:59.999Z')), '2026-11-18');
  assert.equal(getSouthAfricanDateKey(new Date('2026-11-18T22:00:00.000Z')), '2026-11-19');
});
