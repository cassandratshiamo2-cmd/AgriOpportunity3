import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AgriColors } from '@/constants/agrio-design';
import { CloudDecoration } from '@/components/cloud-decoration';
import { useAuth } from '@/services/auth-context';
import { apiRequest, authenticatedApiRequest } from '@/services/api';
import {
  MatchDisclaimer,
  type Opportunity,
} from '@/components/opportunity-card';

const categories = [
  { label: 'Bursaries', value: 'Bursary' },
  { label: 'Internships', value: 'Internship' },
  { label: 'Learnerships', value: 'Learnership' },
  { label: 'Graduate Placements', value: 'Graduate placement' },
  { label: 'Programmes', value: 'Programme' },
  { label: 'Jobs', value: 'Job' },
] as const;
const DEADLINE_WINDOW_DAYS = 7;

type ProfileResponse = {
  profile: {
    fullName: string;
    educationLevel: string | null;
    fieldOfStudy: string | null;
    institution: string | null;
    interests: string[];
    skills: string[];
    location: string | null;
  };
};
type RecommendationResponse = {
  items: { opportunity: Opportunity; matchScore: number; matchReasons: string[] }[];
};
type OpportunitiesResponse = {
  items: Opportunity[];
};
type SavedResponse = {
  items: { opportunity: Opportunity }[];
};
type ListingState = 'loading' | 'ready' | 'error';
const refreshIntervalMs = 5 * 60 * 1_000;

function getTimeGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 5 || hour >= 18) return 'GOOD EVENING';
  if (hour < 12) return 'GOOD MORNING';
  return 'GOOD AFTERNOON';
}

function isApiError(error: unknown, status: number): boolean {
  return typeof error === 'object' && error !== null && 'status' in error &&
    error.status === status;
}

function closingSoonCount(items: Opportunity[]): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const limit = new Date(today);
  limit.setDate(limit.getDate() + DEADLINE_WINDOW_DAYS);

  return items.filter(({ closingDate }) => {
    const closing = new Date(`${closingDate}T00:00:00`);
    return Number.isFinite(closing.getTime()) && closing >= today && closing <= limit;
  }).length;
}

