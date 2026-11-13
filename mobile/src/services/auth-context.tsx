import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { apiRequest, authenticatedApiRequest, getAccessTokenKey } from './api';
import {
  persistAccountType,
  restoreAccountType,
  type AccountType,
  type AccountTypePreferenceStorage,
} from './account-type-preference';

export type AuthUser = {
  id: string;
  email: string;
  role: 'user' | 'admin';
  createdAt: string;
};

type AuthResponse = { user: AuthUser; accessToken?: string; refreshToken?: string };
type AuthContextValue = {
  user: AuthUser | null;
  accountType: AccountType;
  isLoading: boolean;
  isSessionVerified: boolean;
  error: string | null;
  profileRevision: number;
  profileUpdated: () => void;
  signIn: (email: string, password: string) => Promise<AuthUser>;
  setAccountType: (accountType: AccountType) => Promise<void>;
  verifyCurrentUser: () => Promise<AuthUser>;
  confirmVerifiedUser: (user: AuthUser) => void;
  signUp: (
    input: {
      fullName: string;
      email: string;
      password: string;
      privacyConsent: true;
    },
    accountType?: AccountType,
  ) => Promise<AuthUser>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const accountTypeStorage: AccountTypePreferenceStorage = {
  async getItem(key) {
    if (Platform.OS === 'web') {
      return typeof window === 'undefined' ? null : window.localStorage.getItem(key);
    }
    return SecureStore.getItemAsync(key);
  },
  async setItem(key, value) {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined') {
        throw new Error('Account type selection is not available before the browser loads.');
      }
      window.localStorage.setItem(key, value);
      return;
    }
    await SecureStore.setItemAsync(key, value);
  },
};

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
  const [accountType, setAccountTypeState] = useState<AccountType>('user');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profileRevision, setProfileRevision] = useState(0);
  const [isSessionVerified, setIsSessionVerified] = useState(false);
  const sessionRevision = useRef(0);

  useEffect(() => {
    let active = true;
    const revision = sessionRevision.current;
    async function restoreSession() {
      try {
        const savedAccountType = await restoreAccountType(accountTypeStorage);
        if (active && sessionRevision.current === revision) {
          setAccountTypeState(savedAccountType);
        }
      } catch {
        if (active && sessionRevision.current === revision) {
          setError('Your account-type selection could not be restored. Choose an account type before continuing.');
        }
      }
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
        if (active && sessionRevision.current === revision) {
          setUser(response.user);
          setIsSessionVerified(true);
        }
      } catch (sessionError) {
        const status = (sessionError as { status?: number }).status;
        if (
          active &&
          sessionRevision.current === revision &&
          Platform.OS !== 'web' &&
          status !== 401
        ) {
          if (active) setError(
            sessionError instanceof Error
              ? sessionError.message
              : 'Unable to restore your session.',
          );
        }
        if (
          active &&
          sessionRevision.current === revision &&
          Platform.OS !== 'web' &&
          status === 401
        ) {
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
    sessionRevision.current += 1;
    setIsSessionVerified(false);
    setError(null);
    const response = await apiRequest<AuthResponse>(
      Platform.OS === 'web' ? '/auth/web/login' : '/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
    );
    await saveSession(response);
    setUser(response.user);
    return response.user;
  }, []);

  const setAccountType = useCallback(async (nextAccountType: AccountType) => {
    await persistAccountType(accountTypeStorage, nextAccountType);
    setAccountTypeState(nextAccountType);
    setError(null);
  }, []);

  const verifyCurrentUser = useCallback(async () => {
    const revision = sessionRevision.current;
    const response = await authenticatedApiRequest<{ user: AuthUser }>('/auth/me');
    if (revision !== sessionRevision.current) {
      throw new Error('The authenticated session changed before it could be verified.');
    }
    return response.user;
  }, []);

  const confirmVerifiedUser = useCallback((verifiedUser: AuthUser) => {
    setUser(verifiedUser);
    setIsSessionVerified(true);
  }, []);

  const signUp = useCallback(async (
    input: {
      fullName: string;
      email: string;
      password: string;
      privacyConsent: true;
    },
    accountType: AccountType = 'user',
  ) => {
    sessionRevision.current += 1;
    setIsSessionVerified(false);
    setError(null);
    const registrationPath = accountType === 'admin'
      ? Platform.OS === 'web'
        ? '/auth/web/admin/register'
        : '/auth/admin/register'
      : Platform.OS === 'web'
        ? '/auth/web/register'
        : '/auth/register';
    const response = await apiRequest<AuthResponse>(
      registrationPath,
      { method: 'POST', body: JSON.stringify(input) },
    );
    if (response.user.role !== accountType) {
      throw new Error('The registered account role could not be verified.');
    }
    await saveSession(response);
    setUser(response.user);
    setIsSessionVerified(true);
    return response.user;
  }, []);

  const signOut = useCallback(async () => {
    sessionRevision.current += 1;
    setIsSessionVerified(false);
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
      accountType,
      isLoading,
      error,
      profileRevision,
      profileUpdated,
      isSessionVerified,
      signIn,
      setAccountType,
      verifyCurrentUser,
      confirmVerifiedUser,
      signUp,
      signOut,
    }),
    [
      user,
      accountType,
      isLoading,
      error,
      profileRevision,
      profileUpdated,
      isSessionVerified,
      signIn,
      setAccountType,
      verifyCurrentUser,
      confirmVerifiedUser,
      signUp,
      signOut,
    ],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider.');
  return context;
}
