import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';

import { apiRequest, getAccessTokenKey } from './api';

export type AuthUser = {
  id: string;
  email: string;
  role: 'user' | 'admin';
  createdAt: string;
};

type AuthResponse = { user: AuthUser; accessToken?: string; refreshToken?: string };
type AuthContextValue = {
  user: AuthUser | null;
  isLoading: boolean;
  error: string | null;
  profileRevision: number;
  profileUpdated: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: {
    fullName: string;
    email: string;
    password: string;
    privacyConsent: true;
  }) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

async function saveSession(response: AuthResponse): Promise<void> {
  if (Platform.OS !== 'web' && response.accessToken) {
    await SecureStore.setItemAsync(getAccessTokenKey(), response.accessToken);
  }
  if (Platform.OS !== 'web' && response.refreshToken) {
    await SecureStore.setItemAsync('agrio.refresh-token', response.refreshToken);
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profileRevision, setProfileRevision] = useState(0);

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        let accessToken = Platform.OS === 'web'
          ? undefined
          : (await SecureStore.getItemAsync(getAccessTokenKey())) ?? undefined;
        const refreshToken = Platform.OS === 'web'
          ? null
          : await SecureStore.getItemAsync('agrio.refresh-token');
        if (Platform.OS !== 'web' && !accessToken && !refreshToken) return;
        let response: { user: AuthUser };
        try {
          response = await apiRequest<{ user: AuthUser }>(
            '/auth/me',
            { headers: { 'x-agri-csrf': '1' } },
            accessToken,
          );
        } catch (sessionError) {
          if (Platform.OS === 'web' || (sessionError as { status?: number }).status !== 401) {
            throw sessionError;
          }
          if (!refreshToken) throw sessionError;
          const refreshed = await apiRequest<AuthResponse>('/auth/refresh', {
            method: 'POST',
            body: JSON.stringify({ refreshToken }),
          });
          await saveSession(refreshed);
          accessToken = refreshed.accessToken;
          response = await apiRequest<{ user: AuthUser }>(
            '/auth/me',
            { headers: { 'x-agri-csrf': '1' } },
            accessToken,
          );
        }
        if (active) setUser(response.user);
      } catch (sessionError) {
        const status = (sessionError as { status?: number }).status;
        if (Platform.OS !== 'web' && status !== 401) {
          if (active) setError(
            sessionError instanceof Error
              ? sessionError.message
              : 'Unable to restore your session.',
          );
        }
        if (Platform.OS !== 'web' && status === 401) {
          await SecureStore.deleteItemAsync(getAccessTokenKey());
          await SecureStore.deleteItemAsync('agrio.refresh-token');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    }
    void restoreSession();
    return () => {
      active = false;
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    setError(null);
    const response = await apiRequest<AuthResponse>(
      Platform.OS === 'web' ? '/auth/web/login' : '/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
    );
    await saveSession(response);
    setUser(response.user);
  }, []);

  const signUp = useCallback(async (input: {
    fullName: string;
    email: string;
    password: string;
    privacyConsent: true;
  }) => {
    setError(null);
    const response = await apiRequest<AuthResponse>(
      Platform.OS === 'web' ? '/auth/web/register' : '/auth/register',
      { method: 'POST', body: JSON.stringify(input) },
    );
    await saveSession(response);
    setUser(response.user);
  }, []);

  const signOut = useCallback(async () => {
    setError(null);
    try {
      await apiRequest(
        Platform.OS === 'web' ? '/auth/web/logout' : '/auth/logout',
        {
          method: 'POST',
          ...(Platform.OS !== 'web'
            ? {
                body: JSON.stringify({
                  refreshToken: await SecureStore.getItemAsync('agrio.refresh-token'),
                }),
              }
            : {}),
        },
        Platform.OS === 'web'
          ? undefined
          : (await SecureStore.getItemAsync(getAccessTokenKey())) ?? undefined,
      );
    } finally {
      if (Platform.OS !== 'web') {
        await SecureStore.deleteItemAsync(getAccessTokenKey());
        await SecureStore.deleteItemAsync('agrio.refresh-token');
      }
      setUser(null);
    }
  }, []);

  const profileUpdated = useCallback(() => {
    setProfileRevision((revision) => revision + 1);
  }, []);

  const value = useMemo(
    () => ({
      user,
      isLoading,
      error,
      profileRevision,
      profileUpdated,
      signIn,
      signUp,
      signOut,
    }),
    [user, isLoading, error, profileRevision, profileUpdated, signIn, signUp, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider.');
  return context;
}
