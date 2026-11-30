import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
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

type OpportunityCounts = {
  total: number;
  published: number;
  drafts: number;
  archived: number;
};
type CountResponse = { total: number };

export default function AdminDashboardScreen() {
  const router = useRouter();
  const { user, isLoading: isAuthLoading, signOut } = useAuth();
  const [counts, setCounts] = useState<OpportunityCounts | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [isSigningOut, setIsSigningOut] = useState(false);

  useEffect(() => {
    if (isAuthLoading || user?.role !== 'admin') return;
    let active = true;
    const getStatusCount = (status?: string) => {
      const query = new URLSearchParams({ page: '1', pageSize: '1' });
      if (status) query.set('status', status);
      return authenticatedApiRequest<CountResponse>(
        `/admin/opportunities?${query.toString()}`,
      );
    };

    void Promise.all([
      getStatusCount(),
      getStatusCount('published'),
      getStatusCount('draft'),
      getStatusCount('closed'),
    ])
      .then(([all, published, drafts, archived]) => {
        if (!active) return;
        setCounts({
          total: all.total,
          published: published.total,
          drafts: drafts.total,
          archived: archived.total,
        });
        setError(null);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : 'Dashboard statistics could not be loaded.',
          );
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isAuthLoading, reloadKey, user?.id, user?.role]);

  async function logOut() {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await signOut();
    } catch (requestError) {
      setLogoutError(
        requestError instanceof Error
          ? `Sign-out could not be confirmed: ${requestError.message}`
          : 'Sign-out could not be confirmed.',
      );
    } finally {
      router.replace('/login');
      setIsSigningOut(false);
    }
  }

  if (isAuthLoading) {
    return (
      <SafeAreaView style={styles.centered}>
        <ActivityIndicator color={AgriColors.success} />
        <Text style={styles.bodyText}>Checking administrator access…</Text>
      </SafeAreaView>
    );
  }

  if (!user || user.role !== 'admin') {
    return (
      <SafeAreaView style={styles.centered}>
        <Text style={styles.title}>Administrator access required</Text>
        <Text style={styles.bodyText}>Sign in with an authorised administrator account to continue.</Text>
        <PrimaryButton label="Go to login" onPress={() => router.replace('/login')} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.screen}>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>AGRIOPPORTUNITY · ADMIN</Text>
            <Text style={styles.title}>Administrator Dashboard</Text>
            <Text style={styles.bodyText}>Welcome back. Manage listings and create opportunities.</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={isSigningOut}
            onPress={() => void logOut()}
            style={({ pressed }) => [styles.logoutButton, pressed && styles.pressed]}>
            <Text style={styles.logoutText}>{isSigningOut ? 'Signing out…' : 'Log out'}</Text>
          </Pressable>
        </View>
        {logoutError ? (
          <Text accessibilityLiveRegion="polite" style={styles.errorText}>{logoutError}</Text>
        ) : null}

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}>
          <Text style={styles.sectionTitle}>Opportunity overview</Text>
          {isLoading ? (
            <View style={styles.stateCard}>
              <ActivityIndicator color={AgriColors.success} />
              <Text style={styles.bodyText}>Loading live statistics…</Text>
            </View>
          ) : error ? (
            <View style={styles.stateCard}>
              <Text accessibilityLiveRegion="polite" style={styles.errorText}>{error}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setIsLoading(true);
                  setError(null);
                  setReloadKey((value) => value + 1);
                }}
                style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}>
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </View>
          ) : counts ? (
            <View style={styles.statsGrid}>
              <StatCard label="Total opportunities" value={counts.total} />
              <StatCard label="Published" value={counts.published} />
              <StatCard label="Drafts" value={counts.drafts} />
              <StatCard label="Archived" value={counts.archived} />
            </View>
          ) : null}

          <Text style={styles.sectionTitle}>Administration</Text>
          <DashboardAction
            eyebrow="LISTINGS"
            title="Manage Opportunities"
            description="Search, edit, publish, unpublish, or archive opportunity listings."
            onPress={() => router.push('/admin-opportunities')}
          />
          <DashboardAction
            eyebrow="CREATE"
            title="Add New Opportunity"
            description="Create a new opportunity, save it as a draft, and publish it when ready."
            onPress={() => router.push({ pathname: '/admin-opportunities', params: { create: '1' } })}
          />
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.statCard}>
      <Text style={styles.statValue}>{value.toLocaleString()}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function DashboardAction({
  eyebrow,
  title,
  description,
  onPress,
}: {
  eyebrow: string;
  title: string;
  description: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.actionCard, pressed && styles.pressed]}>
      <View style={styles.actionCopy}>
        <Text style={styles.actionEyebrow}>{eyebrow}</Text>
        <Text style={styles.actionTitle}>{title}</Text>
        <Text style={styles.actionDescription}>{description}</Text>
      </View>
      <Text style={styles.arrow}>›</Text>
    </Pressable>
  );
}

function PrimaryButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
      <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: AgriColors.canvas },
  screen: { flex: 1, width: '100%', maxWidth: 820, alignSelf: 'center' },
  header: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 15,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    backgroundColor: AgriColors.canvas,
  },
  headerCopy: { flex: 1 },
  eyebrow: { color: AgriColors.muted, fontSize: 9, fontWeight: '800', letterSpacing: 0.8 },
  title: { marginTop: 5, color: AgriColors.text, fontSize: 20, fontWeight: '800' },
  bodyText: { marginTop: 5, color: AgriColors.muted, fontSize: 11, lineHeight: 16 },
  logoutButton: { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 9, backgroundColor: AgriColors.paper },
  logoutText: { color: AgriColors.text, fontSize: 10, fontWeight: '800' },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 18, paddingTop: 18, paddingBottom: 28 },
  sectionTitle: { marginBottom: 10, color: AgriColors.text, fontSize: 13, fontWeight: '800' },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginBottom: 22 },
  statCard: {
    width: '48%',
    minHeight: 76,
    flexGrow: 1,
    padding: 13,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
  },
  statValue: { color: AgriColors.forest, fontSize: 21, fontWeight: '800' },
  statLabel: { marginTop: 5, color: AgriColors.muted, fontSize: 9, fontWeight: '700' },
  stateCard: {
    minHeight: 90,
    marginBottom: 22,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 13,
    backgroundColor: AgriColors.paper,
  },
  errorText: { color: '#172024', fontSize: 10, textAlign: 'center' },
  retryButton: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, backgroundColor: '#EAF3F5' },
  retryText: { color: AgriColors.forest, fontSize: 9, fontWeight: '800' },
  actionCard: {
    minHeight: 94,
    marginBottom: 9,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
  },
  actionCopy: { flex: 1 },
  actionEyebrow: {
    color: AgriColors.burgundy,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  actionTitle: { marginTop: 4, color: AgriColors.text, fontSize: 14, fontWeight: '800' },
  actionDescription: {
    marginTop: 5,
    color: AgriColors.darkBrown,
    fontSize: 12,
    lineHeight: 18,
  },
  arrow: { color: AgriColors.success, fontSize: 24 },
  centered: { flex: 1, padding: 24, alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: AgriColors.canvas },
  primaryButton: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, backgroundColor: AgriColors.forest },
  primaryText: { color: AgriColors.paper, fontSize: 10, fontWeight: '800' },
  pressed: { opacity: 0.72 },
});
