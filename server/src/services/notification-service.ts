import { and, eq, gte, lte, sql } from 'drizzle-orm';

import { getDatabase } from '../db/client.js';
import {
  notifications,
  notificationDedupeKeys,
  opportunities,
  profiles,
  savedOpportunities,
  users,
} from '../db/schema/index.js';
import { buildOpportunityMatch } from './opportunity-matching.js';

type NotificationInsert = typeof notifications.$inferInsert;
type NotificationInsertWithLegacyDedupeKey = NotificationInsert & {
  legacyDedupeKey?: string;
};
type DeadlineReminderIntervalDays = 1 | 3 | 7;

export type ClosingReminderCandidate = {
  userId: string;
  opportunityId: string;
  title: string;
  closingDate: string | null;
  opportunityStatus: string;
  deadlineAlertsEnabled: boolean | null;
  daysUntilClosing: number | null;
};

export type NotificationSynchronizationResult =
  | { status: 'synchronized' }
  | { status: 'unavailable'; reason: 'dedupe_table_missing' };

export type DeadlineReminderNotification = NotificationInsertWithLegacyDedupeKey;

export type DeadlineReminderSyncDependencies = {
  loadCandidates: () => Promise<ClosingReminderCandidate[]>;
  insertOnce: (
    values: readonly DeadlineReminderNotification[],
  ) => Promise<NotificationSynchronizationResult>;
};

type NotificationInsertOperation<T> = (values: readonly T[]) => Promise<void>;

export function getSouthAfricanDateKey(value: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Africa/Johannesburg',
    year: 'numeric',
  }).formatToParts(value);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) {
    throw new Error('Unable to determine the South African calendar date.');
  }
  return `${year}-${month}-${day}`;
}

export function selectNewlyReservedNotifications<T extends {
  userId: string;
  dedupeKey: string;
  legacyDedupeKey?: string;
}>(
  notificationsToInsert: readonly T[],
  reservedKeys: readonly { userId: string; dedupeKey: string }[],
): T[] {
  const reserved = new Set(
    reservedKeys.map(({ userId, dedupeKey }) => JSON.stringify([userId, dedupeKey])),
  );
  const isReserved = (userId: string, dedupeKey: string) =>
    reserved.has(JSON.stringify([userId, dedupeKey]));
  return notificationsToInsert.filter(({
    userId,
    dedupeKey,
    legacyDedupeKey,
  }) =>
    isReserved(userId, dedupeKey) &&
    (!legacyDedupeKey || isReserved(userId, legacyDedupeKey)),
  );
}

async function insertNotificationRowsOnce(
  values: readonly NotificationInsertWithLegacyDedupeKey[],
): Promise<void> {
  if (values.length === 0) return;
  await getDatabase().transaction(async (transaction) => {
    const reservedKeys = await transaction
      .insert(notificationDedupeKeys)
      .values(values.flatMap(({ userId, dedupeKey, legacyDedupeKey }) => [
        { userId, dedupeKey },
        ...(legacyDedupeKey ? [{ userId, dedupeKey: legacyDedupeKey }] : []),
      ]))
      .onConflictDoNothing()
      .returning({
        userId: notificationDedupeKeys.userId,
        dedupeKey: notificationDedupeKeys.dedupeKey,
      });
    const newlyReserved = selectNewlyReservedNotifications(values, reservedKeys);
    if (newlyReserved.length === 0) return;
    const notificationRows: NotificationInsert[] = newlyReserved.map((value) => ({
      userId: value.userId,
      opportunityId: value.opportunityId,
      type: value.type,
      title: value.title,
      body: value.body,
      dedupeKey: value.dedupeKey,
      ...(value.id === undefined ? {} : { id: value.id }),
      ...(value.readAt === undefined ? {} : { readAt: value.readAt }),
      ...(value.createdAt === undefined ? {} : { createdAt: value.createdAt }),
    }));
    await transaction.insert(notifications).values(notificationRows).onConflictDoNothing();
  });
}

