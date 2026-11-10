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

import type { Opportunity } from '@/components/opportunity-card';
import { AgriColors } from '@/constants/agrio-design';
import { useAuth } from '@/services/auth-context';
import { authenticatedApiRequest } from '@/services/api';
import { referenceOpportunities } from '@/data/reference-opportunities';
import { getReferenceSavedIds, toggleReferenceSavedId } from '@/services/reference-saved-store';

type SavedResponse = {
  items: { savedAt: string; opportunity: Opportunity }[];
};
type SavedRequest = {
  ownerId: string;
  status: 'ready' | 'error';
  items: { savedAt: string; opportunity: Opportunity }[];
  error?: string;
};

function isUnauthorized(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error &&
    error.status === 401;
}

function formatClosingDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleDateString('en-ZA', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export default function SavedOpportunitiesScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [request, setRequest] = useState<SavedRequest | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [sampleSavedOwnerId, setSampleSavedOwnerId] = useState<string | null>(null);
  const [sampleSavedIds, setSampleSavedIds] = useState<string[]>([]);
  const ownerId = user?.id ?? 'demo';
  const isLoading = sampleSavedOwnerId !== ownerId || Boolean(user) &&
    (request?.ownerId !== user?.id || request?.status !== 'ready');
  const isError = Boolean(user && request?.ownerId === user.id && request.status === 'error');
  const remoteSavedItems = user && request?.ownerId === user.id && request.status === 'ready'
    ? request.items
    : [];
  const savedItems = [
    ...remoteSavedItems,
    ...(sampleSavedOwnerId === ownerId
      ? referenceOpportunities
          .filter((opportunity) => sampleSavedIds.includes(opportunity.id))
          .map((opportunity) => ({ savedAt: '', opportunity }))
      : []),
  ];
  const requestError = isError ? request?.error : null;

  useEffect(() => {
    let active = true;
    void getReferenceSavedIds(ownerId).then((ids) => {
      if (active) {
        setSampleSavedOwnerId(ownerId);
        setSampleSavedIds(ids);
      }
    });
    if (!user) {
      return () => {
        active = false;
      };
    }

    void authenticatedApiRequest<SavedResponse>('/saved-opportunities')
      .then(({ items }) => {
        if (active) {
          setRequest({
            ownerId: user.id,
            status: 'ready',
            items,
          });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setRequest({
            ownerId: user.id,
            status: 'error',
            items: [],
            error: isUnauthorized(error)
              ? 'Your session has expired. Sign in again to view saved opportunities.'
              : error instanceof Error
                ? error.message
                : 'Unable to load saved opportunities.',
          });
        }
      });

    return () => {
      active = false;
    };
  }, [ownerId, reloadKey, user]);

  async function removeSaved(opportunity: Opportunity) {
    if (opportunity.isSample) {
      setRemovingId(opportunity.id);
      setRemoveError(null);
      try {
        const ids = await toggleReferenceSavedId(ownerId, opportunity.id);
        setSampleSavedOwnerId(ownerId);
        setSampleSavedIds(ids);
      } catch (error) {
        setRemoveError(
          error instanceof Error ? error.message : 'Unable to remove the sample listing.',
        );
      } finally {
        setRemovingId(null);
      }
      return;
    }
    if (!user) return;
    setRemovingId(opportunity.id);
    setRemoveError(null);
    try {
      await authenticatedApiRequest(
        `/saved-opportunities/${encodeURIComponent(opportunity.id)}`,
        { method: 'DELETE' },
      );
      setRequest((current) => {
        if (!current || current.ownerId !== user.id || current.status !== 'ready') {
          return current;
        }
        return {
          ...current,
          items: current.items.filter((item) => item.opportunity.id !== opportunity.id),
        };
      });
    } catch (error) {
      setRemoveError(
        error instanceof Error ? error.message : 'Unable to remove the saved opportunity.',
      );
    } finally {
      setRemovingId(null);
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
          <Text style={styles.title}>Saved</Text>
          <Text style={styles.subtitle}>
            {isLoading
              ? 'Loading saved opportunities…'
              : user
                ? `${savedItems.length} ${savedItems.length === 1 ? 'opportunity' : 'opportunities'} saved`
                : `${savedItems.length} sample ${savedItems.length === 1 ? 'listing' : 'listings'} saved on this device`}
          </Text>
        </View>

        {isLoading ? (
          <View style={styles.centeredState}>
            <ActivityIndicator color={AgriColors.success} />
            <Text style={styles.stateText}>Loading your saved opportunities…</Text>
          </View>
        ) : isError && savedItems.length === 0 ? (
          <View style={styles.centeredState}>
            <Text style={styles.errorTitle}>Saved opportunities unavailable</Text>
            <Text accessibilityLiveRegion="polite" style={styles.errorMessage}>
              {requestError}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={retry}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Try again</Text>
            </Pressable>
          </View>
        ) : savedItems.length === 0 ? (
          <View style={styles.centeredState}>
            <View style={styles.emptyIconBox}>
              <BookmarkIcon />
            </View>
            <Text style={styles.emptyTitle}>Your saved opportunities will appear here</Text>
            <Text style={styles.emptyMessage}>
              Tap the bookmark on an opportunity to keep it close.
            </Text>
          </View>
        ) : (
          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}>
            {removeError ? (
              <Text accessibilityLiveRegion="polite" style={styles.removeError}>
                {removeError}
              </Text>
            ) : null}
            {isError ? (
              <Text accessibilityLiveRegion="polite" style={styles.removeError}>
                Saved database opportunities could not be loaded: {requestError}
              </Text>
            ) : null}
            {savedItems.map(({ opportunity }) => (
              <SavedOpportunityCard
                key={opportunity.id}
                opportunity={opportunity}
                isRemoving={removingId === opportunity.id}
                onOpen={() => router.push({
                  pathname: '/opportunity/[id]',
                  params: { id: opportunity.id },
                })}
                onRemove={() => void removeSaved(opportunity)}
              />
            ))}
          </ScrollView>
        )}
      </View>
    </SafeAreaView>
  );
}

