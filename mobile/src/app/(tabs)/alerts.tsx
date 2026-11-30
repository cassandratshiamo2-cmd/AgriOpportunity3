import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AgriColors } from '@/constants/agrio-design';
import { useAuth } from '@/services/auth-context';
import { authenticatedApiRequest } from '@/services/api';
import { useUnreadNotifications } from '@/services/unread-notifications';
import {
  filterNotificationsByReadStatus,
  getNotificationOpportunityRoute,
  getNotificationUnavailableReason,
  getSouthAfricanDateKey,
  markNotificationsRead,
  removeNotificationById,
  type NotificationReadFilter,
} from '@/services/notification-presentation';

type NotificationType = 'closing_soon' | 'new_match' | 'opportunity_update';
type OpportunityStatus = 'draft' | 'published' | 'closed';
type NotificationItem = {
  id: string;
  opportunityId: string | null;
  opportunityStatus?: OpportunityStatus | null;
  opportunityClosingDate?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
};
type NotificationsResponse = {
  items: NotificationItem[];
  delivery: 'in-app';
  hasMore: boolean;
  nextOffset: number | null;
  unreadCount: number;
};
type NotificationsRequest = {
  ownerId: string;
  status: 'ready' | 'error';
  items: NotificationItem[];
  error?: string;
  hasMore?: boolean;
  nextOffset?: number | null;
};
const EMPTY_NOTIFICATIONS: NotificationItem[] = [];
const requestTimeoutMs = 12000;
const refreshIntervalMs = 5 * 60 * 1_000;

function withRequestTimeout<T>(request: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('The server took too long to respond. Please try again.')),
      requestTimeoutMs,
    );
    request.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

function isUnauthorized(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error &&
    error.status === 401;
}

function relativeDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const dateKey = getSouthAfricanDateKey(date);
  const todayKey = getSouthAfricanDateKey(new Date());
  if (dateKey === todayKey) {
    return date.toLocaleTimeString('en-ZA', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Africa/Johannesburg',
    });
  }
  const yesterday = new Date(`${todayKey}T00:00:00.000Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  if (dateKey === yesterday.toISOString().slice(0, 10)) {
    return 'Yesterday';
  }
  return date.toLocaleDateString('en-ZA', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Johannesburg',
  });
}

function notificationLabel(type: NotificationType): string {
  switch (type) {
    case 'closing_soon':
      return 'DEADLINE REMINDER';
    case 'new_match':
      return 'NEW MATCH';
    case 'opportunity_update':
      return 'OPPORTUNITY UPDATE';
  }
}

function notificationDay(value: string): 'today' | 'earlier' {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) &&
    getSouthAfricanDateKey(date) === getSouthAfricanDateKey(new Date())
    ? 'today'
    : 'earlier';
}

export default function AlertsScreen() {
  const router = useRouter();
  const { user, isLoading: isAuthLoading } = useAuth();
  const { unreadCount, setUnreadCount } = useUnreadNotifications();
  const [request, setRequest] = useState<NotificationsRequest | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [isMarkingAllRead, setIsMarkingAllRead] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [readFilter, setReadFilter] = useState<NotificationReadFilter>('all');
  const [deleteConfirmationId, setDeleteConfirmationId] = useState<string | null>(null);
  const [deletingNotificationId, setDeletingNotificationId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const isLoading = isAuthLoading || user !== null &&
    (request?.ownerId !== user.id || request?.status !== 'ready');
  const isError = user !== null && request?.ownerId === user.id && request?.status === 'error';
  const items = user !== null && request?.ownerId === user.id && request?.status === 'ready'
    ? request.items
    : EMPTY_NOTIFICATIONS;
  const visibleItems = useMemo(
    () => filterNotificationsByReadStatus(items, readFilter),
    [items, readFilter],
  );
  const todayItems = useMemo(
    () => visibleItems.filter((item) => notificationDay(item.createdAt) === 'today'),
    [visibleItems],
  );
  const earlierItems = useMemo(
    () => visibleItems.filter((item) => notificationDay(item.createdAt) !== 'today'),
    [visibleItems],
  );

  useEffect(() => {
    if (!user) return;
    const interval = setInterval(
      () => setReloadKey((value) => value + 1),
      refreshIntervalMs,
    );
    return () => clearInterval(interval);
  }, [user]);

  useEffect(() => {
    let active = true;
    if (!user) return;
    void withRequestTimeout(
      authenticatedApiRequest<NotificationsResponse>('/notifications?limit=100'),
    )
      .then(({ items: notifications, hasMore, nextOffset, unreadCount: nextUnreadCount }) => {
        if (active) {
          setUnreadCount(nextUnreadCount);
          setRequest({
            ownerId: user.id,
            status: 'ready',
            items: notifications,
            hasMore,
            nextOffset,
          });
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setRequest({
          ownerId: user.id,
          status: 'error',
          items: [],
          error: isUnauthorized(error)
            ? 'Your session has expired. Sign in again to view your alerts.'
            : error instanceof Error
              ? error.message
              : 'Unable to load alerts.',
        });
      });
    return () => {
      active = false;
    };
  }, [reloadKey, setUnreadCount, user]);

  async function markAllRead() {
    if (!user || unreadCount === 0 || isMarkingAllRead) return;
    setIsMarkingAllRead(true);
    setReadError(null);
    try {
      await withRequestTimeout(
        authenticatedApiRequest('/notifications/read-all', { method: 'PATCH' }),
      );
      const readAt = new Date().toISOString();
      setUnreadCount(0);
      setRequest((current) => current && current.ownerId === user.id && current.status === 'ready'
        ? {
          ...current,
          items: markNotificationsRead(current.items, readAt),
        }
        : current);
    } catch (error) {
      setReadError(error instanceof Error ? error.message : 'Unable to mark alerts as read.');
    } finally {
      setIsMarkingAllRead(false);
    }
  }

  async function openNotification(item: NotificationItem) {
    if (user && !item.readAt) {
      setReadError(null);
      try {
        const { notification } = await withRequestTimeout(
          authenticatedApiRequest<{ notification: NotificationItem }>(
            `/notifications/${encodeURIComponent(item.id)}/read`,
            { method: 'PATCH' },
          ),
        );
        setRequest((current) => current && current.ownerId === user.id &&
          current.status === 'ready'
          ? {
            ...current,
            items: current.items.map((currentItem) =>
              currentItem.id === item.id
                ? {
                  ...currentItem,
                  ...notification,
                  opportunityStatus: currentItem.opportunityStatus,
                  opportunityClosingDate: currentItem.opportunityClosingDate,
                }
                : currentItem),
          }
          : current);
        if (!item.readAt) {
          setUnreadCount((current) => Math.max(0, current - 1));
        }
      } catch (error) {
        setReadError(error instanceof Error ? error.message : 'Unable to mark this alert as read.');
      }
    }
    const route = getNotificationOpportunityRoute(item);
    if (route) router.push(route);
  }

  async function loadMoreNotifications() {
    if (
      !user ||
      request?.ownerId !== user.id ||
      request.status !== 'ready' ||
      !request.hasMore ||
      request.nextOffset === null ||
      request.nextOffset === undefined ||
      isLoadingMore ||
      deletingNotificationId !== null
    ) {
      return;
    }

    setIsLoadingMore(true);
    setLoadMoreError(null);
    try {
      const { items: olderItems, hasMore, nextOffset } = await withRequestTimeout(
        authenticatedApiRequest<NotificationsResponse>(
          `/notifications?limit=100&offset=${request.nextOffset}`,
        ),
      );
      setRequest((current) => {
        if (
          !current ||
          current.ownerId !== user.id ||
          current.status !== 'ready'
        ) {
          return current;
        }
        const existingIds = new Set(current.items.map((item) => item.id));
        return {
          ...current,
          items: [
            ...current.items,
            ...olderItems.filter((item) => !existingIds.has(item.id)),
          ],
          hasMore,
          nextOffset,
        };
      });
    } catch (error) {
      setLoadMoreError(
        error instanceof Error ? error.message : 'Unable to load older notifications.',
      );
    } finally {
      setIsLoadingMore(false);
    }
  }

  function requestNotificationDeletion(itemId: string) {
    setDeleteError(null);
    setDeleteConfirmationId(itemId);
  }

  function cancelNotificationDeletion() {
    setDeleteError(null);
    setDeleteConfirmationId(null);
  }

  async function deleteNotification(item: NotificationItem) {
    if (!user || deletingNotificationId || isLoadingMore) return;
    setDeletingNotificationId(item.id);
    setDeleteError(null);
    setDeleteConfirmationId(null);
    setRequest((current) => current && current.ownerId === user.id &&
      current.status === 'ready'
      ? {
        ...current,
        items: removeNotificationById(current.items, item.id),
        nextOffset: typeof current.nextOffset === 'number'
          ? Math.max(0, current.nextOffset - 1)
          : current.nextOffset,
      }
      : current);

    try {
      await withRequestTimeout(
        authenticatedApiRequest<void>(
          `/notifications/${encodeURIComponent(item.id)}`,
          { method: 'DELETE' },
        ),
      );
      if (!item.readAt) {
        setUnreadCount((current) => Math.max(0, current - 1));
      }
      setRequest((current) => current && current.ownerId === user.id &&
        current.status === 'ready'
        ? {
          ...current,
          items: removeNotificationById(current.items, item.id),
        }
        : current);
    } catch (error) {
      setRequest((current) => {
        if (
          !current ||
          current.ownerId !== user.id ||
          current.status !== 'ready' ||
          current.items.some((currentItem) => currentItem.id === item.id)
        ) {
          return current;
        }
        return {
          ...current,
          items: [...current.items, item].sort(
            (first, second) =>
              new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime(),
          ),
          nextOffset: typeof current.nextOffset === 'number'
            ? current.nextOffset + 1
            : current.nextOffset,
        };
      });
      setDeleteError(
        error instanceof Error ? error.message : 'Unable to delete this notification.',
      );
      setDeleteConfirmationId(item.id);
    } finally {
      setDeletingNotificationId(null);
    }
  }

  function retry() {
    setRequest(null);
    setReloadKey((value) => value + 1);
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.screen}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>Notifications</Text>
            <Text style={styles.subtitle}>Your updates and reminders</Text>
          </View>
          {user ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: unreadCount === 0 || isMarkingAllRead }}
              disabled={unreadCount === 0 || isMarkingAllRead}
              onPress={() => void markAllRead()}
              style={({ pressed }) => [
                styles.markAllButton,
                unreadCount === 0 && styles.markAllButtonDisabled,
                pressed && styles.pressed,
              ]}>
              {isMarkingAllRead
                ? <ActivityIndicator size="small" color={AgriColors.burgundy} />
                : <Text style={[
                  styles.markAllText,
                  unreadCount === 0 && styles.markAllTextDisabled,
                ]}>Mark all read</Text>}
            </Pressable>
          ) : null}
        </View>

        {user ? (
          <View style={styles.filterRow}>
            {([
              ['all', 'All'],
              ['unread', 'Unread'],
              ['read', 'Read'],
            ] as const).map(([filter, label]) => (
              <Pressable
                key={filter}
                accessibilityRole="button"
                accessibilityState={{ selected: readFilter === filter }}
                onPress={() => setReadFilter(filter)}
                style={({ pressed }) => [
                  styles.filterButton,
                  readFilter === filter && styles.filterButtonSelected,
                  pressed && styles.pressed,
                ]}>
                <Text style={[
                  styles.filterButtonText,
                  readFilter === filter && styles.filterButtonTextSelected,
                ]}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {isLoading ? (
          <View style={styles.centeredState}>
            <ActivityIndicator color={AgriColors.success} />
            <Text style={styles.stateText}>Loading your alerts…</Text>
          </View>
        ) : !user ? (
          <View style={styles.centeredState}>
            <View style={styles.statusIcon}>
              <CheckIcon />
            </View>
            <Text style={styles.emptyTitle}>Sign in to view your alerts</Text>
            <Text style={styles.emptyMessage}>Your updates and reminders are private to your account.</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/login')}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Log in</Text>
            </Pressable>
          </View>
        ) : isError ? (
          <View style={styles.centeredState}>
            <Text style={styles.emptyTitle}>Notifications unavailable</Text>
            <Text accessibilityLiveRegion="polite" style={styles.emptyMessage}>
              {request?.error}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={retry}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}>
            {readError ? (
              <Text accessibilityLiveRegion="polite" style={styles.readError}>{readError}</Text>
            ) : null}
            <Text style={styles.historyHint}>
              Reading or marking read keeps notifications. Delete removes only one alert and
              won’t affect saved opportunities or application progress.
            </Text>
            {visibleItems.length === 0 ? (
              <View style={styles.emptyState}>
                <View style={styles.statusIcon}>
                  <CheckIcon />
                </View>
                <Text style={styles.emptyTitle}>
                  {readFilter === 'unread'
                    ? 'No unread notifications'
                    : readFilter === 'read'
                      ? 'No read notifications'
                      : 'You’re all caught up'}
                </Text>
                <Text style={styles.emptyMessage}>
                  {readFilter === 'all'
                    ? 'New updates and reminders will appear here.'
                    : 'Choose another view to see your other notifications.'}
                </Text>
              </View>
            ) : (
              <>
                {todayItems.length > 0 ? (
                  <NotificationSection
                    heading="TODAY"
                    items={todayItems}
                    onOpen={(item) => void openNotification(item)}
                    onRequestDelete={requestNotificationDeletion}
                    onCancelDelete={cancelNotificationDeletion}
                    onDelete={(item) => void deleteNotification(item)}
                    deleteConfirmationId={deleteConfirmationId}
                    deletingNotificationId={deletingNotificationId}
                    deleteError={deleteError}
                    isLoadingMore={isLoadingMore}
                  />
                ) : null}
                {earlierItems.length > 0 ? (
                  <NotificationSection
                    heading="EARLIER"
                    items={earlierItems}
                    onOpen={(item) => void openNotification(item)}
                    onRequestDelete={requestNotificationDeletion}
                    onCancelDelete={cancelNotificationDeletion}
                    onDelete={(item) => void deleteNotification(item)}
                    deleteConfirmationId={deleteConfirmationId}
                    deletingNotificationId={deletingNotificationId}
                    deleteError={deleteError}
                    isLoadingMore={isLoadingMore}
                  />
                ) : null}
              </>
            )}
            {loadMoreError ? (
              <Text accessibilityLiveRegion="polite" style={styles.deleteError}>
                {loadMoreError}
              </Text>
            ) : null}
            {request?.status === 'ready' && request.hasMore ? (
              <Pressable
                accessibilityRole="button"
                disabled={
                  isLoadingMore ||
                  deletingNotificationId !== null ||
                  deleteConfirmationId !== null
                }
                onPress={() => void loadMoreNotifications()}
                style={({ pressed }) => [
                  styles.loadMoreButton,
                  (isLoadingMore || deletingNotificationId !== null ||
                    deleteConfirmationId !== null) && styles.disabledDeleteButton,
                  pressed && styles.pressed,
                ]}>
                {isLoadingMore
                  ? <ActivityIndicator size="small" color={AgriColors.burgundy} />
                  : <Text style={styles.loadMoreText}>Load older notifications</Text>}
              </Pressable>
            ) : null}
          </ScrollView>
        )}
      </View>
    </SafeAreaView>
  );
}

function NotificationSection({
  heading,
  items,
  onOpen,
  onRequestDelete,
  onCancelDelete,
  onDelete,
  deleteConfirmationId,
  deletingNotificationId,
  deleteError,
  isLoadingMore,
}: {
  heading: string;
  items: NotificationItem[];
  onOpen: (item: NotificationItem) => void;
  onRequestDelete: (itemId: string) => void;
  onCancelDelete: () => void;
  onDelete: (item: NotificationItem) => void;
  deleteConfirmationId: string | null;
  deletingNotificationId: string | null;
  deleteError: string | null;
  isLoadingMore: boolean;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionHeading}>{heading}</Text>
      {items.map((item) => {
        const unavailableReason = getNotificationUnavailableReason(item);
        const isConfirmingDelete = deleteConfirmationId === item.id;
        const isDeleting = deletingNotificationId === item.id;
        return (
          <View key={item.id} style={styles.notificationItem}>
            <View style={styles.cardRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${notificationLabel(item.type)}: ${item.title}${item.readAt ? '' : ', unread'}${unavailableReason ? `, ${unavailableReason}` : ''}`}
                onPress={() => onOpen(item)}
                style={({ pressed }) => [
                  styles.card,
                  !item.readAt && styles.unreadCard,
                  pressed && styles.pressed,
                ]}>
                <NotificationIcon type={item.type} />
                <View style={styles.cardCopy}>
                  <Text style={styles.typeLabel}>{notificationLabel(item.type)}</Text>
                  <Text numberOfLines={1} style={styles.cardTitle}>{item.title}</Text>
                  {unavailableReason ? (
                    <Text numberOfLines={1} style={styles.availabilityNotice}>
                      {unavailableReason}
                    </Text>
                  ) : null}
                  <Text numberOfLines={2} style={styles.cardBody}>{item.body}</Text>
                  <Text style={styles.timeText}>{relativeDate(item.createdAt)}</Text>
                </View>
                {!item.readAt ? <View style={styles.unreadDot} /> : null}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Delete notification: ${item.title}`}
                disabled={deletingNotificationId !== null || isLoadingMore}
                onPress={() => onRequestDelete(item.id)}
                style={({ pressed }) => [
                  styles.deleteButton,
                  (deletingNotificationId !== null || isLoadingMore) &&
                    styles.disabledDeleteButton,
                  pressed && styles.pressed,
                ]}>
                <Text style={styles.deleteButtonText}>Delete</Text>
              </Pressable>
            </View>
            {isConfirmingDelete ? (
              <View style={styles.deleteConfirmation}>
                <Text style={styles.deleteConfirmationText}>
                  Remove only this notification? Saved opportunities, applications, and progress
                  will remain unchanged.
                </Text>
                {deleteError ? (
                  <Text accessibilityLiveRegion="polite" style={styles.deleteError}>
                    {deleteError}
                  </Text>
                ) : null}
                <View style={styles.deleteConfirmationActions}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={isDeleting}
                    onPress={onCancelDelete}
                    style={({ pressed }) => [
                      styles.keepNotificationButton,
                      pressed && styles.pressed,
                    ]}>
                    <Text style={styles.keepNotificationText}>Keep</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={isDeleting}
                    onPress={() => onDelete(item)}
                    style={({ pressed }) => [
                      styles.confirmDeleteButton,
                      pressed && styles.pressed,
                    ]}>
                    {isDeleting
                      ? <ActivityIndicator size="small" color={AgriColors.paper} />
                      : <Text style={styles.confirmDeleteText}>Delete notification</Text>}
                  </Pressable>
                </View>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function NotificationIcon({ type }: { type: NotificationType }) {
  return (
    <View style={[
      styles.iconTile,
      type === 'closing_soon' && styles.deadlineTile,
      type === 'opportunity_update' && styles.updateTile,
    ]}>
      {type === 'closing_soon'
        ? <ClockIcon />
        : type === 'new_match'
          ? <SproutIcon />
          : <CheckIcon />}
    </View>
  );
}

function ClockIcon() {
  return (
    <View style={styles.clock}>
      <View style={styles.clockHand} />
      <View style={styles.clockMinuteHand} />
    </View>
  );
}

function SproutIcon() {
  return (
    <View style={styles.sprout}>
      <View style={styles.sproutStem} />
      <View style={styles.sproutLeafLeft} />
      <View style={styles.sproutLeafRight} />
    </View>
  );
}

function CheckIcon() {
  return (
    <View style={styles.checkIcon}>
      <View style={styles.checkShort} />
      <View style={styles.checkLong} />
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: AgriColors.canvas,
  },
  screen: {
    flex: 1,
    width: '100%',
    maxWidth: 430,
    alignSelf: 'center',
    backgroundColor: AgriColors.canvas,
  },
  header: {
    minHeight: 65,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: AgriColors.burgundy,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    color: AgriColors.sand,
    fontSize: 17,
    lineHeight: 21,
    fontWeight: '700',
  },
  subtitle: {
    marginTop: 1,
    color: AgriColors.sand,
    fontSize: 9,
    lineHeight: 13,
  },
  markAllButton: {
    minHeight: 38,
    minWidth: 100,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: AgriColors.paper,
    borderWidth: 1,
    borderColor: AgriColors.sand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markAllButtonDisabled: {
    backgroundColor: AgriColors.sand,
  },
  markAllText: {
    color: AgriColors.burgundy,
    fontSize: 12,
    fontWeight: '800',
  },
  markAllTextDisabled: {
    color: AgriColors.darkBrown,
  },
  filterRow: {
    paddingHorizontal: 13,
    paddingTop: 10,
    flexDirection: 'row',
    gap: 8,
  },
  historyHint: {
    marginBottom: 10,
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 13,
  },
  loadMoreButton: {
    minHeight: 38,
    marginTop: 7,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 9,
    backgroundColor: AgriColors.paper,
  },
  loadMoreText: {
    color: AgriColors.olive,
    fontSize: 10,
    fontWeight: '700',
  },
  filterButton: {
    minHeight: 32,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 16,
    backgroundColor: AgriColors.paper,
  },
  filterButtonSelected: {
    borderColor: AgriColors.olive,
    backgroundColor: AgriColors.olive,
  },
  filterButtonText: {
    color: AgriColors.text,
    fontSize: 10,
    fontWeight: '700',
  },
  filterButtonTextSelected: {
    color: AgriColors.paper,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 13,
    paddingTop: 15,
    paddingBottom: 100,
  },
  section: {
    marginBottom: 12,
  },
  sectionHeading: {
    marginBottom: 8,
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 12,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  card: {
    flex: 1,
    minWidth: 0,
    minHeight: 76,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#D6E3E5',
    borderRadius: 12,
    backgroundColor: AgriColors.paper,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    shadowColor: AgriColors.darkBrown,
    shadowOpacity: 0.08,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  unreadCard: {
    borderColor: AgriColors.olive,
    shadowColor: '#172024',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  notificationItem: {
    marginBottom: 7,
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 6,
  },
  deleteButton: {
    width: 58,
    minHeight: 76,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: AgriColors.burgundy,
    borderRadius: 10,
    backgroundColor: AgriColors.paper,
  },
  disabledDeleteButton: {
    opacity: 0.55,
  },
  deleteButtonText: {
    color: AgriColors.burgundy,
    fontSize: 9,
    fontWeight: '700',
  },
  deleteConfirmation: {
    marginTop: 5,
    padding: 9,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 9,
    backgroundColor: AgriColors.paper,
  },
  deleteConfirmationText: {
    color: AgriColors.text,
    fontSize: 10,
    lineHeight: 14,
  },
  deleteConfirmationActions: {
    marginTop: 7,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 7,
  },
  keepNotificationButton: {
    minHeight: 32,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 7,
    backgroundColor: AgriColors.paper,
  },
  keepNotificationText: {
    color: AgriColors.text,
    fontSize: 9,
    fontWeight: '700',
  },
  confirmDeleteButton: {
    minHeight: 32,
    minWidth: 100,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    backgroundColor: AgriColors.burgundy,
  },
  confirmDeleteText: {
    color: AgriColors.paper,
    fontSize: 9,
    fontWeight: '700',
  },
  deleteError: {
    marginTop: 5,
    color: AgriColors.burgundy,
    fontSize: 9,
    lineHeight: 13,
  },
  iconTile: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.sand,
  },
  deadlineTile: {
    backgroundColor: AgriColors.harvest,
  },
  updateTile: {
    backgroundColor: AgriColors.sand,
  },
  cardCopy: {
    flex: 1,
    minWidth: 0,
  },
  typeLabel: {
    color: AgriColors.olive,
    fontSize: 9,
    lineHeight: 12,
    fontWeight: '700',
    letterSpacing: 0.55,
  },
  cardTitle: {
    marginTop: 2,
    color: AgriColors.text,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '700',
  },
  availabilityNotice: {
    marginTop: 2,
    color: AgriColors.darkBrown,
    fontSize: 9,
    lineHeight: 12,
    fontWeight: '700',
  },
  cardBody: {
    marginTop: 2,
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 13,
  },
  timeText: {
    marginTop: 2,
    color: '#52646A',
    fontSize: 9,
    lineHeight: 12,
  },
  unreadDot: {
    width: 8,
    height: 8,
    marginTop: 1,
    borderRadius: 3,
    backgroundColor: AgriColors.harvest,
  },
  clock: {
    width: 12,
    height: 12,
    borderWidth: 1,
    borderColor: AgriColors.darkBrown,
    borderRadius: 6,
  },
  clockHand: {
    position: 'absolute',
    left: 5,
    top: 2,
    width: 1,
    height: 4,
    backgroundColor: AgriColors.darkBrown,
  },
  clockMinuteHand: {
    position: 'absolute',
    left: 5,
    top: 5,
    width: 3,
    height: 1,
    backgroundColor: AgriColors.darkBrown,
  },
  sprout: {
    width: 14,
    height: 15,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  sproutStem: {
    position: 'absolute',
    bottom: 1,
    width: 1,
    height: 9,
    backgroundColor: AgriColors.success,
    transform: [{ rotate: '25deg' }],
  },
  sproutLeafLeft: {
    position: 'absolute',
    left: 2,
    top: 3,
    width: 7,
    height: 4,
    borderTopLeftRadius: 7,
    borderBottomRightRadius: 7,
    backgroundColor: '#52646A',
    transform: [{ rotate: '-22deg' }],
  },
  sproutLeafRight: {
    position: 'absolute',
    right: 1,
    top: 1,
    width: 7,
    height: 4,
    borderTopRightRadius: 7,
    borderBottomLeftRadius: 7,
    backgroundColor: AgriColors.success,
    transform: [{ rotate: '18deg' }],
  },
  checkIcon: {
    width: 14,
    height: 14,
  },
  checkShort: {
    position: 'absolute',
    left: 2,
    top: 7,
    width: 4,
    height: 1,
    backgroundColor: '#52646A',
    transform: [{ rotate: '45deg' }],
  },
  checkLong: {
    position: 'absolute',
    left: 4,
    top: 6,
    width: 8,
    height: 1,
    backgroundColor: '#52646A',
    transform: [{ rotate: '-45deg' }],
  },
  centeredState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    paddingBottom: 70,
  },
  emptyState: {
    alignItems: 'center',
    paddingTop: 75,
    paddingHorizontal: 28,
  },
  statusIcon: {
    width: 42,
    height: 42,
    marginBottom: 10,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.olive,
  },
  emptyTitle: {
    color: AgriColors.text,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyMessage: {
    maxWidth: 240,
    marginTop: 6,
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 14,
    textAlign: 'center',
  },
  stateText: {
    marginTop: 10,
    color: AgriColors.muted,
    fontSize: 9,
  },
  primaryButton: {
    minHeight: 34,
    marginTop: 13,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: AgriColors.forest,
  },
  primaryButtonText: {
    color: AgriColors.paper,
    fontSize: 9,
    fontWeight: '700',
  },
  readError: {
    marginBottom: 9,
    color: '#172024',
    fontSize: 9,
    lineHeight: 13,
  },
  pressed: {
    opacity: 0.75,
  },
});
