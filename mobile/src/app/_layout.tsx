import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments } from 'expo-router';
import { useEffect } from 'react';

import { useColorScheme } from '@/hooks/use-color-scheme';
import { AuthProvider, useAuth } from '@/services/auth-context';
import {
  shouldRedirectAdminToDashboard,
  shouldRedirectUserFromAdminScreens,
} from '@/services/admin-navigation';

function AuthenticatedNavigator() {
  const router = useRouter();
  const segments = useSegments();
  const { user, isLoading, isSessionVerified } = useAuth();

  useEffect(() => {
    if (shouldRedirectAdminToDashboard(isLoading, isSessionVerified, user?.role, segments)) {
      router.replace('/admin-dashboard');
    } else if (
      shouldRedirectUserFromAdminScreens(isLoading, isSessionVerified, user?.role, segments)
    ) {
      router.replace('/(tabs)/home');
    }
  }, [isLoading, isSessionVerified, router, segments, user?.role]);

  return <Stack screenOptions={{ headerShown: false }} />;
}

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <AuthProvider>
      <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
        <AuthenticatedNavigator />
      </ThemeProvider>
    </AuthProvider>
  );
}
