import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Opportunity } from '@/components/opportunity-card';
import { AgriColors } from '@/constants/agrio-design';
import { useAuth } from '@/services/auth-context';
import { apiRequest, authenticatedApiRequest } from '@/services/api';
import { getReferenceOpportunity } from '@/data/reference-opportunities';
import { getReferenceSavedIds, toggleReferenceSavedId } from '@/services/reference-saved-store';
import { getOpportunityExternalLinks } from '@/services/opportunity-external-links';
import { navigateBackOrFallback } from '@/services/navigation-history';

type SavedResponse = { items: { opportunity: Opportunity }[] };

export default function OpportunityDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const [opportunity, setOpportunity] = useState<Opportunity | null>(null);
  const [result, setResult] = useState<{
    id: string;
    status: 'loading' | 'ready' | 'error';
    error?: string;
  }>({ id, status: 'loading' });
  const [applicationLinkError, setApplicationLinkError] = useState<string | null>(null);
  const [trackerError, setTrackerError] = useState<string | null>(null);
  const [isAddingToTracker, setIsAddingToTracker] = useState(false);
  const [savedFor, setSavedFor] = useState<{
    opportunityId: string;
    ownerId: string;
    saved: boolean;
    error?: string;
  } | null>(null);
  const [isSavingOpportunity, setIsSavingOpportunity] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const savedOwnerId = user?.id ?? 'demo';
  const isSaved = savedFor !== null &&
    savedFor.opportunityId === opportunity?.id &&
    savedFor.ownerId === savedOwnerId && savedFor.saved;
  const isCheckingSaved = Boolean(
    opportunity && (
      savedFor?.opportunityId !== opportunity.id ||
      savedFor.ownerId !== savedOwnerId
    ),
  );

  useEffect(() => {
    let active = true;
    if (!opportunity) return () => { active = false; };
    const opportunityId = opportunity.id;
    const ownerId = savedOwnerId;
    const loadSavedState = opportunity.isSample
      ? getReferenceSavedIds(ownerId).then((ids) => ids.includes(opportunityId))
      : user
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
      if (opportunity.isSample) {
        const ids = await toggleReferenceSavedId(savedOwnerId, opportunity.id);
        saved = ids.includes(opportunity.id);
      } else if (isSaved) {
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
    if (!opportunity || isAddingToTracker) return;
    if (opportunity.isSample) {
      setTrackerError('Sample/reference listings cannot be added to the live application tracker.');
      return;
    }
    if (!user) {
      router.push('/login');
      return;
    }

    setIsAddingToTracker(true);
    setTrackerError(null);
    try {
      await authenticatedApiRequest('/applications', {
        method: 'POST',
        body: JSON.stringify({ opportunityId: opportunity.id }),
      });
      router.push('/applications');
    } catch (error) {
      setTrackerError(
        error instanceof Error ? error.message : 'Unable to add this opportunity to your tracker.',
      );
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

  const externalLinks = opportunity
    ? getOpportunityExternalLinks(opportunity)
    : [];

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => {
        if (!id) throw new Error('Opportunity ID is missing.');
        const referenceOpportunity = getReferenceOpportunity(id);
        if (referenceOpportunity) {
          setOpportunity(referenceOpportunity);
          setResult({ id, status: 'ready' });
          return null;
        }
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
          setResult({
            id,
            status: 'error',
            error: requestError instanceof Error
              ? requestError.message
              : 'Unable to load this opportunity.',
          });
        }
      })

    return () => {
      active = false;
    };
  }, [id]);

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
        {result.id === id && result.status === 'error' ? (
          <Text accessibilityLiveRegion="polite" style={styles.message}>
            {result.error}
          </Text>
        ) : null}
        {result.id === id && result.status === 'ready' && opportunity ? (
          <>
            {opportunity.isSample ? (
              <Text style={styles.sampleNotice}>
                SAMPLE / REFERENCE LISTING — availability, organisation details and closing date
                have not been verified. This is not a live vacancy.
              </Text>
            ) : null}
            <Text style={styles.category}>{opportunity.category}</Text>
            <Text style={styles.title}>{opportunity.title}</Text>
            <Text style={styles.organisation}>{opportunity.organisation}</Text>
            <Text style={styles.meta}>{opportunity.location}</Text>
            <Text style={styles.meta}>Closing date: {opportunity.closingDate}</Text>

            <DetailSection title="About this opportunity">
              <Text style={styles.body}>{opportunity.description}</Text>
            </DetailSection>
            <DetailSection title="Eligibility">
              <DetailList items={opportunity.eligibilityRequirements ?? []} />
            </DetailSection>
            <DetailSection title="Education requirements">
              <DetailList items={opportunity.educationRequirements ?? []} />
            </DetailSection>
            <DetailSection title="Requirements">
              <DetailList items={opportunity.requirements ?? []} />
            </DetailSection>
            <DetailSection title="Skills">
              <DetailList items={opportunity.skillsRequirements ?? []} />
            </DetailSection>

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
              disabled={isAddingToTracker || opportunity.isSample}
              onPress={() => void addToTracker()}
              style={({ pressed }) => [
                styles.trackerButton,
                (pressed || isAddingToTracker || opportunity.isSample) && styles.pressed,
              ]}>
              <Text style={styles.trackerText}>
                {opportunity.isSample
                  ? 'Sample listings cannot be tracked'
                  : isAddingToTracker ? 'Adding to tracker…' : 'Add to application tracker'}
              </Text>
            </Pressable>
            {trackerError ? (
              <Text accessibilityLiveRegion="polite" style={styles.message}>
                {trackerError}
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
            {externalLinks.length === 0 ? (
              <Text style={styles.muted}>
                {opportunity.isSample
                  ? 'No verified application link is available for this sample listing.'
                  : 'No application link was provided.'}
              </Text>
            ) : null}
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
  return items.length > 0 ? (
    <View style={styles.list}>
      {items.map((item, index) => (
        <Text key={`${index}-${item}`} style={styles.body}>
          • {item}
        </Text>
      ))}
    </View>
  ) : (
    <Text style={styles.muted}>Not provided by the listing organisation.</Text>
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
    backgroundColor: AgriColors.paper,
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
  sampleNotice: {
    marginBottom: 14,
    padding: 12,
    borderRadius: 10,
    backgroundColor: '#FFF4E8',
    color: '#76512B',
    fontSize: 11,
    lineHeight: 17,
    fontWeight: '600',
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
