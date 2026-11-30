import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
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
import {
  careerPaths,
  getCareerPathProgress,
  getCareerRecommendations,
  toggleCareerMilestone,
  type CareerCategory,
  type CareerGoalId,
  type CareerProfile,
} from '@/data/career-paths';
import { useAuth } from '@/services/auth-context';
import { apiRequest, authenticatedApiRequest } from '@/services/api';
import { MatchDisclaimer } from '@/components/opportunity-card';
import { navigateBackOrFallback } from '@/services/navigation-history';
import {
  getOpportunityDetailsRoute,
  getOpportunityVerificationLabel,
  loadCareerPathOpportunityFeed,
  type CareerOpportunityMatch,
  type CareerPathOpportunityFeed,
  type PublishedOpportunity,
} from '@/services/career-opportunity-feed';
import {
  loadCareerPathProgress,
  saveCareerPathProgress,
  type CareerPathProgress,
} from '@/services/career-path-progress';

type ProfileResponse = { profile: CareerProfile };
type LoadState<T> =
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  | { status: 'error'; message: string };
type ProfileLoadRequest = {
  revision: number;
  state: LoadState<CareerProfile | null>;
};

const initialProgress: CareerPathProgress = {
  selectedGoal: null,
  completedMilestoneIds: [],
};

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error &&
    error.status === 404;
}

export default function AgriPathScreen() {
  const { user, isLoading, profileRevision } = useAuth();
  const ownerId = user?.id ?? 'guest';
  return (
    <AgriPathContent
      key={ownerId}
      ownerId={ownerId}
      user={user}
      isAuthLoading={isLoading}
      profileRevision={profileRevision}
    />
  );
}

