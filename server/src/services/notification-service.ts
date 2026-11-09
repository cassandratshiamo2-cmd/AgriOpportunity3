import { and, eq, gte, lte, sql } from 'drizzle-orm';

import { getDatabase } from '../db/client.js';
import {
  notifications,
  opportunities,
  profiles,
  savedOpportunities,
  users,
} from '../db/schema/index.js';

function hasProfileMatch(
  opportunity: typeof opportunities.$inferSelect,
  profile: typeof profiles.$inferSelect,
): boolean {
  const searchText = [
    opportunity.title,
    opportunity.description,
    opportunity.category,
    ...opportunity.requirements,
    ...opportunity.educationRequirements,
    ...opportunity.skillsRequirements,
  ].join(' ').toLowerCase();
  return Boolean(
    (profile.fieldOfStudy && searchText.includes(profile.fieldOfStudy.toLowerCase())) ||
    (profile.institution && searchText.includes(profile.institution.toLowerCase())) ||
    (profile.educationLevel && searchText.includes(profile.educationLevel.toLowerCase())) ||
    profile.interests.some((interest) => searchText.includes(interest.toLowerCase())) ||
    profile.skills.some((skill) => searchText.includes(skill.toLowerCase())) ||
    (profile.location &&
      opportunity.location.toLowerCase().includes(profile.location.toLowerCase())),
  );
}

export async function recordNewOpportunityNotifications(
  opportunity: typeof opportunities.$inferSelect,
): Promise<void> {
  const candidates = await getDatabase()
    .select({ userId: users.id, profile: profiles })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId));
  const matchingUsers = candidates.filter(({ profile }) =>
    hasProfileMatch(opportunity, profile),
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
      dedupeKey: `new-match:${opportunity.id}`,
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
    })
    .from(savedOpportunities)
    .innerJoin(opportunities, eq(savedOpportunities.opportunityId, opportunities.id))
    .where(and(
      eq(opportunities.status, 'published'),
      gte(opportunities.closingDate, sql`CURRENT_DATE`),
      lte(opportunities.closingDate, sql`CURRENT_DATE + INTERVAL '7 days'`),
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