function SavedOpportunityCard({
  opportunity,
  isRemoving,
  onOpen,
  onRemove,
}: {
  opportunity: Opportunity;
  isRemoving: boolean;
  onOpen: () => void;
  onRemove: () => void;
}) {
  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        onPress={onOpen}
        style={({ pressed }) => [styles.cardMain, pressed && styles.pressed]}>
        <View style={styles.categoryIcon}>
          {opportunity.category === 'Bursary' ? <GraduationIcon /> : <BriefcaseIcon />}
        </View>
        <View style={styles.cardCopy}>
          <Text style={styles.category}>{opportunity.category.toUpperCase()}</Text>
          {opportunity.isSample ? (
            <Text style={styles.sampleLabel}>SAMPLE / REFERENCE</Text>
          ) : null}
          <Text numberOfLines={2} style={styles.cardTitle}>{opportunity.title}</Text>
          <Text numberOfLines={1} style={styles.organisation}>{opportunity.organisation}</Text>
          <Text numberOfLines={1} style={styles.location}>{opportunity.location}</Text>
        </View>
      </Pressable>
      <View style={styles.cardFooter}>
        <Text style={styles.closingDate}>
          {opportunity.isSample ? 'Unverified sample date:' : 'Closes'}
          {' '}{formatClosingDate(opportunity.closingDate)}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Remove ${opportunity.title} from saved`}
          disabled={isRemoving}
          onPress={onRemove}
          style={({ pressed }) => [styles.removeButton, pressed && styles.pressed]}>
          {isRemoving ? (
            <ActivityIndicator size="small" color={AgriColors.success} />
          ) : (
            <Text style={styles.removeButtonText}>Remove</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

function BookmarkIcon() {
  return (
    <View style={styles.bookmarkIcon}>
      <View style={styles.bookmarkShape} />
    </View>
  );
}

function GraduationIcon() {
  return (
    <View style={styles.graduationIcon}>
      <View style={styles.capTop} />
      <View style={styles.capBase} />
      <View style={styles.capTassel} />
    </View>
  );
}

function BriefcaseIcon() {
  return (
    <View style={styles.briefcaseIcon}>
      <View style={styles.briefcaseHandle} />
      <View style={styles.briefcaseBody} />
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
    minHeight: 55,
    paddingHorizontal: 16,
    paddingTop: 1,
    justifyContent: 'center',
    backgroundColor: AgriColors.paper,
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
  centeredState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingHorizontal: 28,
    paddingTop: 82,
  },
  emptyIconBox: {
    width: 52,
    height: 52,
    marginBottom: 10,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ECF4DE',
  },
  bookmarkIcon: {
    width: 16,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookmarkShape: {
    width: 11,
    height: 15,
    borderWidth: 1.5,
    borderColor: AgriColors.success,
    borderBottomLeftRadius: 1,
    borderBottomRightRadius: 1,
  },
  emptyTitle: {
    maxWidth: 240,
    color: AgriColors.text,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyMessage: {
    maxWidth: 230,
    marginTop: 7,
    color: AgriColors.muted,
    fontSize: 8,
    lineHeight: 12,
    textAlign: 'center',
  },
  stateText: {
    marginTop: 10,
    color: AgriColors.muted,
    fontSize: 10,
  },
  errorTitle: {
    color: AgriColors.text,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  errorMessage: {
    marginTop: 7,
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
  },
  primaryButton: {
    minHeight: 36,
    marginTop: 14,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: AgriColors.forest,
  },
  primaryButtonText: {
    color: AgriColors.paper,
    fontSize: 10,
    fontWeight: '700',
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 100,
  },
  card: {
    marginBottom: 9,
    paddingHorizontal: 10,
    paddingTop: 10,
    borderRadius: 13,
    backgroundColor: AgriColors.paper,
    shadowColor: '#183B2D',
    shadowOpacity: 0.045,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  cardMain: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
  },
  categoryIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E1F0DE',
  },
  cardCopy: {
    flex: 1,
    minWidth: 0,
  },
  category: {
    color: AgriColors.success,
    fontSize: 7,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  sampleLabel: {
    marginTop: 3,
    color: '#93652D',
    fontSize: 6,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  cardTitle: {
    marginTop: 3,
    color: AgriColors.text,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
  },
  organisation: {
    marginTop: 3,
    color: AgriColors.muted,
    fontSize: 8,
  },
  location: {
    marginTop: 3,
    color: AgriColors.muted,
    fontSize: 8,
  },
  cardFooter: {
    minHeight: 31,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: AgriColors.border,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  closingDate: {
    color: '#9C671D',
    fontSize: 8,
    fontWeight: '600',
  },
  removeButton: {
    minWidth: 48,
    minHeight: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeButtonText: {
    color: AgriColors.success,
    fontSize: 8,
    fontWeight: '700',
  },
  removeError: {
    marginBottom: 8,
    color: '#A33B32',
    fontSize: 10,
  },
  graduationIcon: {
    width: 18,
    height: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  capTop: {
    width: 13,
    height: 8,
    borderWidth: 1,
    borderColor: AgriColors.success,
    transform: [{ rotate: '45deg' }, { scale: 0.75 }],
  },
  capBase: {
    position: 'absolute',
    bottom: 1,
    width: 9,
    height: 5,
    borderWidth: 1,
    borderTopWidth: 0,
    borderColor: AgriColors.success,
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 5,
  },
  capTassel: {
    position: 'absolute',
    top: 6,
    right: 2,
    width: 1,
    height: 6,
    backgroundColor: AgriColors.success,
    transform: [{ rotate: '-15deg' }],
  },
  briefcaseIcon: {
    width: 16,
    height: 13,
    alignItems: 'center',
  },
  briefcaseHandle: {
    width: 7,
    height: 3,
    borderWidth: 1,
    borderColor: AgriColors.success,
    borderBottomWidth: 0,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
  },
  briefcaseBody: {
    width: 15,
    height: 9,
    borderWidth: 1,
    borderColor: AgriColors.success,
    borderRadius: 2,
  },
  pressed: {
    opacity: 0.78,
  },
});