function isMissingNotificationDedupeTable(error: unknown): boolean {
  let current = error;
  while (typeof current === 'object' && current !== null) {
    const code = 'code' in current ? current.code : undefined;
    const message = 'message' in current && typeof current.message === 'string'
      ? current.message
      : '';
    if (
      code === '42P01' &&
      /(?:relation|table)\s+["']?notification_dedupe_keys["']?/i.test(message)
    ) {
      return true;
    }
    current = 'cause' in current ? current.cause : undefined;
  }
  return false;
}

let hasWarnedMissingDedupeTable = false;

export async function synchronizeNotificationsWithDedupe<T>(
  values: readonly T[],
  insert: NotificationInsertOperation<T>,
): Promise<NotificationSynchronizationResult> {
  if (values.length === 0) return { status: 'synchronized' };
  try {
    await insert(values);
    hasWarnedMissingDedupeTable = false;
    return { status: 'synchronized' };
  } catch (error) {
    if (!isMissingNotificationDedupeTable(error)) throw error;
    if (!hasWarnedMissingDedupeTable) {
      console.warn(
        'Notification synchronization is unavailable until migration 0010 creates the deduplication table.',
      );
      hasWarnedMissingDedupeTable = true;
    }
    return { status: 'unavailable', reason: 'dedupe_table_missing' };
  }
}

async function insertNotificationsOnce(
  values: readonly DeadlineReminderNotification[],
): Promise<NotificationSynchronizationResult> {
  return synchronizeNotificationsWithDedupe(values, insertNotificationRowsOnce);
}

export function newMatchNotificationDedupeKey(opportunityId: string): string {
  return `new-match:${opportunityId}`;
}

export function shouldSendMatchNotification(
  profile: typeof profiles.$inferSelect,
  opportunity: typeof opportunities.$inferSelect,
): boolean {
  return profile.matchNotificationsEnabled &&
    buildOpportunityMatch(opportunity, profile).matchScore > 0;
}

export function shouldSendDeadlineReminder(enabled: boolean | null): boolean {
  return enabled !== false;
}

export function isOpportunityEligibleForMatchNotification(
  opportunity: typeof opportunities.$inferSelect,
  today = getSouthAfricanDateKey(new Date()),
): boolean {
  return opportunity.status === 'published' && opportunity.closingDate >= today;
}

export function closingReminderDedupeKey(
  opportunityId: string,
  closingDate: string,
  reminderDaysBefore: DeadlineReminderIntervalDays,
): string {
  return `closing-soon:${opportunityId}:${closingDate}:${reminderDaysBefore}d`;
}

function legacyClosingReminderDedupeKey(
  opportunityId: string,
  closingDate: string,
): string {
  return `closing-soon:${opportunityId}:${closingDate}`;
}

function isValidClosingDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

export function getDeadlineReminderInterval(
  closingDate: string | null,
  daysUntilClosing: number | null,
): DeadlineReminderIntervalDays | null {
  if (
    !isValidClosingDate(closingDate) ||
    daysUntilClosing === null ||
    !Number.isInteger(daysUntilClosing)
  ) {
    return null;
  }
  return ([7, 3, 1] as const).find((days) => days === daysUntilClosing) ?? null;
}

export function buildClosingReminderNotifications(
  candidates: readonly ClosingReminderCandidate[],
): DeadlineReminderNotification[] {
  return candidates.flatMap((candidate) => {
    if (
      candidate.opportunityStatus !== 'published' ||
      !shouldSendDeadlineReminder(candidate.deadlineAlertsEnabled)
    ) {
      return [];
    }

    const reminderDaysBefore = getDeadlineReminderInterval(
      candidate.closingDate,
      candidate.daysUntilClosing,
    );
    if (!reminderDaysBefore || !candidate.closingDate) return [];

    const legacyDedupeKey = reminderDaysBefore === 7
      ? legacyClosingReminderDedupeKey(
          candidate.opportunityId,
          candidate.closingDate,
        )
      : undefined;
    return [{
      userId: candidate.userId,
      opportunityId: candidate.opportunityId,
      type: 'closing_soon' as const,
      title: 'An opportunity you saved is closing soon',
      body: reminderDaysBefore === 1
        ? `${candidate.title} closes tomorrow (${candidate.closingDate}).`
        : `${candidate.title} closes in ${reminderDaysBefore} days (${candidate.closingDate}).`,
      dedupeKey: closingReminderDedupeKey(
        candidate.opportunityId,
        candidate.closingDate,
        reminderDaysBefore,
      ),
      ...(legacyDedupeKey ? { legacyDedupeKey } : {}),
    }];
  });
}

export async function recordNewOpportunityNotifications(
  opportunity: typeof opportunities.$inferSelect,
): Promise<NotificationSynchronizationResult> {
  if (!isOpportunityEligibleForMatchNotification(opportunity)) {
    return { status: 'synchronized' };
  }

  const candidates = await getDatabase()
    .select({ userId: users.id, profile: profiles })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId));
  const matchingUsers = candidates.filter(({ profile }) =>
    shouldSendMatchNotification(profile, opportunity),
  );
  if (matchingUsers.length === 0) return { status: 'synchronized' };

  return insertNotificationsOnce(matchingUsers.map(({ userId }) => ({
    userId,
    opportunityId: opportunity.id,
    type: 'new_match' as const,
    title: 'A new opportunity may interest you',
    body: `${opportunity.title} from ${opportunity.organisation} matches some of your profile details. Review the listing before applying.`,
    dedupeKey: newMatchNotificationDedupeKey(opportunity.id),
  })));
}

