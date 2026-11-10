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

type NotificationType = 'closing_soon' | 'new_match' | 'opportunity_update';
type NotificationItem = {
  id: string;
  opportunityId: string | null;
  type: NotificationType;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
};
type NotificationsResponse = { items: NotificationItem[]; delivery: 'in-app' };
type NotificationsRequest = {
  ownerId: string;
  status: 'ready' | 'error';
  items: NotificationItem[];
  error?: string;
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
  const today = new Date();
  const sameDay = date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  if (sameDay) {
    return date.toLocaleTimeString('en-ZA', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return 'Yesterday';
  }
  return date.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' });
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
  const today = new Date();
  return Number.isFinite(date.getTime()) &&
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
    ? 'today'
    : 'earlier';
}

export default function AlertsScreen() {
  const router = useRouter();
  const { user, isLoading: isAuthLoading } = useAuth();
  const [request, setRequest] = useState<NotificationsRequest | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [isMarkingAllRead, setIsMarkingAllRead] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);

  const isLoading = isAuthLoading || user !== null &&
    (request?.ownerId !== user.id || request?.status !== 'ready');
  const isError = user !== null && request?.ownerId === user.id && request?.status === 'error';
  const items = user !== null && request?.ownerId === user.id && request?.status === 'ready'
    ? request.items
    : EMPTY_NOTIFICATIONS;
  const unreadCount = items.filter((item) => !item.readAt).length;
  const todayItems = useMemo(
    () => items.filter((item) => notificationDay(item.createdAt) === 'today'),
    [items],
  );
  const earlierItems = useMemo(
    () => items.filter((item) => notificationDay(item.createdAt) !== 'today'),
    [items],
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
      .then(({ items: notifications }) => {
        if (active) {
          setRequest({ ownerId: user.id, status: 'ready', items: notifications });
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
  }, [reloadKey, user]);

  async function markAllRead() {
    if (!user || unreadCount === 0 || isMarkingAllRead) return;
    setIsMarkingAllRead(true);
    setReadError(null);
    try {
      await withRequestTimeout(
        authenticatedApiRequest('/notifications/read-all', { method: 'PATCH' }),
      );
      const readAt = new Date().toISOString();
      setRequest((current) => current && current.ownerId === user.id && current.status === 'ready'
        ? {
          ...current,
          items: current.items.map((item) => item.readAt ? item : { ...item, readAt }),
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
              currentItem.id === item.id ? notification : currentItem),
          }
          : current);
      } catch (error) {
        setReadError(error instanceof Error ? error.message : 'Unable to mark this alert as read.');
      }
    }
    if (item.opportunityId) {
      router.push({
        pathname: '/opportunity/[id]',
        params: { id: item.opportunityId },
      });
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
              style={({ pressed }) => [styles.markAllButton, pressed && styles.pressed]}>
              {isMarkingAllRead
                ? <ActivityIndicator size="small" color={AgriColors.success} />
                : <Text style={[
                  styles.markAllText,
                  unreadCount === 0 && styles.markAllTextDisabled,
                ]}>Mark all read</Text>}
            </Pressable>
          ) : null}
        </View>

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
            {items.length === 0 ? (
              <View style={styles.emptyState}>
                <View style={styles.statusIcon}>
                  <CheckIcon />
                </View>
                <Text style={styles.emptyTitle}>You’re all caught up</Text>
                <Text style={styles.emptyMessage}>New updates and reminders will appear here.</Text>
              </View>
            ) : (
              <>
                {todayItems.length > 0 ? (
                  <NotificationSection
                    heading="TODAY"
                    items={todayItems}
                    onOpen={(item) => void openNotification(item)}
                  />
                ) : null}
                {earlierItems.length > 0 ? (
                  <NotificationSection
                    heading="EARLIER"
                    items={earlierItems}
                    onOpen={(item) => void openNotification(item)}
                  />
                ) : null}
              </>
            )}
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
}: {
  heading: string;
  items: NotificationItem[];
  onOpen: (item: NotificationItem) => void;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionHeading}>{heading}</Text>
      {items.map((item) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          accessibilityLabel={`${notificationLabel(item.type)}: ${item.title}${item.readAt ? '' : ', unread'}`}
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
            <Text numberOfLines={2} style={styles.cardBody}>{item.body}</Text>
            <Text style={styles.timeText}>{relativeDate(item.createdAt)}</Text>
          </View>
          {!item.readAt ? <View style={styles.unreadDot} /> : null}
        </Pressable>
      ))}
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
    backgroundColor: AgriColors.paper,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    color: AgriColors.text,
    fontSize: 17,
    lineHeight: 21,
    fontWeight: '700',
  },
  subtitle: {
    marginTop: 1,
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 13,
  },
  markAllButton: {
    minHeight: 34,
    minWidth: 70,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  markAllText: {
    color: AgriColors.success,
    fontSize: 8,
    fontWeight: '700',
  },
  markAllTextDisabled: {
    color: '#A0AAA4',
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
    fontSize: 7,
    lineHeight: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  card: {
    minHeight: 67,
    marginBottom: 7,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#E8ECE7',
    borderRadius: 12,
    backgroundColor: AgriColors.paper,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  unreadCard: {
    borderColor: '#D8E9D7',
    shadowColor: '#183B2D',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  iconTile: {
    width: 26,
    height: 26,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF3E1',
  },
  deadlineTile: {
    backgroundColor: '#FFF2D8',
  },
  updateTile: {
    backgroundColor: '#F0F3F1',
  },
  cardCopy: {
    flex: 1,
    minWidth: 0,
  },
  typeLabel: {
    color: AgriColors.success,
    fontSize: 6,
    lineHeight: 8,
    fontWeight: '700',
    letterSpacing: 0.55,
  },
  cardTitle: {
    marginTop: 2,
    color: AgriColors.text,
    fontSize: 8,
    lineHeight: 11,
    fontWeight: '700',
  },
  cardBody: {
    marginTop: 2,
    color: AgriColors.muted,
    fontSize: 6,
    lineHeight: 9,
  },
  timeText: {
    marginTop: 2,
    color: '#8A9891',
    fontSize: 6,
    lineHeight: 8,
  },
  unreadDot: {
    width: 5,
    height: 5,
    marginTop: 1,
    borderRadius: 3,
    backgroundColor: AgriColors.success,
  },
  clock: {
    width: 12,
    height: 12,
    borderWidth: 1,
    borderColor: '#B77B20',
    borderRadius: 6,
  },
  clockHand: {
    position: 'absolute',
    left: 5,
    top: 2,
    width: 1,
    height: 4,
    backgroundColor: '#B77B20',
  },
  clockMinuteHand: {
    position: 'absolute',
    left: 5,
    top: 5,
    width: 3,
    height: 1,
    backgroundColor: '#B77B20',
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
    backgroundColor: '#6EAA62',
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
    backgroundColor: '#8A9891',
    transform: [{ rotate: '45deg' }],
  },
  checkLong: {
    position: 'absolute',
    left: 4,
    top: 6,
    width: 8,
    height: 1,
    backgroundColor: '#8A9891',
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
    backgroundColor: '#EAF3E1',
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
    fontSize: 8,
    lineHeight: 12,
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
    color: '#A93636',
    fontSize: 9,
    lineHeight: 13,
  },
  pressed: {
    opacity: 0.75,
  },
});
