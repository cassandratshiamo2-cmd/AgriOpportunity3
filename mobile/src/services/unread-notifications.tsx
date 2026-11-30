import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { SetStateAction } from 'react';
import { AppState } from 'react-native';

import { useAuth } from './auth-context';
import { authenticatedApiRequest } from './api';

type UnreadCountResponse = { unreadCount: number };
type UnreadNotificationsContextValue = {
  unreadCount: number;
  setUnreadCount: (value: SetStateAction<number>) => void;
  refreshUnreadCount: () => Promise<void>;
};

const UnreadNotificationsContext = createContext<UnreadNotificationsContextValue>({
  unreadCount: 0,
  setUnreadCount: () => {},
  refreshUnreadCount: async () => {},
});
const refreshIntervalMs = 60 * 1_000;

export function UnreadNotificationsProvider({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();
  const ownerId = user?.id ?? null;
  const [countState, setCountState] = useState({ ownerId: null as string | null, count: 0 });
  const ownerIdRef = useRef(ownerId);
  const localChangeRevision = useRef(0);
  const inFlightRequest = useRef<{ ownerId: string; promise: Promise<void> } | null>(null);
  ownerIdRef.current = ownerId;

  const setUnreadCount = useCallback((value: SetStateAction<number>) => {
    if (!ownerId) return;
    localChangeRevision.current += 1;
    setCountState((current) => {
      const currentCount = current.ownerId === ownerId ? current.count : 0;
      const nextCount = typeof value === 'function' ? value(currentCount) : value;
      return { ownerId, count: Math.max(0, Math.floor(nextCount)) };
    });
  }, [ownerId]);

  const refreshUnreadCount = useCallback((): Promise<void> => {
    if (isLoading || !ownerId) return Promise.resolve();
    if (inFlightRequest.current?.ownerId === ownerId) {
      return inFlightRequest.current.promise;
    }

    const requestedOwnerId = ownerId;
    const revision = localChangeRevision.current;
    let promise: Promise<void>;
    promise = authenticatedApiRequest<UnreadCountResponse>('/notifications?limit=1')
      .then(({ unreadCount }) => {
        if (!Number.isSafeInteger(unreadCount) || unreadCount < 0) {
          throw new Error('The server returned an invalid unread notification count.');
        }
        if (
          ownerIdRef.current === requestedOwnerId &&
          localChangeRevision.current === revision
        ) {
          setCountState({ ownerId: requestedOwnerId, count: unreadCount });
        }
      })
      .catch((error: unknown) => {
        console.error('Unable to refresh unread notification count.', error);
      })
      .finally(() => {
        if (inFlightRequest.current?.promise === promise) {
          inFlightRequest.current = null;
        }
      });
    inFlightRequest.current = { ownerId: requestedOwnerId, promise };
    return promise;
  }, [isLoading, ownerId, setUnreadCount]);

  useEffect(() => {
    if (isLoading) return;
    if (!ownerId) {
      localChangeRevision.current += 1;
      inFlightRequest.current = null;
      setCountState({ ownerId: null, count: 0 });
      return;
    }

    void refreshUnreadCount();
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') void refreshUnreadCount();
    }, refreshIntervalMs);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshUnreadCount();
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [isLoading, ownerId, refreshUnreadCount]);

  const value = useMemo<UnreadNotificationsContextValue>(() => ({
    unreadCount: countState.ownerId === ownerId ? countState.count : 0,
    setUnreadCount,
    refreshUnreadCount,
  }), [countState, ownerId, refreshUnreadCount, setUnreadCount]);

  return (
    <UnreadNotificationsContext.Provider value={value}>
      {children}
    </UnreadNotificationsContext.Provider>
  );
}

export function useUnreadNotifications(): UnreadNotificationsContextValue {
  return useContext(UnreadNotificationsContext);
}
