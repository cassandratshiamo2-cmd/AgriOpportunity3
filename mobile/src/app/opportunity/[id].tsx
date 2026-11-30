import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Opportunity } from '@/components/opportunity-card';
import { AgriColors } from '@/constants/agrio-design';
import { useAuth } from '@/services/auth-context';
import { apiRequest, authenticatedApiRequest } from '@/services/api';
import { getCurrentOpportunityExternalLinks } from '@/services/opportunity-external-links';
import { navigateBackOrFallback } from '@/services/navigation-history';
import { getOpportunityDetailsPresentation } from '@/services/opportunity-content';
import {
  findTrackerEntryForOpportunity,
  getApplicationTrackerRoute,
  getOpportunityDetailsFailureStatus,
  type ApplicationTrackerEntrySummary,
  type OpportunityDetailsResult,
} from '@/services/opportunity-details-state';

type SavedResponse = { items: { opportunity: Opportunity }[] };
type ApplicationsResponse = { items: ApplicationTrackerEntrySummary[] };
type TrackerEntryState =
  | { opportunityId: string; ownerId: string; status: 'loading' }
  | { opportunityId: string; ownerId: string; status: 'existing'; applicationId: string }
  | { opportunityId: string; ownerId: string; status: 'missing' }
  | { opportunityId: string; ownerId: string; status: 'error'; error: string };

