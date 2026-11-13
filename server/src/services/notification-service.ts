import { and, eq, gte, lte, sql } from 'drizzle-orm';

import { getDatabase } from '../db/client.js';
import {
  notifications,
  opportunities,
  profiles,
  savedOpportunities,
  users,
} from '../db/schema/index.js';
import { buildOpportunityMatch } from './opportunity-matching.js';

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

export async function recordNewOpportunityNotifications(
  opportunity: typeof opportunities.$inferSelect,
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  if (opportunity.status !== 'published' || opportunity.closingDate < today) return;

  const candidates = await getDatabase()
    .select({ userId: users.id, profile: profiles })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId));
  const matchingUsers = candidates.filter(({ profile }) =>
    shouldSendMatchNotification(profile, opportunity),
  );
  if (matchingUsers.length === 0) return;

  await getDatabase()
    .insert(notifications)
    .values(matchingUsers.map(({ userId }) => ({
      userId,
      opportunityId: opportunity.id,
      type: 'new_match' as const,
      title: 'A new opportunity may interest you',
      body: `${opportunity.title} from ${opportunity.organisation} matches some of your profile details. Review its requirements to assess eligibility.`,
      dedupeKey: newMatchNotificationDedupeKey(opportunity.id),
    })))
    .onConflictDoNothing();
}

export async function syncClosingReminderNotifications(): Promise<void> {
  const saved = await getDatabase()
    .select({
      userId: savedOpportunities.userId,
      opportunityId: opportunities.id,
      title: opportunities.title,
      closingDate: opportunities.closingDate,
      deadlineAlertsEnabled: profiles.deadlineAlertsEnabled,
    })
    .from(savedOpportunities)
    .innerJoin(opportunities, eq(savedOpportunities.opportunityId, opportunities.id))
    .leftJoin(profiles, eq(profiles.userId, savedOpportunities.userId))
    .where(and(
      eq(opportunities.status, 'published'),
      gte(opportunities.closingDate, sql`CURRENT_DATE`),
      lte(opportunities.closingDate, sql`CURRENT_DATE + INTERVAL '7 days'`),
    ))
    .then((rows) => rows.filter((item) =>
      shouldSendDeadlineReminder(item.deadlineAlertsEnabled),
    ));

  if (saved.length === 0) return;
  await getDatabase()
    .insert(notifications)
    .values(saved.map((item) => ({
      userId: item.userId,
      opportunityId: item.opportunityId,
      type: 'closing_soon' as const,
      title: 'An opportunity you saved is closing soon',
      body: `${item.title} closes on ${item.closingDate}.`,
      dedupeKey: `closing-soon:${item.opportunityId}:${item.closingDate}`,
    })))
    .onConflictDoNothing();
}

export function startNotificationScheduler(): NodeJS.Timeout {
  const interval = setInterval(() => {
    void syncClosingReminderNotifications().catch((error: unknown) => {
      console.error('Unable to synchronize closing-date notifications.', error);
    });
  }, 6 * 60 * 60 * 1000);
  interval.unref();
  void syncClosingReminderNotifications().catch((error: unknown) => {
    console.error('Unable to synchronize closing-date notifications.', error);
  });
  return interval;
}