async function loadClosingReminderCandidates(): Promise<ClosingReminderCandidate[]> {
  const southAfricanToday = sql`(now() AT TIME ZONE 'Africa/Johannesburg')::date`;
  return getDatabase()
    .select({
      userId: savedOpportunities.userId,
      opportunityId: opportunities.id,
      title: opportunities.title,
      closingDate: opportunities.closingDate,
      opportunityStatus: opportunities.status,
      deadlineAlertsEnabled: profiles.deadlineAlertsEnabled,
      daysUntilClosing: sql<number>`${opportunities.closingDate} - ${southAfricanToday}`,
    })
    .from(savedOpportunities)
    .innerJoin(opportunities, eq(savedOpportunities.opportunityId, opportunities.id))
    .leftJoin(profiles, eq(profiles.userId, savedOpportunities.userId))
    .where(and(
      eq(opportunities.status, 'published'),
      gte(opportunities.closingDate, southAfricanToday),
      lte(opportunities.closingDate, sql`(${southAfricanToday} + 7)`),
    ));
}

const databaseDeadlineReminderSyncDependencies: DeadlineReminderSyncDependencies = {
  loadCandidates: loadClosingReminderCandidates,
  insertOnce: insertNotificationsOnce,
};

export async function syncClosingReminderNotifications(
  dependencies: DeadlineReminderSyncDependencies =
    databaseDeadlineReminderSyncDependencies,
): Promise<NotificationSynchronizationResult> {
  const candidates = await dependencies.loadCandidates();
  const reminders = buildClosingReminderNotifications(candidates);
  if (reminders.length === 0) return { status: 'synchronized' };
  return dependencies.insertOnce(reminders);
}

export function createCoalescedSyncTrigger(
  synchronize: () => Promise<unknown>,
  reportError: (error: unknown) => void,
): () => Promise<void> {
  let activeSync: Promise<void> | undefined;
  let rerunRequested = false;

  return () => {
    if (activeSync) {
      rerunRequested = true;
      return activeSync;
    }

    activeSync = (async () => {
      do {
        rerunRequested = false;
        try {
          await synchronize();
        } catch (error) {
          reportError(error);
        }
      } while (rerunRequested);
    })().finally(() => {
      activeSync = undefined;
    });
    return activeSync;
  };
}

let notificationScheduler: NodeJS.Timeout | undefined;
const runNotificationSync = createCoalescedSyncTrigger(
  syncClosingReminderNotifications,
  (error) => console.error('Unable to synchronize closing-date notifications.', error),
);

export function requestClosingReminderSync(): void {
  void runNotificationSync();
}

export function startNotificationScheduler(): NodeJS.Timeout {
  if (notificationScheduler) return notificationScheduler;
  notificationScheduler = setInterval(() => {
    void runNotificationSync();
  }, 15 * 60 * 1_000);
  notificationScheduler.unref();
  void runNotificationSync();
  return notificationScheduler;
}