export default function OpportunityDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const [opportunity, setOpportunity] = useState<Opportunity | null>(null);
  const [result, setResult] = useState<OpportunityDetailsResult>({ id, status: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [applicationLinkError, setApplicationLinkError] = useState<string | null>(null);
  const [trackerEntry, setTrackerEntry] = useState<TrackerEntryState | null>(null);
  const [isAddingToTracker, setIsAddingToTracker] = useState(false);
  const [savedFor, setSavedFor] = useState<{
    opportunityId: string;
    ownerId: string | null;
    saved: boolean;
    error?: string;
  } | null>(null);
  const [isSavingOpportunity, setIsSavingOpportunity] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const savedOwnerId = user?.id ?? null;
  const isSaved = savedFor !== null &&
    savedFor.opportunityId === opportunity?.id &&
    savedFor.ownerId === savedOwnerId && savedFor.saved;
  const isCheckingSaved = Boolean(
    opportunity && (
      savedFor?.opportunityId !== opportunity.id ||
      savedFor.ownerId !== savedOwnerId
    ),
  );
  const currentTrackerEntry = user && opportunity &&
    trackerEntry?.opportunityId === opportunity.id &&
    trackerEntry.ownerId === user.id
    ? trackerEntry
    : null;
  const isCheckingTracker = Boolean(user && opportunity && (
    !currentTrackerEntry || currentTrackerEntry.status === 'loading'
  ));
  const existingApplicationId = currentTrackerEntry?.status === 'existing'
    ? currentTrackerEntry.applicationId
    : null;

  useEffect(() => {
    let active = true;
    if (!opportunity) return () => { active = false; };
    const opportunityId = opportunity.id;
    const ownerId = savedOwnerId;
    const loadSavedState = user
      ? authenticatedApiRequest<SavedResponse>('/saved-opportunities')
        .then(({ items }) => items.some((item) => item.opportunity.id === opportunityId))
      : Promise.resolve(false);

    void loadSavedState
      .then((saved) => {
        if (active) setSavedFor({ opportunityId, ownerId, saved });
      })
      .catch((error: unknown) => {
        if (active) {
          setSavedFor({
            opportunityId,
            ownerId,
            saved: false,
            error: error instanceof Error ? error.message : 'Unable to check saved status.',
          });
        }
      });

    return () => {
      active = false;
    };
  }, [opportunity, savedOwnerId, user]);

  const checkTrackerEntry = useCallback(async (shouldUpdate: () => boolean = () => true) => {
    const opportunityId = opportunity?.id;
    const ownerId = user?.id;

    if (!opportunityId || !ownerId) {
      if (!ownerId && shouldUpdate()) setTrackerEntry(null);
      return;
    }

    setTrackerEntry({ opportunityId, ownerId, status: 'loading' });
    try {
      const { items } = await authenticatedApiRequest<ApplicationsResponse>('/applications');
      if (!shouldUpdate()) return;
      const existing = findTrackerEntryForOpportunity(items, opportunityId);
      setTrackerEntry(existing
        ? {
          opportunityId,
          ownerId,
          status: 'existing',
          applicationId: existing.application.id,
        }
        : { opportunityId, ownerId, status: 'missing' });
    } catch (error) {
      if (!shouldUpdate()) return;
      setTrackerEntry({
        opportunityId,
        ownerId,
        status: 'error',
        error: error instanceof Error ? error.message : 'Unable to check your tracker.',
      });
    }
  }, [opportunity?.id, user?.id]);

  useFocusEffect(useCallback(() => {
    let active = true;
    void checkTrackerEntry(() => active);
    return () => { active = false; };
  }, [checkTrackerEntry]));

  async function toggleSaved() {
    if (!opportunity || isSavingOpportunity || isCheckingSaved) return;
    if (!user) {
      router.push('/login');
      return;
    }

    setIsSavingOpportunity(true);
    setSaveError(null);
    try {
      let saved: boolean;
      if (isSaved) {
        await authenticatedApiRequest(
          `/saved-opportunities/${encodeURIComponent(opportunity.id)}`,
          { method: 'DELETE' },
        );
        saved = false;
      } else {
        await authenticatedApiRequest('/saved-opportunities', {
          method: 'POST',
          body: JSON.stringify({ opportunityId: opportunity.id }),
        });
        saved = true;
      }
      setSavedFor({ opportunityId: opportunity.id, ownerId: savedOwnerId, saved });
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : 'Unable to update this saved opportunity.',
      );
    } finally {
      setIsSavingOpportunity(false);
    }
  }

  async function addToTracker() {
    if (!opportunity || isAddingToTracker || isCheckingTracker) return;
    if (!user) {
      router.push('/login');
      return;
    }
    if (existingApplicationId) {
      router.push(getApplicationTrackerRoute(existingApplicationId));
      return;
    }
    if (currentTrackerEntry?.status === 'error') {
      void checkTrackerEntry();
      return;
    }
    if (currentTrackerEntry?.status !== 'missing') return;

    setIsAddingToTracker(true);
    try {
      const { application } = await authenticatedApiRequest<{
        application: { id: string };
      }>('/applications', {
        method: 'POST',
        body: JSON.stringify({ opportunityId: opportunity.id }),
      });
      setTrackerEntry({
        opportunityId: opportunity.id,
        ownerId: user.id,
        status: 'existing',
        applicationId: application.id,
      });
      router.push(getApplicationTrackerRoute(application.id));
    } catch (error) {
      setTrackerEntry({
        opportunityId: opportunity.id,
        ownerId: user.id,
        status: 'error',
        error: error instanceof Error
          ? error.message
          : 'Unable to add this opportunity to your tracker.',
      });
    } finally {
      setIsAddingToTracker(false);
    }
  }

  async function openOpportunityLink(url: string) {
    setApplicationLinkError(null);
    try {
      await Linking.openURL(url);
    } catch {
      setApplicationLinkError('Unable to open this opportunity link.');
    }
  }

  const externalLinks = getCurrentOpportunityExternalLinks(
    result.status,
    result.id,
    id,
    opportunity,
  );
  const detailPresentation = opportunity
    ? getOpportunityDetailsPresentation(opportunity)
    : null;

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => {
        if (!id) throw new Error('Opportunity ID is missing.');
        setOpportunity(null);
        setResult({ id, status: 'loading' });
        return apiRequest<{ opportunity: Opportunity }>(
          `/opportunities/${encodeURIComponent(id)}`,
        );
      })
      .then((response) => {
        if (active) {
          if (response) {
            setOpportunity(response.opportunity);
            setResult({ id, status: 'ready' });
          }
        }
      })
      .catch((requestError: unknown) => {
        if (active) {
          setOpportunity(null);
          setResult({ id, status: getOpportunityDetailsFailureStatus(requestError) });
        }
      })

    return () => {
      active = false;
    };
  }, [id, reloadKey]);

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => navigateBackOrFallback(
            router.canGoBack(),
            () => router.back(),
            () => router.replace('/(tabs)/explore'),
          )}
          style={styles.backButton}>
          <Text style={styles.backText}>‹</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Opportunity details</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {result.id !== id || result.status === 'loading' ? (
          <Text style={styles.message}>Loading opportunity…</Text>
        ) : null}
        {result.id === id && result.status === 'unavailable' ? (
          <View accessibilityLiveRegion="polite">
            <Text style={styles.title}>Opportunity unavailable</Text>
            <Text style={styles.message}>
              This opportunity is no longer available. It may have been archived or withdrawn.
            </Text>
            <Text style={styles.message}>
              You can continue exploring other available opportunities.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/(tabs)/explore')}
              style={({ pressed }) => [styles.applyButton, pressed && styles.pressed]}>
              <Text style={styles.applyText}>Explore opportunities</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/(tabs)/alerts')}
              style={({ pressed }) => [
                styles.applyButton,
                styles.secondaryLinkButton,
                styles.navigationAction,
                pressed && styles.pressed,
              ]}>
              <Text style={[styles.applyText, styles.secondaryLinkText]}>
                Return to notifications
              </Text>
            </Pressable>
          </View>
        ) : null}
        {result.id === id && result.status === 'error' ? (
          <View accessibilityLiveRegion="polite">
            <Text style={styles.message}>
              We couldn’t load this opportunity right now.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setReloadKey((current) => current + 1)}
              style={({ pressed }) => [styles.applyButton, pressed && styles.pressed]}>
              <Text style={styles.applyText}>Try again</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/(tabs)/explore')}
              style={({ pressed }) => [
                styles.applyButton,
                styles.secondaryLinkButton,
                styles.navigationAction,
                pressed && styles.pressed,
              ]}>
              <Text style={[styles.applyText, styles.secondaryLinkText]}>
                Explore opportunities
              </Text>
            </Pressable>
          </View>
        ) : null}
        {result.id === id && result.status === 'ready' && opportunity ? (
          <>
            <Text style={styles.category}>{opportunity.category}</Text>
            <Text style={styles.title}>{opportunity.title}</Text>
            <Text style={styles.organisation}>{opportunity.organisation}</Text>
            <Text style={styles.meta}>{opportunity.location}</Text>
            {detailPresentation?.openingDate ? (
              <Text style={styles.meta}>
                Opening date: {detailPresentation.openingDate}
              </Text>
            ) : null}
            {detailPresentation?.closingDate ? (
              <Text style={styles.meta}>
                Closing date: {detailPresentation.closingDate}
              </Text>
            ) : null}
            {detailPresentation?.sections.map((section) => (
              <DetailSection key={section.title} title={section.title}>
                {section.kind === 'list'
                  ? <DetailList items={section.items} />
                  : <Text style={styles.body}>{section.text}</Text>}
              </DetailSection>
            ))}

            <Pressable
              accessibilityRole="button"
              accessibilityState={{
                disabled: isSavingOpportunity || isCheckingSaved,
                busy: isSavingOpportunity || isCheckingSaved,
              }}
              disabled={isSavingOpportunity || isCheckingSaved}
              onPress={() => void toggleSaved()}
              style={({ pressed }) => [
                styles.saveOpportunityButton,
                pressed && styles.pressed,
              ]}>
              <Text style={styles.saveOpportunityText}>
                {isCheckingSaved
                  ? 'Checking saved status…'
                  : isSavingOpportunity
                    ? 'Updating saved opportunity…'
                    : isSaved ? 'Saved — remove from saved' : 'Save opportunity'}
              </Text>
            </Pressable>
            {savedFor?.opportunityId === opportunity.id &&
            savedFor.ownerId === savedOwnerId && savedFor.error ? (
              <Text accessibilityLiveRegion="polite" style={styles.message}>
                {savedFor.error}
              </Text>
            ) : null}
            {saveError ? (
              <Text accessibilityLiveRegion="polite" style={styles.message}>
                {saveError}
              </Text>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityState={{
                disabled: isAddingToTracker || isCheckingTracker,
                busy: isAddingToTracker || isCheckingTracker,
              }}
              disabled={isAddingToTracker || isCheckingTracker}
              onPress={() => void addToTracker()}
              style={({ pressed }) => [
                styles.trackerButton,
                (pressed || isAddingToTracker || isCheckingTracker) && styles.pressed,
              ]}>
              <Text style={styles.trackerText}>
                {isCheckingTracker
                  ? 'Checking application tracker…'
                  : isAddingToTracker
                    ? 'Adding to tracker…'
                    : existingApplicationId
                      ? 'View application tracker'
                      : currentTrackerEntry?.status === 'error'
                        ? 'Retry tracker check'
                        : 'Add to application tracker'}
              </Text>
            </Pressable>
            {currentTrackerEntry?.status === 'error' ? (
              <Text accessibilityLiveRegion="polite" style={styles.message}>
                {currentTrackerEntry.error}
              </Text>
            ) : null}

            {externalLinks.map((link, index) => (
              <Pressable
                key={`${link.url}-${link.label}`}
                accessibilityRole="link"
                onPress={() => void openOpportunityLink(link.url)}
                style={({ pressed }) => [
                  styles.applyButton,
                  index > 0 && styles.secondaryLinkButton,
                  pressed && styles.pressed,
                ]}>
                <Text
                  style={[
                    styles.applyText,
                    index > 0 && styles.secondaryLinkText,
                  ]}>
                  {link.label}
                </Text>
              </Pressable>
            ))}
            {applicationLinkError ? (
              <Text accessibilityLiveRegion="polite" style={styles.message}>
                {applicationLinkError}
              </Text>
            ) : null}
            <Text style={styles.disclaimer}>
              Opening the external site does not submit an application.
            </Text>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function DetailList({ items }: { items: string[] }) {
  return (
    <View style={styles.list}>
      {items.map((item, index) => (
        <Text key={`${index}-${item}`} style={styles.body}>
          • {item}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: AgriColors.canvas,
  },
  header: {
    minHeight: 56,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: AgriColors.canvas,
    borderBottomWidth: 1,
    borderBottomColor: AgriColors.border,
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: {
    color: AgriColors.text,
    fontSize: 28,
    lineHeight: 30,
  },
  headerTitle: {
    color: AgriColors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  content: {
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
    padding: 20,
    paddingBottom: 36,
  },
  message: {
    color: AgriColors.muted,
    fontSize: 14,
    lineHeight: 21,
  },
  category: {
    color: AgriColors.success,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  title: {
    marginTop: 8,
    color: AgriColors.text,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '700',
  },
  organisation: {
    marginTop: 8,
    color: AgriColors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  meta: {
    marginTop: 6,
    color: AgriColors.muted,
    fontSize: 13,
  },
  section: {
    marginTop: 24,
  },
  sectionTitle: {
    marginBottom: 8,
    color: AgriColors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  body: {
    color: AgriColors.text,
    fontSize: 14,
    lineHeight: 21,
  },
  muted: {
    color: AgriColors.muted,
    fontSize: 13,
  },
  list: {
    gap: 8,
  },
  applyButton: {
    minHeight: 48,
    marginTop: 28,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: AgriColors.forest,
  },
  navigationAction: {
    marginTop: 12,
  },
  applyText: {
    color: AgriColors.paper,
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryLinkButton: {
    borderWidth: 1,
    borderColor: AgriColors.forest,
    backgroundColor: AgriColors.paper,
  },
  secondaryLinkText: {
    color: AgriColors.forest,
  },
  trackerButton: {
    minHeight: 46,
    marginTop: 16,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: AgriColors.forest,
    backgroundColor: AgriColors.paper,
  },
  saveOpportunityButton: {
    minHeight: 46,
    marginTop: 24,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: AgriColors.forest,
    backgroundColor: AgriColors.paper,
  },
  saveOpportunityText: {
    color: AgriColors.forest,
    fontSize: 13,
    fontWeight: '700',
  },
  trackerText: {
    color: AgriColors.forest,
    fontSize: 13,
    fontWeight: '700',
  },
  disclaimer: {
    marginTop: 10,
    color: AgriColors.muted,
    fontSize: 12,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.82,
  },
});
