export type NotificationReadFilter = 'all' | 'unread' | 'read';

export type NotificationAvailabilityItem = {
  type: 'closing_soon' | 'new_match' | 'opportunity_update';
  opportunityId: string | null;
  opportunityStatus?: 'draft' | 'published' | 'closed' | null;
  opportunityClosingDate?: string | null;
};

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

export function filterNotificationsByReadStatus<T extends { readAt: string | null }>(
  items: readonly T[],
  filter: NotificationReadFilter,
): T[] {
  if (filter === 'unread') return items.filter((item) => item.readAt === null);
  if (filter === 'read') return items.filter((item) => item.readAt !== null);
  return [...items];
}

export function markNotificationsRead<T extends { readAt: string | null }>(
  items: readonly T[],
  readAt: string,
): T[] {
  return items.map((item) => item.readAt ? item : { ...item, readAt });
}

export function removeNotificationById<T extends { id: string }>(
  items: readonly T[],
  notificationId: string,
): T[] {
  return items.filter((item) => item.id !== notificationId);
}

export function getNotificationOpportunityRoute(item: { opportunityId: string | null }): {
  pathname: '/opportunity/[id]';
  params: { id: string };
} | null {
  return item.opportunityId
    ? { pathname: '/opportunity/[id]', params: { id: item.opportunityId } }
    : null;
}

export function getNotificationUnavailableReason(
  item: NotificationAvailabilityItem,
  now: Date = new Date(),
): string | null {
  if (!item.opportunityId) return 'This opportunity is no longer available.';
  if (item.opportunityStatus === 'closed') {
    return 'Archived opportunity — no longer available.';
  }
  if (item.opportunityStatus === 'draft') {
    return 'This opportunity is not published.';
  }
  if (
    item.opportunityStatus === 'published' &&
    item.opportunityClosingDate &&
    item.opportunityClosingDate < getSouthAfricanDateKey(now)
  ) {
    return 'Expired opportunity — its closing date has passed.';
  }
  return null;
}