function AgriPathContent({
  ownerId,
  user,
  isAuthLoading,
  profileRevision,
}: {
  ownerId: string;
  user: ReturnType<typeof useAuth>['user'];
  isAuthLoading: boolean;
  profileRevision: number;
}) {
  const router = useRouter();
  const [progressRequest, setProgressRequest] = useState<LoadState<CareerPathProgress>>({
    status: 'loading',
  });
  const [profileRequest, setProfileRequest] = useState<ProfileLoadRequest>(() => ({
    revision: profileRevision,
    state: user ? { status: 'loading' } : { status: 'ready', value: null },
  }));
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [profileReloadKey, setProfileReloadKey] = useState(0);
  const [feedReloadKey, setFeedReloadKey] = useState(0);
  const [feedRequest, setFeedRequest] = useState<{
    key: string;
    state: LoadState<CareerPathOpportunityFeed>;
  } | null>(null);
  const [expandedMilestones, setExpandedMilestones] = useState<string[]>([]);
  const progress = progressRequest.status === 'ready'
    ? progressRequest.value
    : initialProgress;
  const currentProfileRequest = isAuthLoading || profileRequest.revision !== profileRevision
    ? { status: 'loading' as const }
    : profileRequest.state;
  const profile = currentProfileRequest.status === 'ready'
    ? currentProfileRequest.value
    : null;
  const recommendations = useMemo(() => getCareerRecommendations(profile), [profile]);
  const selectedPath = careerPaths.find(({ id }) => id === progress.selectedGoal);
  const selectedProgress = selectedPath
    ? getCareerPathProgress(selectedPath.milestones, progress.completedMilestoneIds)
    : null;
  const completed = useMemo(
    () => new Set(progress.completedMilestoneIds),
    [progress.completedMilestoneIds],
  );
  const suggestedPath = profile
    ? recommendations.find(({ matchCount }) => matchCount > 0)?.careerPath
    : undefined;
  const feedRequestKey = selectedPath
    ? `${selectedPath.id}:${feedReloadKey}:${profileRevision}:${currentProfileRequest.status}`
    : '';
  const currentFeedState = selectedPath && feedRequest?.key === feedRequestKey
    ? feedRequest.state
    : { status: 'loading' as const };

  useEffect(() => {
    let active = true;
    void loadCareerPathProgress(ownerId)
      .then((value) => {
        if (active) setProgressRequest({ status: 'ready', value });
      })
      .catch((error: unknown) => {
        if (active) {
          setProgressRequest({
            status: 'error',
            message: error instanceof Error
              ? error.message
              : 'Your career journey progress could not be loaded.',
          });
        }
      });
    return () => {
      active = false;
    };
  }, [ownerId, reloadKey]);

  useEffect(() => {
    let active = true;
    if (isAuthLoading) return () => { active = false; };
    if (!user) return () => { active = false; };
    const requestRevision = profileRevision;
    void authenticatedApiRequest<ProfileResponse>('/profile')
      .then(({ profile: savedProfile }) => {
        if (active) {
          setProfileRequest({
            revision: requestRevision,
            state: { status: 'ready', value: savedProfile },
          });
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isNotFound(error)) {
          setProfileRequest({
            revision: requestRevision,
            state: { status: 'ready', value: null },
          });
          return;
        }
        setProfileRequest({
          revision: requestRevision,
          state: {
            status: 'error',
            message: error instanceof Error
              ? error.message
              : 'Your profile could not be loaded for career suggestions.',
          },
        });
      });
    return () => {
      active = false;
    };
  }, [isAuthLoading, profileReloadKey, profileRevision, user]);

  useEffect(() => {
    let active = true;
    if (!selectedPath) return () => { active = false; };
    if (user && currentProfileRequest.status === 'loading') {
      return () => { active = false; };
    }

    void loadCareerPathOpportunityFeed(
      selectedPath,
      async (category, page, pageSize) => {
        const query = new URLSearchParams({
          category,
          page: String(page),
          pageSize: String(pageSize),
        });
        return apiRequest<{ items: PublishedOpportunity[]; total: number }>(
          `/opportunities?${query.toString()}`,
        );
      },
      user && profile && currentProfileRequest.status === 'ready'
        ? async (category) => {
            const query = new URLSearchParams({ category });
            const result = await authenticatedApiRequest<{
              items: {
                opportunity: PublishedOpportunity;
                matchScore: number;
                matchReasons: string[];
              }[];
            }>(`/opportunities/recommended?${query.toString()}`);
            return result.items;
          }
        : undefined,
    )
      .then((value) => {
        if (active) {
          setFeedRequest({
            key: `${selectedPath.id}:${feedReloadKey}:${profileRevision}:${currentProfileRequest.status}`,
            state: { status: 'ready', value },
          });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setFeedRequest({
            key: `${selectedPath.id}:${feedReloadKey}:${profileRevision}:${currentProfileRequest.status}`,
            state: {
              status: 'error',
              message: error instanceof Error
                ? error.message
                : 'Published opportunities could not be loaded.',
            },
          });
        }
      });

    return () => {
      active = false;
    };
  }, [
    currentProfileRequest.status,
    feedReloadKey,
    profile,
    profileRevision,
    selectedPath,
    user,
  ]);

  async function saveProgress(next: CareerPathProgress) {
    if (savingRef.current || progressRequest.status !== 'ready') return;
    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    try {
      await saveCareerPathProgress(ownerId, next);
      setProgressRequest({ status: 'ready', value: next });
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Your career progress could not be saved.',
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function chooseGoal(goal: CareerGoalId | null) {
    void saveProgress({ ...progress, selectedGoal: goal });
  }

  function toggleMilestone(milestoneId: string) {
    const updated = toggleCareerMilestone(progress.completedMilestoneIds, milestoneId);
    void saveProgress({ ...progress, completedMilestoneIds: updated });
  }

  function exploreCategory(category: CareerCategory) {
    router.push({ pathname: '/(tabs)/explore', params: { category } });
  }

  function retryProgress() {
    setProgressRequest({ status: 'loading' });
    setReloadKey((key) => key + 1);
  }

  function retryProfile() {
    setProfileRequest({ revision: profileRevision, state: { status: 'loading' } });
    setProfileReloadKey((key) => key + 1);
  }

  function retryOpportunityFeed() {
    if (!selectedPath) return;
    setFeedReloadKey((key) => key + 1);
  }

  function toggleExpandedMilestones(milestoneId: string) {
    setExpandedMilestones((current) => current.includes(milestoneId)
      ? current.filter((id) => id !== milestoneId)
      : [...current, milestoneId]);
  }

  function openOpportunity(id: string) {
    router.push(getOpportunityDetailsRoute(id));
  }

  const progressLoading = isAuthLoading || progressRequest.status === 'loading';

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View style={styles.content}>
          <Pressable
            accessibilityRole="button"
            onPress={() => navigateBackOrFallback(
              router.canGoBack(),
              () => router.back(),
              () => router.replace('/(tabs)/home'),
            )}
            style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}>
            <Text style={styles.backText}>‹  Back</Text>
          </Pressable>

          <View style={styles.brandRow}>
            <View style={styles.brandMark}><Text style={styles.brandMarkText}>A</Text></View>
            <Text style={styles.brand}>AgriPath</Text>
          </View>
          <Text style={styles.title}>Grow into what’s next.</Text>
          <Text style={styles.subtitle}>
            Explore agricultural career journeys, one practical step at a time.
          </Text>

          <View style={styles.guidanceNote}>
            <Text style={styles.guidanceTitle}>Guidance, not guarantees</Text>
            <Text style={styles.guidanceText}>
              These flexible examples are not verified job requirements or guaranteed routes to employment.
              Always check current education and qualification requirements in official role listings.
            </Text>
          </View>

          {progressLoading ? (
            <View style={styles.stateCard}>
              <ActivityIndicator color={AgriColors.success} />
              <Text style={styles.stateText}>Loading your career journey…</Text>
            </View>
          ) : progressRequest.status === 'error' ? (
            <View style={styles.stateCard}>
              <Text style={styles.stateTitle}>Progress is unavailable</Text>
              <Text accessibilityLiveRegion="polite" style={styles.stateText}>
                {progressRequest.message}
              </Text>
              <ActionButton
                label="Try again"
                onPress={retryProgress}
              />
            </View>
          ) : (
            <>
              {currentProfileRequest.status === 'loading' ? (
                <View style={styles.profileNotice}>
                  <ActivityIndicator size="small" color={AgriColors.success} />
                  <Text style={styles.noticeText}>Loading profile-based career suggestions…</Text>
                </View>
              ) : currentProfileRequest.status === 'error' ? (
                <View style={styles.inlineError}>
                  <Text style={styles.errorText}>
                    Career suggestions could not use your profile: {currentProfileRequest.message}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={retryProfile}
                    style={({ pressed }) => [styles.retryLink, pressed && styles.pressed]}>
                    <Text style={styles.retryText}>Retry</Text>
                  </Pressable>
                </View>
              ) : suggestedPath ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => chooseGoal(suggestedPath.id)}
                  disabled={isSaving}
                  style={({ pressed }) => [styles.recommendationCard, pressed && styles.pressed]}>
                  <Text style={styles.recommendationEyebrow}>A PATH TO EXPLORE FROM YOUR PROFILE</Text>
                  <Text style={styles.recommendationTitle}>{suggestedPath.title}</Text>
                  <Text style={styles.recommendationBody}>
                    Your saved study area or interests overlap with this pathway. This is a starting point,
                    not a qualification assessment.
                  </Text>
                  <Text style={styles.recommendationAction}>
                    {progress.selectedGoal === suggestedPath.id ? 'Selected journey' : 'View suggested journey  ›'}
                  </Text>
                </Pressable>
              ) : profile ? (
                <View style={styles.profileNotice}>
                  <Text style={styles.noticeText}>
                    No direct profile overlap found yet. You can still explore any pathway below.
                  </Text>
                </View>
              ) : (
                <View style={styles.profileNotice}>
                  <Text style={styles.noticeText}>
                    {user
                      ? 'Complete your profile to get career suggestions based on your study area and interests.'
                      : 'Sign in and save your study area and interests to get career suggestions.'}
                  </Text>
                  {user ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => router.push('/(tabs)/profile')}
                      style={({ pressed }) => [styles.retryLink, pressed && styles.pressed]}>
                      <Text style={styles.retryText}>Open profile</Text>
                    </Pressable>
                  ) : null}
                </View>
              )}

              {selectedPath ? (
                <View>
                  <Pressable
                    accessibilityRole="button"
                    disabled={isSaving}
                    onPress={() => chooseGoal(null)}
                    style={({ pressed }) => [styles.changeGoal, pressed && styles.pressed]}>
                    <Text style={styles.changeGoalText}>‹  Choose a different career goal</Text>
                  </Pressable>

                  <View style={styles.progressCard}>
                    <Text style={styles.progressEyebrow}>YOUR CAREER JOURNEY</Text>
                    <Text style={styles.progressTitle}>{selectedPath.title}</Text>
                    <Text style={styles.progressSummary}>{selectedPath.summary}</Text>
                    <View style={styles.progressLabels}>
                      <Text style={styles.progressLabel}>
                        {selectedProgress?.completedCount} of {selectedProgress?.totalCount} milestones complete
                      </Text>
                      <Text style={styles.progressValue}>{selectedProgress?.percentage}%</Text>
                    </View>
                    <View
                      accessibilityRole="progressbar"
                      accessibilityValue={{
                        min: 0,
                        max: 100,
                        now: selectedProgress?.percentage ?? 0,
                      }}
                      style={styles.progressTrack}>
                      <View
                        style={[
                          styles.progressFill,
                          { width: `${selectedProgress?.percentage ?? 0}%` },
                        ]}
                      />
                    </View>
                  </View>

                  <GuidanceDetails
                    skills={selectedPath.skillsToExplore}
                    onExplore={exploreCategory}
                    categories={selectedPath.milestones.flatMap(({ categories }) => categories)}
                  />

                  <Text style={styles.sectionTitle}>Your pathway</Text>
                  <Text style={styles.sectionHint}>Mark a step when you feel you’ve completed it.</Text>
                  {selectedPath.milestones.map((milestone, index) => {
                    const isComplete = completed.has(milestone.id);
                    return (
                      <View key={milestone.id} style={styles.milestoneRow}>
                        <View style={styles.timeline}>
                          <Pressable
                            accessibilityRole="checkbox"
                            accessibilityLabel={`${isComplete ? 'Mark incomplete' : 'Mark complete'}: ${milestone.title}`}
                            accessibilityState={{ checked: isComplete, disabled: isSaving }}
                            disabled={isSaving}
                            onPress={() => toggleMilestone(milestone.id)}
                            style={[
                              styles.milestoneMarker,
                              isComplete && styles.milestoneMarkerComplete,
                            ]}>
                            {isComplete ? <Text style={styles.checkmark}>✓</Text> : null}
                          </Pressable>
                          {index < selectedPath.milestones.length - 1 ? (
                            <View
                              style={[
                                styles.timelineLine,
                                isComplete && styles.timelineLineComplete,
                              ]}
                            />
                          ) : null}
                        </View>
                        <View style={[styles.milestoneCard, isComplete && styles.milestoneCardComplete]}>
                          <View style={styles.milestoneState}>
                            <Text style={[styles.milestoneStateText, isComplete && styles.completeText]}>
                              {isComplete
                                ? 'COMPLETED'
                                : milestone.id === selectedPath.milestones.find(
                                    ({ id }) => !completed.has(id),
                                  )?.id
                                  ? 'UP NEXT'
                                  : 'UPCOMING'}
                            </Text>
                            <Text style={styles.stepCount}>STEP {index + 1}</Text>
                          </View>
                          <Text style={styles.milestoneTitle}>{milestone.title}</Text>
                          <Text style={styles.milestoneDescription}>{milestone.description}</Text>
                          <Text style={styles.categoryLabel}>Explore related categories</Text>
                          <View style={styles.categoryRow}>
                            {milestone.categories.map((category) => (
                              <Pressable
                                key={category}
                                accessibilityRole="button"
                                disabled={isSaving}
                                onPress={() => exploreCategory(category)}
                                style={({ pressed }) => [
                                  styles.categoryChip,
                                  pressed && styles.pressed,
                                ]}>
                                <Text style={styles.categoryText}>{category}</Text>
                              </Pressable>
                            ))}
                          </View>
                          <View style={styles.opportunitySection}>
                            <Text style={styles.opportunitySectionTitle}>
                              Related published opportunities
                            </Text>
                            {currentFeedState.status === 'loading' ? (
                              <View style={styles.opportunityState}>
                                <ActivityIndicator size="small" color={AgriColors.success} />
                                <Text style={styles.opportunityStateText}>
                                  Loading published listings…
                                </Text>
                              </View>
                            ) : currentFeedState.status === 'error' ? (
                              <View style={styles.opportunityState}>
                                <Text accessibilityLiveRegion="polite" style={styles.opportunityError}>
                                  {currentFeedState.message}
                                </Text>
                                <Pressable
                                  accessibilityRole="button"
                                  onPress={retryOpportunityFeed}
                                  style={({ pressed }) => [
                                    styles.retryLink,
                                    pressed && styles.pressed,
                                  ]}>
                                  <Text style={styles.retryText}>Retry listings</Text>
                                </Pressable>
                              </View>
                            ) : (
                              <MilestoneOpportunities
                                milestoneId={milestone.id}
                                categories={milestone.categories}
                                opportunities={
                                  currentFeedState.value.byMilestoneId[milestone.id] ?? []
                                }
                                matchError={currentFeedState.value.matchError}
                                expanded={expandedMilestones.includes(milestone.id)}
                                onToggleExpanded={() => toggleExpandedMilestones(milestone.id)}
                                onRetry={retryOpportunityFeed}
                                onExplore={exploreCategory}
                                onOpen={openOpportunity}
                              />
                            )}
                          </View>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ disabled: isSaving }}
                            disabled={isSaving}
                            onPress={() => toggleMilestone(milestone.id)}
                            style={({ pressed }) => [
                              styles.milestoneAction,
                              isComplete && styles.milestoneActionComplete,
                              pressed && styles.pressed,
                            ]}>
                            <Text
                              style={[
                                styles.milestoneActionText,
                                isComplete && styles.milestoneActionTextComplete,
                              ]}>
                              {isComplete ? 'Mark as upcoming' : 'Mark as completed'}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : (
                <View>
                  <Text style={styles.sectionTitle}>Choose a career goal</Text>
                  <Text style={styles.sectionHint}>
                    You can change your goal whenever your plans change.
                  </Text>
                  {recommendations.map(({ careerPath, matchCount }) => (
                    <Pressable
                      accessibilityRole="button"
                      key={careerPath.id}
                      disabled={isSaving}
                      onPress={() => chooseGoal(careerPath.id)}
                      style={({ pressed }) => [styles.goalCard, pressed && styles.pressed]}>
                      <View style={styles.goalIcon}><Text style={styles.goalIconText}>AP</Text></View>
                      <View style={styles.goalCopy}>
                        {matchCount > 0 ? (
                          <Text style={styles.matchBadge}>PROFILE MATCH</Text>
                        ) : null}
                        <Text style={styles.goalTitle}>{careerPath.title}</Text>
                        <Text style={styles.goalSummary}>{careerPath.summary}</Text>
                      </View>
                      <Text style={styles.goalArrow}>›</Text>
                    </Pressable>
                  ))}
                </View>
              )}

              {actionError ? (
                <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                  {actionError}
                </Text>
              ) : null}
              {isSaving ? (
                <View style={styles.savingRow}>
                  <ActivityIndicator size="small" color={AgriColors.success} />
                  <Text style={styles.stateText}>Saving your progress…</Text>
                </View>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/applications')}
                style={({ pressed }) => [styles.trackerLink, pressed && styles.pressed]}>
                <Text style={styles.trackerLinkText}>Open application tracker  ›</Text>
              </Pressable>
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function GuidanceDetails({
  skills,
  categories,
  onExplore,
}: {
  skills: string[];
  categories: CareerCategory[];
  onExplore: (category: CareerCategory) => void;
}) {
  const uniqueCategories = [...new Set(categories)];
  return (
    <View style={styles.guidanceDetails}>
      <Text style={styles.detailsTitle}>Qualifications and skills</Text>
      <Text style={styles.detailsBody}>
        The original pathway guidance does not specify formal qualifications. Requirements vary by role;
        check official listings before making study or application decisions.
      </Text>
      <Text style={styles.skillsLabel}>SKILL AREAS TO EXPLORE — NOT FORMAL REQUIREMENTS</Text>
      <View style={styles.categoryRow}>
        {skills.map((skill) => (
          <View key={skill} style={styles.skillChip}>
            <Text style={styles.skillText}>{skill}</Text>
          </View>
        ))}
      </View>
      {uniqueCategories.length > 0 ? (
        <>
          <Text style={styles.skillsLabel}>RELATED OPPORTUNITY CATEGORIES</Text>
          <View style={styles.categoryRow}>
            {uniqueCategories.map((category) => (
              <Pressable
                key={category}
                accessibilityRole="button"
                onPress={() => onExplore(category)}
                style={({ pressed }) => [styles.categoryChip, pressed && styles.pressed]}>
                <Text style={styles.categoryText}>{category}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}

function MilestoneOpportunities({
  milestoneId,
  categories,
  opportunities,
  matchError,
  expanded,
  onToggleExpanded,
  onRetry,
  onExplore,
  onOpen,
}: {
  milestoneId: string;
  categories: CareerCategory[];
  opportunities: CareerOpportunityMatch[];
  matchError: string | null;
  expanded: boolean;
  onToggleExpanded: () => void;
  onRetry: () => void;
  onExplore: (category: CareerCategory) => void;
  onOpen: (id: string) => void;
}) {
  const visible = expanded ? opportunities : opportunities.slice(0, 3);
  return (
    <View>
      {matchError ? (
        <View style={styles.matchErrorBox}>
          <Text accessibilityLiveRegion="polite" style={styles.matchError}>
            Listings loaded, but match information is unavailable: {matchError}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={onRetry}
            style={({ pressed }) => [styles.retryLink, pressed && styles.pressed]}>
            <Text style={styles.retryText}>Retry match info</Text>
          </Pressable>
        </View>
      ) : null}
      {opportunities.length === 0 ? (
        <View style={styles.emptyOpportunities}>
          <Text style={styles.opportunityStateText}>
            No published opportunities were found for this milestone’s categories.
          </Text>
          <Text style={styles.exploreLabel}>Browse these categories in Explore:</Text>
          <View style={styles.categoryRow}>
            {categories.map((category) => (
              <Pressable
                key={`${milestoneId}-${category}`}
                accessibilityRole="button"
                onPress={() => onExplore(category)}
                style={({ pressed }) => [styles.categoryChip, pressed && styles.pressed]}>
                <Text style={styles.categoryText}>{category}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : (
        <>
          {visible.map((opportunity) => (
            <Pressable
              key={opportunity.id}
              accessibilityRole="button"
              accessibilityLabel={`Open ${opportunity.title} details`}
              onPress={() => onOpen(opportunity.id)}
              style={({ pressed }) => [
                styles.listingCard,
                pressed && styles.pressed,
              ]}>
              <View style={styles.listingHeader}>
                <Text style={styles.listingCategory}>{opportunity.category}</Text>
                <Text
                  style={[
                    styles.verificationBadge,
                    opportunity.verificationStatus === 'verified'
                      ? styles.verifiedBadge
                      : styles.unverifiedBadge,
                  ]}>
                  {getOpportunityVerificationLabel(opportunity)}
                </Text>
              </View>
              <Text numberOfLines={2} style={styles.listingTitle}>{opportunity.title}</Text>
              <Text numberOfLines={1} style={styles.listingOrganisation}>
                {opportunity.organisation}
              </Text>
              {opportunity.location ? (
                <Text style={styles.listingMeta}>{opportunity.location}</Text>
              ) : null}
              {opportunity.verificationStatus === 'verified' && opportunity.closingDate ? (
                <Text style={styles.listingMeta}>
                  Closing date: {opportunity.closingDate}
                </Text>
              ) : null}
              {opportunity.sourceName ? (
                <Text numberOfLines={1} style={styles.listingSource}>
                  Source: {opportunity.sourceName}
                </Text>
              ) : null}
              {opportunity.matchScore !== undefined ? (
                <>
                  <Text style={styles.matchInformation}>
                    {opportunity.matchScore}% profile match
                    {opportunity.matchReasons?.[0]
                      ? ` · ${opportunity.matchReasons[0]}`
                      : ''}
                  </Text>
                  <MatchDisclaimer />
                </>
              ) : null}
              <Text style={styles.openDetails}>View opportunity details  ›</Text>
            </Pressable>
          ))}
          {opportunities.length > 3 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={onToggleExpanded}
              style={({ pressed }) => [styles.showMoreButton, pressed && styles.pressed]}>
              <Text style={styles.showMoreText}>
                {expanded ? 'Show fewer opportunities' : `Show all ${opportunities.length} opportunities`}
              </Text>
            </Pressable>
          ) : null}
        </>
      )}
    </View>
  );
}

function ActionButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.actionButton, pressed && styles.pressed]}>
      <Text style={styles.actionButtonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: AgriColors.canvas },
  scrollContent: { flexGrow: 1, alignItems: 'center', paddingBottom: 36 },
  content: { width: '100%', maxWidth: 820, paddingHorizontal: 20, paddingTop: 12 },
  backButton: { alignSelf: 'flex-start', paddingVertical: 6 },
  backText: { color: AgriColors.burgundy, fontSize: 13, fontWeight: '800' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 9 },
  brandMark: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.forest,
  },
  brandMarkText: { color: AgriColors.paper, fontSize: 15, fontWeight: '800' },
  brand: { color: AgriColors.text, fontSize: 13, fontWeight: '800' },
  title: { color: AgriColors.text, fontSize: 26, lineHeight: 33, fontWeight: '800', marginTop: 16 },
  subtitle: { color: AgriColors.darkBrown, fontSize: 13, lineHeight: 19, marginTop: 4 },
  guidanceNote: {
    borderRadius: 12,
    backgroundColor: AgriColors.paper,
    borderWidth: 1,
    borderColor: AgriColors.border,
    padding: 12,
    marginTop: 15,
    marginBottom: 18,
  },
  guidanceTitle: { color: AgriColors.burgundy, fontSize: 12, fontWeight: '800' },
  guidanceText: { color: AgriColors.darkBrown, fontSize: 12, lineHeight: 18, marginTop: 5 },
  profileNotice: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    backgroundColor: AgriColors.paper,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: AgriColors.border,
    marginBottom: 14,
  },
  noticeText: { flex: 1, color: AgriColors.darkBrown, fontSize: 12, lineHeight: 18 },
  inlineError: {
    padding: 12,
    backgroundColor: AgriColors.paper,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#172024',
    marginBottom: 14,
  },
  errorText: { color: '#172024', fontSize: 12, lineHeight: 18, marginTop: 8 },
  retryLink: { paddingVertical: 5, paddingHorizontal: 4 },
  retryText: { color: AgriColors.burgundy, fontSize: 12, fontWeight: '800' },
  recommendationCard: {
    borderRadius: 13,
    padding: 14,
    backgroundColor: AgriColors.paper,
    borderWidth: 1,
    borderColor: AgriColors.border,
    marginBottom: 16,
  },
  recommendationEyebrow: { color: AgriColors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 0.7 },
  recommendationTitle: { color: AgriColors.text, fontSize: 16, fontWeight: '800', marginTop: 6 },
  recommendationBody: { color: AgriColors.muted, fontSize: 12, lineHeight: 18, marginTop: 5 },
  recommendationAction: {
    alignSelf: 'flex-start',
    color: AgriColors.darkBrown,
    fontSize: 12,
    fontWeight: '800',
    marginTop: 9,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: AgriColors.harvest,
  },
  sectionTitle: { color: AgriColors.text, fontSize: 15, fontWeight: '800' },
  sectionHint: { color: AgriColors.darkBrown, fontSize: 12, lineHeight: 18, marginTop: 4, marginBottom: 11 },
  goalCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: AgriColors.paper,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: AgriColors.border,
    padding: 13,
    marginBottom: 9,
  },
  goalIcon: {
    width: 37,
    height: 37,
    borderRadius: 12,
    backgroundColor: '#EAF3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  goalIconText: { color: AgriColors.burgundy, fontSize: 12, fontWeight: '900' },
  goalCopy: { flex: 1 },
  matchBadge: {
    alignSelf: 'flex-start',
    color: AgriColors.sand,
    fontSize: 11,
    fontWeight: '800',
    marginBottom: 3,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: AgriColors.olive,
  },
  goalTitle: { color: AgriColors.text, fontSize: 14, fontWeight: '800' },
  goalSummary: { color: AgriColors.darkBrown, fontSize: 12, lineHeight: 18, marginTop: 5 },
  goalArrow: { color: AgriColors.muted, fontSize: 22 },
  changeGoal: { alignSelf: 'flex-start', paddingVertical: 6, marginBottom: 9 },
  changeGoalText: { color: AgriColors.burgundy, fontSize: 12, fontWeight: '800' },
  progressCard: {
    borderRadius: 16,
    backgroundColor: AgriColors.paper,
    borderWidth: 1,
    borderColor: AgriColors.border,
    padding: 16,
    marginBottom: 13,
  },
  progressEyebrow: { color: AgriColors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  progressTitle: { color: AgriColors.text, fontSize: 17, fontWeight: '800', marginTop: 6 },
  progressSummary: { color: AgriColors.muted, fontSize: 12, lineHeight: 18, marginTop: 5 },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 13 },
  progressLabel: { color: AgriColors.muted, fontSize: 12, fontWeight: '700' },
  progressValue: { color: AgriColors.text, fontSize: 13, fontWeight: '800' },
  progressTrack: { height: 6, borderRadius: 4, backgroundColor: AgriColors.border, marginTop: 7, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 4, backgroundColor: AgriColors.forest },
  guidanceDetails: {
    padding: 13,
    borderRadius: 13,
    backgroundColor: AgriColors.paper,
    borderWidth: 1,
    borderColor: AgriColors.border,
    marginBottom: 17,
  },
  detailsTitle: { color: AgriColors.text, fontSize: 14, fontWeight: '800' },
  detailsBody: { color: AgriColors.darkBrown, fontSize: 12, lineHeight: 18, marginTop: 5 },
  skillsLabel: { color: AgriColors.darkBrown, fontSize: 11, fontWeight: '800', marginTop: 11, marginBottom: 6 },
  categoryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  skillChip: { backgroundColor: AgriColors.paper, borderRadius: 16, paddingVertical: 5, paddingHorizontal: 8 },
  skillText: { color: AgriColors.burgundy, fontSize: 12, fontWeight: '700' },
  categoryChip: { backgroundColor: AgriColors.paper, borderRadius: 16, paddingVertical: 5, paddingHorizontal: 8 },
  categoryText: { color: AgriColors.burgundy, fontSize: 12, fontWeight: '800' },
  opportunitySection: {
    borderTopWidth: 1,
    borderTopColor: AgriColors.border,
    marginTop: 12,
    paddingTop: 10,
  },
  opportunitySectionTitle: {
    color: AgriColors.text,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 7,
  },
  opportunityState: {
    alignItems: 'flex-start',
    gap: 5,
    padding: 9,
    borderRadius: 9,
    backgroundColor: AgriColors.paper,
    borderWidth: 1,
    borderColor: AgriColors.border,
  },
  opportunityStateText: { color: AgriColors.darkBrown, fontSize: 12, lineHeight: 18 },
  opportunityError: { color: '#172024', fontSize: 12, lineHeight: 18 },
  matchError: {
    color: '#172024',
    fontSize: 12,
    lineHeight: 18,
  },
  matchErrorBox: { marginBottom: 6 },
  emptyOpportunities: {
    gap: 7,
    padding: 9,
    borderRadius: 9,
    backgroundColor: AgriColors.paper,
    borderWidth: 1,
    borderColor: AgriColors.border,
  },
  exploreLabel: { color: AgriColors.text, fontSize: 12, fontWeight: '800' },
  listingCard: {
    padding: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    marginBottom: 7,
  },
  listingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  listingCategory: { color: AgriColors.burgundy, fontSize: 12, fontWeight: '800' },
  verificationBadge: { fontSize: 12, fontWeight: '800', textAlign: 'right' },
  verifiedBadge: { color: AgriColors.burgundy },
  unverifiedBadge: { color: AgriColors.darkBrown },
  listingTitle: { color: AgriColors.text, fontSize: 13, lineHeight: 19, fontWeight: '800', marginTop: 5 },
  listingOrganisation: { color: AgriColors.darkBrown, fontSize: 12, marginTop: 4 },
  listingMeta: { color: AgriColors.darkBrown, fontSize: 12, lineHeight: 18, marginTop: 4 },
  listingSource: { color: AgriColors.darkBrown, fontSize: 12, marginTop: 4 },
  matchInformation: {
    color: AgriColors.paper,
    fontSize: 12,
    lineHeight: 13,
    marginTop: 5,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 7,
    overflow: 'hidden',
    backgroundColor: AgriColors.olive,
  },
  openDetails: { color: AgriColors.burgundy, fontSize: 12, fontWeight: '800', marginTop: 7 },
  showMoreButton: {
    minHeight: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: AgriColors.burgundy,
    marginBottom: 5,
  },
  showMoreText: { color: AgriColors.paper, fontSize: 12, fontWeight: '800' },
  milestoneRow: { flexDirection: 'row', alignSelf: 'stretch' },
  timeline: { width: 29, alignItems: 'center' },
  milestoneMarker: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#D6E3E5',
    backgroundColor: AgriColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  milestoneMarkerComplete: { borderColor: AgriColors.success, backgroundColor: AgriColors.success },
  checkmark: { color: AgriColors.paper, fontSize: 12, fontWeight: '800' },
  timelineLine: { width: 2, flex: 1, minHeight: 15, backgroundColor: AgriColors.border },
  timelineLineComplete: { backgroundColor: AgriColors.success },
  milestoneCard: {
    flex: 1,
    backgroundColor: AgriColors.paper,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: AgriColors.border,
    padding: 13,
    marginBottom: 11,
  },
  milestoneCardComplete: { borderColor: '#52646A' },
  milestoneState: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  milestoneStateText: { color: AgriColors.darkBrown, fontSize: 11, fontWeight: '900', letterSpacing: 0.7, backgroundColor: AgriColors.harvest },
  completeText: { color: AgriColors.success },
  stepCount: { color: AgriColors.darkBrown, fontSize: 12, fontWeight: '800' },
  milestoneTitle: { color: AgriColors.text, fontSize: 14, fontWeight: '800', marginTop: 7 },
  milestoneDescription: { color: AgriColors.darkBrown, fontSize: 12, lineHeight: 18, marginTop: 5 },
  categoryLabel: { color: AgriColors.darkBrown, fontSize: 12, fontWeight: '800', marginTop: 9, marginBottom: 6 },
  milestoneAction: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
    backgroundColor: AgriColors.forest,
    marginTop: 10,
  },
  milestoneActionComplete: { backgroundColor: AgriColors.olive },
  milestoneActionText: { color: AgriColors.paper, fontSize: 12, fontWeight: '800' },
  milestoneActionTextComplete: { color: AgriColors.paper },
  stateCard: {
    minHeight: 120,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 18,
    borderRadius: 13,
    backgroundColor: AgriColors.paper,
  },
  stateTitle: { color: AgriColors.text, fontSize: 12, fontWeight: '800' },
  stateText: { color: AgriColors.darkBrown, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  actionButton: { borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: AgriColors.forest },
  actionButtonText: { color: AgriColors.paper, fontSize: 12, fontWeight: '800' },
  savingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, padding: 8 },
  trackerLink: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    marginTop: 6,
  },
  trackerLinkText: { color: AgriColors.burgundy, fontSize: 12, fontWeight: '800' },
  pressed: { opacity: 0.77 },
});