function getSavedDeadlineSubtitle(
  savedError: string | null,
  savedCount: number,
  deadlineCount: number,
): string {
  if (savedError) return savedError;
  if (deadlineCount > 0) return 'Saved opportunities need your attention.';
  if (savedCount > 0) return 'No saved opportunities are closing in the next seven days.';
  return 'Save opportunities to keep track of their closing dates.';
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

export default function HomeScreen() {
  const router = useRouter();
  const { user, profileRevision } = useAuth();
  const [greeting, setGreeting] = useState(getTimeGreeting);
  const [search, setSearch] = useState('');
  const [firstName, setFirstName] = useState('');
  const [recommendations, setRecommendations] = useState<Opportunity[]>([]);
  const [closingSoon, setClosingSoon] = useState<Opportunity[]>([]);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [deadlineCount, setDeadlineCount] = useState(0);
  const [recommendationState, setRecommendationState] = useState<ListingState>('loading');
  const [closingState, setClosingState] = useState<ListingState>('loading');
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [profileIncomplete, setProfileIncomplete] = useState(false);
  const recommendationScrollRef = useRef<ScrollViewInstance>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [closingError, setClosingError] = useState<string | null>(null);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busySaveId, setBusySaveId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const recommendationScrollMetrics = useRef({
    offset: 0,
    contentWidth: 0,
    viewportWidth: 0,
  });
  const [canScrollRecommendationsBack, setCanScrollRecommendationsBack] = useState(false);
  const [canScrollRecommendations, setCanScrollRecommendations] = useState(false);
  const savedSet = useMemo(() => new Set(user ? savedIds : []), [savedIds, user]);
  const visibleRecommendations = user ? recommendations : [];
  const visibleRecommendationState = user ? recommendationState : 'ready';

  function updateRecommendationScrollMetrics(
    update: Partial<typeof recommendationScrollMetrics.current>,
  ) {
    Object.assign(recommendationScrollMetrics.current, update);
    const { offset, contentWidth, viewportWidth } = recommendationScrollMetrics.current;
    setCanScrollRecommendationsBack(offset > 1);
    setCanScrollRecommendations(contentWidth - viewportWidth - offset > 1);
  }

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setGreeting(getTimeGreeting());
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const interval = setInterval(
      () => setReloadKey((value) => value + 1),
      refreshIntervalMs,
    );
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;
    if (!user) return;

    void authenticatedApiRequest<ProfileResponse>('/profile')
      .then(({ profile }) => {
        if (!active) return;
        const name = profile.fullName.trim().split(/\s+/)[0] ?? '';
        setFirstName(name);
        setProfileIncomplete(
          !profile.educationLevel ||
          !profile.fieldOfStudy ||
          !(
            profile.institution ||
            profile.interests.length > 0 ||
            profile.skills.length > 0 ||
            profile.location
          ),
        );
        setProfileError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isApiError(error, 404)) {
          setProfileIncomplete(true);
          setProfileError('Complete your profile to personalize opportunity recommendations.');
          return;
        }
        setProfileError(error instanceof Error ? error.message : 'Your profile could not be loaded.');
      });

    void authenticatedApiRequest<RecommendationResponse>('/opportunities/recommended')
      .then(({ items }) => {
        if (!active) return;
        setRecommendations(items.map(({ opportunity, matchScore, matchReasons }) => ({
          ...opportunity,
          matchScore,
          matchReasons,
        })));
        setRecommendationError(null);
        setRecommendationState('ready');
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isApiError(error, 404)) {
          setRecommendations([]);
          setProfileIncomplete(true);
          setRecommendationError('Complete your profile to see personalized recommendations.');
          setRecommendationState('ready');
          return;
        }
        setRecommendationError(
          error instanceof Error ? error.message : 'Recommendations could not be loaded.',
        );
        setRecommendationState('error');
      });

    void authenticatedApiRequest<SavedResponse>('/saved-opportunities')
      .then(({ items }) => {
        if (!active) return;
        const savedOpportunities = items.map(({ opportunity }) => opportunity);
        setSavedIds(savedOpportunities.map(({ id }) => id));
        setDeadlineCount(closingSoonCount(savedOpportunities));
        setSavedError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSavedError(error instanceof Error ? error.message : 'Saved items could not be loaded.');
      });

    return () => {
      active = false;
    };
  }, [profileRevision, reloadKey, user]);

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({
      page: '1',
      pageSize: '4',
      sort: 'closingDate',
    });

    void apiRequest<OpportunitiesResponse>(`/opportunities?${query.toString()}`)
      .then(({ items }) => {
        if (!active) return;
        setClosingSoon(items);
        setClosingError(null);
        setClosingState('ready');
      })
      .catch((error: unknown) => {
        if (active) {
          setClosingError(
            error instanceof Error ? error.message : 'Closing dates could not be loaded.',
          );
          setClosingState('error');
        }
      });

    return () => {
      active = false;
    };
  }, [reloadKey]);

  const openExplore = useCallback((params: {
    category?: string;
    search?: string;
    recommended?: string;
  } = {}) => {
    router.push({ pathname: '/(tabs)/explore', params });
  }, [router]);

  const retry = useCallback(() => {
    setRecommendationState('loading');
    setRecommendationError(null);
    setClosingState('loading');
    setReloadKey((value) => value + 1);
  }, []);

  async function toggleSaved(opportunity: Opportunity) {
    if (!user) {
      setSaveError('Sign in to save opportunities.');
      return;
    }
    setBusySaveId(opportunity.id);
    setSaveError(null);
    try {
      if (savedSet.has(opportunity.id)) {
        await authenticatedApiRequest(
          `/saved-opportunities/${encodeURIComponent(opportunity.id)}`,
          { method: 'DELETE' },
        );
        setSavedIds((current) => current.filter((id) => id !== opportunity.id));
        setDeadlineCount((current) => Math.max(
          0,
          current - (closingSoonCount([opportunity]) > 0 ? 1 : 0),
        ));
      } else {
        await authenticatedApiRequest('/saved-opportunities', {
          method: 'POST',
          body: JSON.stringify({ opportunityId: opportunity.id }),
        });
        setSavedIds((current) => [...current, opportunity.id]);
        setDeadlineCount((current) => current + closingSoonCount([opportunity]));
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'The saved status could not be updated.');
    } finally {
      setBusySaveId(null);
    }
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <CloudDecoration style={styles.heroCloudPrimary} />
          <CloudDecoration style={styles.heroCloudSecondary} />
          <View style={styles.header}>
            <View style={styles.brandMark}>
              <View style={styles.brandLeaf} />
              <View style={styles.brandStem} />
            </View>
            <Text style={styles.brandName}>AgriOpportunity</Text>
            <View style={styles.headerSpacer} />
            <View accessibilityLabel={`${firstName || 'User'} profile`} style={styles.avatar}>
              <Text style={styles.avatarText}>
                {firstName ? firstName[0].toUpperCase() : 'A'}
              </Text>
            </View>
          </View>

          <View style={styles.greeting}>
            <Text style={styles.eyebrow}>{greeting},</Text>
            <Text style={styles.title}>Hi, {firstName || 'there'}!</Text>
            <Text style={styles.subtitle}>
              {user
                ? 'Here are opportunities picked for your goals.'
                : 'Browse published opportunities and sign in for personalized matches.'}
            </Text>
          </View>

          <View style={styles.searchBox}>
            <View style={styles.searchIcon}>
              <View style={styles.searchLens} />
              <View style={styles.searchHandle} />
            </View>
            <TextInput
              accessibilityLabel="Search opportunities"
              value={search}
              onChangeText={setSearch}
              onSubmitEditing={() => openExplore({ search: search.trim() })}
              placeholder="Search opportunities..."
              placeholderTextColor={AgriColors.muted}
              returnKeyType="search"
              style={styles.searchInput}
            />
            {search ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Search"
                onPress={() => openExplore({ search: search.trim() })}
                style={({ pressed }) => [styles.searchSubmit, pressed && styles.pressed]}>
                <Text style={styles.searchSubmitText}>Go</Text>
              </Pressable>
            ) : null}
            {user && profileIncomplete ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/profile-setup')}
                style={({ pressed }) => [styles.profilePrompt, pressed && styles.pressed]}>
                <Text style={styles.profilePromptText}>
                  Add your education, interests, and experience to improve your matches.
                </Text>
                <Text style={styles.profilePromptAction}>Complete profile ›</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={styles.content}>
          <View style={styles.section}>
            <View style={styles.sectionHeading}>
              <View>
                <Text style={styles.eyebrowLight}>
                  {user ? 'PERSONALISED' : 'PUBLISHED OPPORTUNITIES'}
                </Text>
                <Text style={styles.sectionTitle}>
                  {user ? 'Matched for You' : 'Recommendations'}
                </Text>
              </View>
              <View style={styles.sectionActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => openExplore({ recommended: 'true' })}
                  style={({ pressed }) => [styles.seeAllButton, pressed && styles.pressed]}>
                  <Text style={styles.seeAllText}>See all</Text>
                </Pressable>
                {visibleRecommendations.length > 1 ? (
                  <View style={styles.matchScrollControls}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Show previous matched opportunities"
                      accessibilityHint="Scrolls the opportunity cards to the left."
                      accessibilityState={{ disabled: !canScrollRecommendationsBack }}
                      disabled={!canScrollRecommendationsBack}
                      onPress={() => recommendationScrollRef.current?.scrollTo({
                        x: Math.max(0, recommendationScrollMetrics.current.offset - 296),
                        animated: true,
                      })}
                      style={({ pressed }) => [
                        styles.nextMatchButton,
                        !canScrollRecommendationsBack && styles.nextMatchButtonDisabled,
                        pressed && styles.pressed,
                      ]}>
                      <Text style={styles.nextMatchText}>‹</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Show more matched opportunities"
                      accessibilityHint="Scrolls the opportunity cards to the right."
                      accessibilityState={{ disabled: !canScrollRecommendations }}
                      disabled={!canScrollRecommendations}
                      onPress={() => recommendationScrollRef.current?.scrollTo({
                        x: recommendationScrollMetrics.current.offset + 296,
                        animated: true,
                      })}
                      style={({ pressed }) => [
                        styles.nextMatchButton,
                        !canScrollRecommendations && styles.nextMatchButtonDisabled,
                        pressed && styles.pressed,
                      ]}>
                      <Text style={styles.nextMatchText}>›</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            </View>
            {profileError ? (
              <Text accessibilityLiveRegion="polite" style={styles.inlineNotice}>
                {profileError}
              </Text>
            ) : null}

            {visibleRecommendationState === 'loading' ? (
              <View style={styles.feedbackCard}>
                <ActivityIndicator color={AgriColors.forest} />
                <Text style={styles.feedbackText}>Finding opportunities for you…</Text>
              </View>
            ) : visibleRecommendationState === 'error' ? (
              <RequestFeedback
                title="Recommendations are unavailable"
                message={recommendationError ?? 'Your recommendations could not be loaded.'}
                actionLabel="Try again"
                onAction={retry}
              />
            ) : visibleRecommendations.length === 0 ? (
              <View style={styles.feedbackCard}>
                <Text style={styles.feedbackTitle}>No matched opportunities yet</Text>
                <Text style={styles.feedbackText}>
                  {user
                    ? 'No published opportunities match your profile yet. Browse all current listings or update your profile.'
                    : 'Sign in and complete your profile to receive personalized recommendations.'}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => openExplore()}
                  style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
                  <Text style={styles.secondaryButtonText}>Browse all opportunities</Text>
                </Pressable>
              </View>
            ) : (
              <>
                <ScrollView
                  ref={recommendationScrollRef}
                  horizontal
                  contentContainerStyle={styles.horizontalCards}
                  showsHorizontalScrollIndicator={false}
                  scrollEventThrottle={100}
                  onLayout={(event) => updateRecommendationScrollMetrics({
                    viewportWidth: event.nativeEvent.layout.width,
                  })}
                  onContentSizeChange={(contentWidth) =>
                    updateRecommendationScrollMetrics({ contentWidth })}
                  onScroll={(event) => {
                    updateRecommendationScrollMetrics({
                      offset: event.nativeEvent.contentOffset.x,
                    });
                  }}>
                  {visibleRecommendations.slice(0, 8).map((opportunity) => (
                    <DashboardOpportunityCard
                      key={opportunity.id}
                      opportunity={opportunity}
                      saved={savedSet.has(opportunity.id)}
                      isSaving={busySaveId === opportunity.id}
                      onSave={() => void toggleSaved(opportunity)}
                    />
                  ))}
                </ScrollView>
              </>
            )}
          </View>

          <View style={styles.categorySection}>
            <Text style={styles.sectionTitle}>Explore by category</Text>
            <View style={styles.categoryGrid}>
              {categories.map((category) => (
                <Pressable
                  key={category.value}
                  accessibilityRole="button"
                  onPress={() => openExplore({ category: category.value })}
                  style={({ pressed }) => [styles.categoryItem, pressed && styles.pressed]}>
                  <View style={styles.categoryIcon}>
                    {category.value === 'Bursary' ? <GraduationIcon /> : <BriefcaseIcon />}
                  </View>
                  <Text style={styles.categoryLabel}>{category.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/agri-path')}
            style={({ pressed }) => [styles.agriPathCard, pressed && styles.pressed]}>
            <View style={styles.agriPathMark}>
              <Text style={styles.agriPathMarkText}>AP</Text>
            </View>
            <View style={styles.agriPathCopy}>
              <Text style={styles.agriPathEyebrow}>CAREER JOURNEYS</Text>
              <Text style={styles.agriPathTitle}>Explore AgriPath</Text>
              <Text style={styles.agriPathSubtitle}>
                Turn your agricultural interests into practical next steps.
              </Text>
            </View>
            <Text style={styles.agriPathArrow}>›</Text>
          </Pressable>

          <View style={styles.deadlineBanner}>
            <View style={styles.bellBox}>
              <BellIcon />
            </View>
            <View style={styles.deadlineCopy}>
              <Text style={styles.deadlineTitle}>
                {savedError ? 'Deadline reminders unavailable' :
                  `${deadlineCount} ${deadlineCount === 1 ? 'deadline' : 'deadlines'} coming up`}
              </Text>
              <Text style={styles.deadlineSubtitle}>
                {getSavedDeadlineSubtitle(savedError, savedIds.length, deadlineCount)}
              </Text>
            </View>
            <Text style={styles.bannerArrow}>›</Text>
          </View>
          {saveError ? (
            <Text accessibilityLiveRegion="polite" style={styles.inlineError}>
              {saveError}
            </Text>
          ) : null}

          <View style={styles.closingSection}>
            <View style={styles.sectionHeading}>
              <Text style={styles.sectionTitle}>Closing Soon</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => openExplore()}
                style={({ pressed }) => [styles.seeAllButton, pressed && styles.pressed]}>
                <Text style={styles.seeAllText}>See all</Text>
              </Pressable>
            </View>

            {closingState === 'loading' ? (
              <View style={styles.feedbackCard}>
                <ActivityIndicator color={AgriColors.forest} />
                <Text style={styles.feedbackText}>Loading closing dates…</Text>
              </View>
            ) : closingState === 'error' ? (
              <RequestFeedback
                title="Closing dates are unavailable"
                message={closingError ??
                  'Current closing dates could not be loaded. Check your connection and try again.'}
                actionLabel="Try again"
                onAction={retry}
              />
            ) : closingSoon.length === 0 ? (
              <View style={styles.feedbackCard}>
                <Text style={styles.feedbackTitle}>No closing dates to show</Text>
                <Text style={styles.feedbackText}>
                  Current published listings will appear here when available.
                </Text>
              </View>
            ) : (
              closingSoon.slice(0, 4).map((opportunity) => (
                <DashboardClosingCard
                  key={opportunity.id}
                  opportunity={opportunity}
                  saved={savedSet.has(opportunity.id)}
                  isSaving={busySaveId === opportunity.id}
                  onSave={() => void toggleSaved(opportunity)}
                />
              ))
            )}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function RequestFeedback({
  title,
  message,
  actionLabel,
  onAction,
}: {
  title: string;
  message: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <View style={styles.feedbackCard}>
      <Text style={styles.feedbackTitle}>{title}</Text>
      <Text style={styles.feedbackText}>{message}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onAction}
        style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
        <Text style={styles.secondaryButtonText}>{actionLabel}</Text>
      </Pressable>
    </View>
  );
}

function DashboardOpportunityCard({
  opportunity,
  saved,
  isSaving,
  onSave,
}: {
  opportunity: Opportunity;
  saved: boolean;
  isSaving: boolean;
  onSave: () => void;
}) {
  const router = useRouter();
  return (
    <View style={styles.matchCard}>
      <View style={styles.matchCardMain}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({
            pathname: '/opportunity/[id]',
            params: { id: opportunity.id },
          })}
          style={({ pressed }) => [styles.matchDetails, pressed && styles.pressed]}>
          <View style={styles.opportunityIcon}>
            {opportunity.category === 'Bursary' ? <GraduationIcon /> : <BriefcaseIcon />}
          </View>
          <View style={styles.matchCopy}>
                <View style={styles.matchMeta}>
              <Text style={styles.opportunityCategory}>{opportunity.category.toUpperCase()}</Text>
            </View>
            <Text numberOfLines={2} style={styles.opportunityTitle}>{opportunity.title}</Text>
            <Text numberOfLines={1} style={styles.opportunityOrganisation}>
              {opportunity.organisation}
            </Text>
            {opportunity.matchReasons?.length ? (
              <Text style={styles.matchReason}>
                {opportunity.matchReasons.join(' ')}
              </Text>
            ) : null}
            {opportunity.matchScore !== undefined ? (
              <MatchDisclaimer />
            ) : null}
          </View>
        </Pressable>
        <View style={styles.saveButtonWrap}>
          <SaveButton saved={saved} isSaving={isSaving} onPress={onSave} />
        </View>
      </View>
      <View style={styles.cardFooter}>
        <View style={styles.closingMeta}>
          <CalendarIcon />
          <Text style={styles.closingText}>
            Closes
            {' '}{formatClosingDate(opportunity.closingDate)}
          </Text>
        </View>
        <Text style={styles.matchLabel}>
          {opportunity.matchScore === undefined
            ? 'Profile match'
            : `${opportunity.matchScore}% match`}
        </Text>
      </View>
    </View>
  );
}

function DashboardClosingCard({
  opportunity,
  saved,
  isSaving,
  onSave,
}: {
  opportunity: Opportunity;
  saved: boolean;
  isSaving: boolean;
  onSave: () => void;
}) {
  const router = useRouter();
  return (
    <View style={styles.closingCard}>
      <View style={styles.closingMain}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({
            pathname: '/opportunity/[id]',
            params: { id: opportunity.id },
          })}
          style={({ pressed }) => [styles.closingDetails, pressed && styles.pressed]}>
          <View style={styles.closingIcon}>
            <BriefcaseIcon />
          </View>
          <View style={styles.closingCopy}>
            <Text style={styles.opportunityCategory}>
              {opportunity.category.toUpperCase()}
            </Text>
            <Text numberOfLines={2} style={styles.closingOpportunityTitle}>
              {opportunity.title}
            </Text>
            <Text numberOfLines={1} style={styles.opportunityOrganisation}>
              {opportunity.organisation}
            </Text>
          </View>
        </Pressable>
        <SaveButton saved={saved} isSaving={isSaving} onPress={onSave} />
      </View>
      <View style={styles.closingFooter}>
        <View style={styles.closingMeta}>
          <CalendarIcon />
          <Text style={styles.closingText}>
            Closes
            {' '}{formatClosingDate(opportunity.closingDate)}
          </Text>
        </View>
      </View>
    </View>
  );
}

function SaveButton({
  saved,
  isSaving,
  onPress,
}: {
  saved: boolean;
  isSaving: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={saved ? 'Remove saved opportunity' : 'Save opportunity'}
      accessibilityState={{ checked: saved, disabled: isSaving }}
      disabled={isSaving}
      onPress={onPress}
      style={({ pressed }) => [styles.saveButton, saved && styles.saveButtonSelected, pressed && styles.pressed]}>
      {isSaving ? <ActivityIndicator size="small" color={AgriColors.success} /> :
        <View style={[styles.bookmark, saved && styles.bookmarkSelected]} />}
    </Pressable>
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
      <View style={styles.briefcaseBody}>
        <View style={styles.briefcaseDivider} />
      </View>
    </View>
  );
}

function BellIcon() {
  return (
    <View style={styles.bellIcon}>
      <View style={styles.bellTop} />
      <View style={styles.bellBody} />
      <View style={styles.bellClapper} />
    </View>
  );
}

function CalendarIcon() {
  return (
    <View style={styles.calendarIcon}>
      <View style={styles.calendarHead} />
      <View style={styles.calendarBody} />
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
    backgroundColor: AgriColors.canvas,
  },
  scrollContent: {
    width: '100%',
    maxWidth: 430,
    alignSelf: 'center',
    flexGrow: 1,
    paddingBottom: 92,
    backgroundColor: AgriColors.canvas,
  },
  hero: {
    paddingHorizontal: 20,
    paddingBottom: 22,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    backgroundColor: AgriColors.sand,
  },
  heroCloudPrimary: {
    top: 47,
    right: 5,
    opacity: 0.3,
  },
  heroCloudSecondary: {
    top: 4,
    right: 58,
    opacity: 0.22,
    transform: [{ scale: 0.7 }],
  },
  header: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandMark: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: AgriColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandLeaf: {
    width: 13,
    height: 8,
    borderTopLeftRadius: 9,
    borderBottomRightRadius: 9,
    backgroundColor: AgriColors.forestDeep,
    transform: [{ rotate: '-35deg' }],
  },
  brandStem: {
    position: 'absolute',
    width: 1,
    height: 11,
    backgroundColor: AgriColors.forestDeep,
    transform: [{ rotate: '38deg' }],
  },
  brandName: {
    color: AgriColors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  headerSpacer: {
    flex: 1,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.paper,
  },
  avatarText: {
    color: AgriColors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  greeting: {
    paddingTop: 24,
    paddingBottom: 18,
  },
  eyebrow: {
    color: AgriColors.muted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.15,
  },
  title: {
    marginTop: 5,
    color: AgriColors.text,
    fontSize: 22,
    lineHeight: 27,
    fontWeight: '700',
  },
  subtitle: {
    marginTop: 5,
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 15,
  },
  searchBox: {
    minHeight: 46,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 11,
    backgroundColor: AgriColors.paper,
  },
  searchIcon: {
    width: 18,
    height: 18,
    marginRight: 8,
    justifyContent: 'center',
  },
  searchLens: {
    width: 9,
    height: 9,
    marginLeft: 2,
    borderWidth: 1.4,
    borderColor: AgriColors.muted,
    borderRadius: 6,
  },
  searchHandle: {
    position: 'absolute',
    top: 11,
    left: 11,
    width: 5,
    height: 1.4,
    backgroundColor: AgriColors.muted,
    transform: [{ rotate: '45deg' }],
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 11,
    color: AgriColors.text,
    fontSize: 11,
  },
  searchSubmit: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: AgriColors.forest,
  },
  searchSubmitText: {
    color: AgriColors.paper,
    fontSize: 10,
    fontWeight: '700',
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 19,
  },
  section: {
    marginBottom: 20,
  },
  sectionHeading: {
    minHeight: 32,
    marginBottom: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  eyebrowLight: {
    marginBottom: 3,
    color: AgriColors.success,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
  },
  sectionTitle: {
    color: AgriColors.text,
    fontSize: 15,
    lineHeight: 19,
    fontWeight: '700',
  },
  seeAllButton: {
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
  seeAllText: {
    color: AgriColors.success,
    fontSize: 10,
    fontWeight: '700',
  },
  sectionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  matchScrollControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  nextMatchButton: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
  },
  nextMatchButtonDisabled: {
    opacity: 0.45,
  },
  nextMatchText: {
    marginTop: -2,
    color: AgriColors.forest,
    fontSize: 22,
    lineHeight: 24,
    fontWeight: '700',
  },
  horizontalCards: {
    gap: 10,
    paddingRight: 12,
    paddingBottom: 3,
  },
  matchCard: {
    width: 286,
    minHeight: 122,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    shadowColor: '#172024',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  matchCardMain: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  matchDetails: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  opportunityIcon: {
    width: 38,
    height: 38,
    marginRight: 9,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF3F5',
  },
  matchCopy: {
    flex: 1,
    minWidth: 0,
  },
  matchMeta: {
    minHeight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  opportunityCategory: {
    color: AgriColors.success,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  opportunityTitle: {
    marginTop: 2,
    color: AgriColors.text,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  opportunityOrganisation: {
    marginTop: 3,
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 13,
  },
  matchReason: {
    marginTop: 4,
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 13,
  },
  profilePrompt: {
    marginBottom: 8,
    padding: 11,
    borderRadius: 10,
    backgroundColor: '#EAF3F5',
  },
  profilePromptText: {
    color: AgriColors.text,
    fontSize: 11,
    lineHeight: 15,
  },
  profilePromptAction: {
    marginTop: 5,
    color: AgriColors.success,
    fontSize: 11,
    fontWeight: '700',
  },
  saveButtonWrap: {
    marginLeft: 4,
  },
  saveButton: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF3F5',
  },
  saveButtonSelected: {
    backgroundColor: AgriColors.olive,
  },
  bookmark: {
    width: 8,
    height: 12,
    borderWidth: 1,
    borderColor: AgriColors.muted,
    borderBottomLeftRadius: 1,
    borderBottomRightRadius: 1,
  },
  bookmarkSelected: {
    borderColor: AgriColors.sand,
    backgroundColor: AgriColors.sand,
  },
  cardFooter: {
    minHeight: 32,
    marginTop: 6,
    paddingTop: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: AgriColors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 5,
  },
  closingMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  calendarIcon: {
    width: 9,
    height: 9,
    alignItems: 'center',
  },
  calendarHead: {
    width: 7,
    height: 1.5,
    backgroundColor: '#AFC4C8',
  },
  calendarBody: {
    width: 8,
    height: 6,
    borderWidth: 1,
    borderColor: '#AFC4C8',
    borderTopWidth: 0.6,
    borderRadius: 1,
  },
  closingText: {
    color: AgriColors.darkBrown,
    fontSize: 9,
    fontWeight: '800',
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 7,
    overflow: 'hidden',
    backgroundColor: AgriColors.harvest,
  },
  matchLabel: {
    color: AgriColors.sand,
    fontSize: 9,
    fontWeight: '800',
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 7,
    overflow: 'hidden',
    backgroundColor: AgriColors.olive,
  },
  categorySection: {
    marginTop: 1,
    marginBottom: 16,
  },
  agriPathCard: {
    minHeight: 75,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    marginBottom: 16,
  },
  agriPathMark: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF3F5',
  },
  agriPathMarkText: { color: AgriColors.success, fontSize: 10, fontWeight: '900' },
  agriPathCopy: { flex: 1 },
  agriPathEyebrow: { color: AgriColors.success, fontSize: 9, fontWeight: '800', letterSpacing: 0.6 },
  agriPathTitle: { color: AgriColors.text, fontSize: 11, fontWeight: '800', marginTop: 2 },
  agriPathSubtitle: { color: AgriColors.muted, fontSize: 9, lineHeight: 14, marginTop: 3 },
  agriPathArrow: { color: AgriColors.muted, fontSize: 22 },
  categoryGrid: {
    marginTop: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12,
  },
  categoryItem: {
    width: '31%',
    minWidth: 0,
    alignItems: 'center',
    gap: 5,
  },
  categoryIcon: {
    width: 38,
    height: 38,
    borderWidth: 1,
    borderColor: '#D6E3E5',
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.paper,
    shadowColor: '#172024',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  categoryLabel: {
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 13,
    textAlign: 'center',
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
    alignItems: 'center',
  },
  briefcaseDivider: {
    width: 4,
    height: 2,
    borderWidth: 0.7,
    borderColor: AgriColors.success,
    borderTopWidth: 0,
  },
  deadlineBanner: {
    minHeight: 56,
    marginHorizontal: -20,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: AgriColors.harvest,
    backgroundColor: AgriColors.harvest,
  },
  bellBox: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.burgundy,
  },
  bellIcon: {
    width: 14,
    height: 16,
    alignItems: 'center',
  },
  bellTop: {
    width: 4,
    height: 3,
    borderWidth: 1,
    borderColor: AgriColors.sand,
    borderBottomWidth: 0,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  bellBody: {
    width: 11,
    height: 9,
    borderWidth: 1,
    borderColor: AgriColors.sand,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
  },
  bellClapper: {
    width: 3,
    height: 1,
    marginTop: 1,
    borderRadius: 2,
    backgroundColor: AgriColors.sand,
  },
  deadlineCopy: {
    flex: 1,
  },
  deadlineTitle: {
    color: '#172024',
    fontSize: 9,
    fontWeight: '700',
  },
  deadlineSubtitle: {
    marginTop: 2,
    color: AgriColors.darkBrown,
    fontSize: 9,
  },
  bannerArrow: {
    color: '#172024',
    fontSize: 21,
    lineHeight: 24,
  },
  inlineNotice: {
    marginTop: 2,
    marginBottom: 8,
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 14,
  },
  inlineError: {
    marginTop: 7,
    color: '#172024',
    fontSize: 10,
  },
  closingSection: {
    marginTop: 17,
    paddingBottom: 5,
  },
  closingCard: {
    marginBottom: 10,
    paddingHorizontal: 10,
    paddingTop: 10,
    borderRadius: 13,
    backgroundColor: AgriColors.paper,
    shadowColor: '#172024',
    shadowOpacity: 0.05,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  closingMain: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
  },
  closingDetails: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
  },
  closingIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF3F5',
  },
  closingCopy: {
    flex: 1,
    minWidth: 0,
  },
  closingOpportunityTitle: {
    marginTop: 3,
    color: AgriColors.text,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
  },
  closingFooter: {
    minHeight: 28,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: AgriColors.border,
  },
  feedbackCard: {
    minHeight: 112,
    padding: 15,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 13,
    backgroundColor: AgriColors.paper,
  },
  feedbackTitle: {
    color: AgriColors.text,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  feedbackText: {
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
  },
  secondaryButton: {
    marginTop: 2,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: AgriColors.forest,
  },
  secondaryButtonText: {
    color: AgriColors.paper,
    fontSize: 10,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.78,
  },
});
