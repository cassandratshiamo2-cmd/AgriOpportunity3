import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AgriColors } from '@/constants/agrio-design';
import { useAuth } from '@/services/auth-context';
import { apiRequest, authenticatedApiRequest } from '@/services/api';
import {
  MatchEligibilityDisclaimer,
  type Opportunity,
} from '@/components/opportunity-card';
import {
  filterReferenceOpportunities,
  referenceOpportunities,
} from '@/data/reference-opportunities';
import { getReferenceSavedIds, toggleReferenceSavedId } from '@/services/reference-saved-store';

const categories = [
  'Bursary',
  'Internship',
  'Learnership',
  'Graduate placement',
  'Programme',
  'Job',
] as const;
const pageSize = 30;
const requestTimeoutMs = 12000;
const refreshIntervalMs = 5 * 60 * 1_000;

type Category = (typeof categories)[number];
type DisplayOpportunity = Opportunity & { matchReasons?: string[] };
type OpportunitiesResponse = {
  items: Opportunity[];
  total: number;
  page: number;
  pageSize: number;
};
type RecommendedResponse = {
  items: { opportunity: Opportunity; matchScore: number; matchReasons: string[] }[];
  total: number;
};
type SavedResponse = {
  items: { opportunity: Opportunity }[];
};

function isCategory(value: string | undefined): value is Category {
  return categories.some((category) => category === value);
}

function formatCategoryLabel(value: string): string {
  const labels: Record<string, string> = {
    Bursary: 'Bursaries',
    Internship: 'Internships',
    Learnership: 'Learnerships',
    'Graduate placement': 'Graduate Placements',
    Programme: 'Programmes',
    Job: 'Jobs',
  };
  return labels[value] ?? value;
}

function isUnauthorized(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error &&
    error.status === 401;
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error &&
    error.status === 404;
}

function withRequestTimeout<T>(request: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('The server took too long to respond. Please try again.')),
      requestTimeoutMs,
    );
    request.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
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

type AllOpportunityPage = {
  items: DisplayOpportunity[];
  total: number;
  matchError: string | null;
  profileRequired: boolean;
};

async function loadAllOpportunityPage(
  page: number,
  filters: {
    search: string;
    category: Category | null;
    location: string;
    closingFirst: boolean;
  },
  hasUser: boolean,
): Promise<AllOpportunityPage> {
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (filters.search.trim()) query.set('search', filters.search.trim());
  if (filters.category) query.set('category', filters.category);
  if (filters.location.trim()) query.set('location', filters.location.trim());
  if (filters.closingFirst) query.set('sort', 'closingDate');

  const listings = await withRequestTimeout(
    apiRequest<OpportunitiesResponse>(`/opportunities?${query.toString()}`),
  );
  if (!hasUser) return { ...listings, matchError: null, profileRequired: false };

  const matchQuery = new URLSearchParams(query);
  matchQuery.set('includeUnmatched', 'true');
  try {
    const scored = await withRequestTimeout(
      authenticatedApiRequest<RecommendedResponse>(
        `/opportunities/recommended?${matchQuery.toString()}`,
      ),
    );
    const byId = new Map(scored.items.map((item) => [
      item.opportunity.id,
      item,
    ]));
    return {
      ...listings,
      items: listings.items.map((opportunity) => {
        const match = byId.get(opportunity.id);
        return {
          ...opportunity,
          ...(match
            ? {
                matchScore: match.matchScore,
                matchReasons: match.matchReasons,
              }
            : {}),
        };
      }),
      matchError: null,
      profileRequired: false,
    };
  } catch (error) {
    const profileRequired = isNotFound(error);
    const matchError = profileRequired
      ? 'Complete your profile to see personalized match scores. You can browse all opportunities now.'
      : error instanceof Error
        ? `Match details are unavailable: ${error.message}`
        : 'Match details are unavailable right now.';
    return { ...listings, matchError, profileRequired };
  }
}

export default function ExploreScreen() {
  const params = useLocalSearchParams<{
    search?: string;
    category?: string;
    recommended?: string;
  }>();
  const initialSearch = typeof params.search === 'string' ? params.search : '';
  const initialCategory = isCategory(params.category) ? params.category : null;
  const initialRecommended = params.recommended === 'true';

  return (
    <ExploreContent
      key={`${initialSearch}:${initialCategory ?? 'all'}:${initialRecommended}`}
      initialSearch={initialSearch}
      initialCategory={initialCategory}
      initialRecommended={initialRecommended}
    />
  );
}

function ExploreContent({
  initialSearch,
  initialCategory,
  initialRecommended,
}: {
  initialSearch: string;
  initialCategory: Category | null;
  initialRecommended: boolean;
}) {
  const router = useRouter();
  const { user, profileRevision } = useAuth();
  const [searchText, setSearchText] = useState(initialSearch);
  const [submittedSearch, setSubmittedSearch] = useState(initialSearch);
  const [locationText, setLocationText] = useState('');
  const [submittedLocation, setSubmittedLocation] = useState('');
  const [category, setCategory] = useState<Category | null>(initialCategory);
  const [recommendedOverride, setRecommendedOverride] = useState<boolean | null>(
    initialRecommended ? true : null,
  );
  const recommended = recommendedOverride ??
    Boolean(user && !initialSearch && !initialCategory);
  const [closingFirst, setClosingFirst] = useState(false);
  const [showCategoryOptions, setShowCategoryOptions] = useState(false);
  const [showLocationInput, setShowLocationInput] = useState(false);
  const [items, setItems] = useState<DisplayOpportunity[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [requestResult, setRequestResult] = useState<{
    key: string;
    error: string | null;
    matchError?: string | null;
    profileRequired?: boolean;
  } | null>(null);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [sampleSavedIds, setSampleSavedIds] = useState<string[]>([]);
  const [sampleSavedOwnerId, setSampleSavedOwnerId] = useState<string | null>(null);
  const [savedOwnerId, setSavedOwnerId] = useState<string | null>(null);
  const [savedLoadError, setSavedLoadError] = useState<string | null>(null);
  const [busySaveId, setBusySaveId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const ownerId = user?.id ?? 'demo';
  const savedSet = useMemo(() => new Set([
    ...(user && savedOwnerId === ownerId ? savedIds : []),
    ...(sampleSavedOwnerId === ownerId ? sampleSavedIds : []),
  ]), [ownerId, sampleSavedIds, sampleSavedOwnerId, savedIds, savedOwnerId, user]);
  const requestKey = [
    category ?? '',
    closingFirst,
    recommended,
    profileRevision,
    reloadKey,
    submittedLocation,
    submittedSearch,
  ].join('|');
  const isLoading = requestResult?.key !== requestKey;
  const error = isLoading ? null : requestResult?.error ?? null;
  const matchError = isLoading ? null : requestResult?.matchError ?? null;

  useEffect(() => {
    const interval = setInterval(
      () => setReloadKey((value) => value + 1),
      refreshIntervalMs,
    );
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;

    const request: Promise<AllOpportunityPage> = recommended && user
      ? (() => {
          const query = new URLSearchParams();
          if (submittedSearch.trim()) query.set('search', submittedSearch.trim());
          if (category) query.set('category', category);
          if (submittedLocation.trim()) query.set('location', submittedLocation.trim());
          if (closingFirst) query.set('sort', 'closingDate');
          const suffix = query.size > 0 ? `?${query.toString()}` : '';
          return authenticatedApiRequest<RecommendedResponse>(
            `/opportunities/recommended${suffix}`,
          ).then(({ items: recommendedItems, total }) => ({
            items: recommendedItems.map(({ opportunity, matchScore, matchReasons }) => ({
              ...opportunity,
              matchScore,
              matchReasons,
            })),
            total,
            matchError: null,
            profileRequired: false,
          }));
        })()
      : loadAllOpportunityPage(1, {
          search: submittedSearch,
          category,
          location: submittedLocation,
          closingFirst,
        }, Boolean(user));

    void withRequestTimeout(request)
      .then(async (response) => {
        if (!active) return;
        if (response.items.length > 0) {
          setItems(response.items);
          setTotal(response.total);
        } else {
          if (user) {
            setItems([]);
            setTotal(0);
            setRequestResult({
              key: requestKey,
              error: null,
              matchError: response.matchError,
              profileRequired: response.profileRequired,
            });
            return;
          }
          const { items: publishedItems } = await apiRequest<OpportunitiesResponse>(
            '/opportunities?page=1&pageSize=1',
          );
          const fallback = publishedItems.length > 0 ? [] : referenceOpportunities;
          if (!active) return;
          const filtered = filterReferenceOpportunities(fallback, {
            search: submittedSearch,
            category,
            location: submittedLocation,
          });
          setItems(filtered);
          setTotal(filtered.length);
        }
        setRequestResult({
          key: requestKey,
          error: null,
          matchError: response.matchError,
          profileRequired: response.profileRequired,
        });
      })
      .catch((requestError: unknown) => {
        if (!active) return;
        setRequestResult({
          key: requestKey,
          error: isUnauthorized(requestError)
            ? 'Sign in and complete your profile to view your best matches.'
            : isNotFound(requestError)
              ? 'Complete your profile to see personalized recommendations.'
              : requestError instanceof Error
              ? requestError.message
              : 'Unable to load opportunities.',
          profileRequired: isNotFound(requestError),
        });
      });

    return () => {
      active = false;
    };
  }, [
    category,
    closingFirst,
    recommended,
    requestKey,
    submittedLocation,
    submittedSearch,
    user,
  ]);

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

    void withRequestTimeout(
      authenticatedApiRequest<SavedResponse>('/saved-opportunities'),
    )
      .then(({ items: saved }) => {
        if (active) {
          setSavedOwnerId(user.id);
          setSavedIds(saved.map(({ opportunity }) => opportunity.id));
          setSavedLoadError(null);
        }
      })
      .catch((requestError: unknown) => {
        if (active) {
          setSavedOwnerId(user.id);
          setSavedIds([]);
          setSavedLoadError(
            requestError instanceof Error
              ? requestError.message
              : 'Saved opportunities could not be loaded.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [ownerId, reloadKey, user]);

  const retry = useCallback(() => {
    setReloadKey((value) => value + 1);
  }, []);

  async function loadMore() {
    if (recommended || isLoadingMore || items.length >= total) return;
    setIsLoadingMore(true);
    const nextPage = Math.floor(items.length / pageSize) + 1;
    try {
      const response = await loadAllOpportunityPage(nextPage, {
        search: submittedSearch,
        category,
        location: submittedLocation,
        closingFirst,
      }, Boolean(user));
      setItems((current) => {
        const existingIds = new Set(current.map(({ id }) => id));
        return [
          ...current,
          ...response.items.filter(({ id }) => !existingIds.has(id)),
        ];
      });
      setTotal(response.total);
      setRequestResult({
        key: requestKey,
        error: null,
        matchError: response.matchError,
        profileRequired: response.profileRequired,
      });
    } catch (requestError) {
      setRequestResult({
        key: requestKey,
        error: requestError instanceof Error
          ? requestError.message
          : 'Unable to load more opportunities.',
      });
    } finally {
      setIsLoadingMore(false);
    }
  }

  async function toggleSaved(opportunity: Opportunity) {
    if (opportunity.isSample) {
      setBusySaveId(opportunity.id);
      setSaveError(null);
      try {
        const ids = await toggleReferenceSavedId(ownerId, opportunity.id);
        setSampleSavedOwnerId(ownerId);
        setSampleSavedIds(ids);
      } catch (requestError) {
        setSaveError(
          requestError instanceof Error
            ? requestError.message
            : 'Unable to save this sample/reference listing.',
        );
      } finally {
        setBusySaveId(null);
      }
      return;
    }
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
      } else {
        await authenticatedApiRequest('/saved-opportunities', {
          method: 'POST',
          body: JSON.stringify({ opportunityId: opportunity.id }),
        });
        setSavedOwnerId(user.id);
        setSavedIds((current) => [...current, opportunity.id]);
      }
    } catch (requestError) {
      setSaveError(
        requestError instanceof Error ? requestError.message : 'Unable to update saved listing.',
      );
    } finally {
      setBusySaveId(null);
    }
  }

  function selectRecommended(value: boolean) {
    setRecommendedOverride(value);
    if (value) setClosingFirst(false);
  }

  function selectClosingFirst() {
    const next = !closingFirst;
    setClosingFirst(next);
    if (next) setRecommendedOverride(false);
  }

  function applySearch() {
    setSubmittedSearch(searchText.trim());
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>Explore opportunities</Text>
        <Text style={styles.subtitle}>Find the right next step for your future.</Text>

        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <SearchIcon />
            <TextInput
              accessibilityLabel="Search title, organisation, location or keyword"
              value={searchText}
              onChangeText={setSearchText}
              onSubmitEditing={applySearch}
              placeholder="Search opportunities"
              placeholderTextColor={AgriColors.muted}
              returnKeyType="search"
              style={styles.searchInput}
            />
            {searchText ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                onPress={() => {
                  setSearchText('');
                  setSubmittedSearch('');
                }}
                style={({ pressed }) => [styles.searchClear, pressed && styles.pressed]}>
                <Text style={styles.searchClearText}>×</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search opportunities"
            onPress={applySearch}
            style={({ pressed }) => [styles.searchAction, pressed && styles.pressed]}>
            <Text style={styles.searchActionText}>Search</Text>
          </Pressable>
        </View>

        <ScrollView
          horizontal
          style={styles.filtersScroll}
          contentContainerStyle={styles.filtersRow}
          showsHorizontalScrollIndicator={false}>
          <FilterChip
            label="Best Match"
            selected={recommended}
            onPress={() => selectRecommended(true)}
          />
          <FilterChip
            label="All Opportunities"
            selected={!recommended}
            onPress={() => selectRecommended(false)}
          />
          <FilterChip
            label={category ? formatCategoryLabel(category) : 'Opportunity Type'}
            selected={category !== null}
            onPress={() => setShowCategoryOptions(!showCategoryOptions)}
            chevron
          />
          <FilterChip
            label={submittedLocation || 'Location'}
            selected={Boolean(submittedLocation)}
            onPress={() => setShowLocationInput(!showLocationInput)}
            chevron
          />
          <FilterChip
            label="Closing Soon"
            selected={closingFirst}
            onPress={selectClosingFirst}
          />
        </ScrollView>

        {showCategoryOptions ? (
          <View style={styles.optionPanel}>
            <FilterChip
              label="All types"
              selected={category === null}
              onPress={() => {
                setCategory(null);
                setShowCategoryOptions(false);
              }}
            />
            {categories.map((item) => (
              <FilterChip
                key={item}
                label={formatCategoryLabel(item)}
                selected={category === item}
                onPress={() => {
                  setCategory(item);
                  setShowCategoryOptions(false);
                }}
              />
            ))}
          </View>
        ) : null}

        {showLocationInput ? (
          <View style={styles.locationPanel}>
            <TextInput
              accessibilityLabel="Filter by location"
              value={locationText}
              onChangeText={setLocationText}
              onSubmitEditing={() => setSubmittedLocation(locationText.trim())}
              placeholder="Enter a location"
              placeholderTextColor={AgriColors.muted}
              returnKeyType="done"
              style={styles.locationInput}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => setSubmittedLocation(locationText.trim())}
              style={({ pressed }) => [styles.applyButton, pressed && styles.pressed]}>
              <Text style={styles.applyButtonText}>Apply</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.resultsHeading}>
          <Text style={styles.resultsTitle}>
            {recommended ? 'Best matches' : 'All opportunities'}
          </Text>
          <Text style={styles.resultsCount}>
            {isLoading
              ? 'Loading opportunities…'
              : error
                ? 'Opportunities'
                : `${total} ${total === 1 ? 'result' : 'results'}`}
          </Text>
        </View>
        {matchError && !error ? (
          <View style={styles.feedbackCard}>
            <Text style={styles.feedbackText}>{matchError}</Text>
            {requestResult?.profileRequired ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/profile-setup')}
                style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}>
                <Text style={styles.retryText}>Complete profile</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {user && savedLoadError ? (
          <Text accessibilityLiveRegion="polite" style={styles.saveError}>
            Saved status could not be loaded: {savedLoadError}
          </Text>
        ) : null}

        {error ? (
          <View style={styles.feedbackCard}>
            <Text style={styles.feedbackTitle}>
              {error.startsWith('Sign in and complete')
                ? 'Personalized matches require a profile'
                : 'Unable to load opportunities'}
            </Text>
            <Text style={styles.feedbackText}>{error}</Text>
            {requestResult?.profileRequired ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/profile-setup')}
                style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}>
                <Text style={styles.retryText}>Complete profile</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={retry}
              style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : isLoading ? (
          <View style={styles.feedbackCard}>
            <ActivityIndicator color={AgriColors.forest} />
          </View>
        ) : items.length === 0 ? (
          <View style={styles.feedbackCard}>
            <Text style={styles.feedbackTitle}>No matching opportunities</Text>
            <Text style={styles.feedbackText}>
              {user
                ? recommended
                  ? 'No published opportunities match your profile yet. Browse all opportunities or update your profile.'
                  : 'No published opportunities match these filters yet. Try another category or check back later.'
                : 'No published opportunities are available. Clearly labeled sample/reference listings are shown for demonstration.'}
            </Text>
          </View>
        ) : (
          <>
            {items.map((opportunity) => (
              <ExploreOpportunityCard
                key={opportunity.id}
                opportunity={opportunity}
                saved={savedSet.has(opportunity.id)}
                isSaving={busySaveId === opportunity.id}
                onSave={() => void toggleSaved(opportunity)}
                onOpen={() => router.push({
                  pathname: '/opportunity/[id]',
                  params: { id: opportunity.id },
                })}
              />
            ))}
            {items.length < total && !recommended ? (
              <Pressable
                accessibilityRole="button"
                disabled={isLoadingMore}
                onPress={() => void loadMore()}
                style={({ pressed }) => [styles.loadMoreButton, pressed && styles.pressed]}>
                {isLoadingMore ? (
                  <ActivityIndicator color={AgriColors.forest} />
                ) : (
                  <Text style={styles.loadMoreText}>Load more opportunities</Text>
                )}
              </Pressable>
            ) : null}
          </>
        )}
        {saveError ? (
          <Text accessibilityLiveRegion="polite" style={styles.saveError}>{saveError}</Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function FilterChip({
  label,
  selected,
  onPress,
  chevron = false,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  chevron?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.filterChip,
        selected && styles.filterChipSelected,
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.filterChipText, selected && styles.filterChipTextSelected]}>
        {label}
      </Text>
      {chevron ? <Text style={[styles.filterChevron, selected && styles.filterChipTextSelected]}>⌄</Text> : null}
    </Pressable>
  );
}

function ExploreOpportunityCard({
  opportunity,
  saved,
  isSaving,
  onSave,
  onOpen,
}: {
  opportunity: DisplayOpportunity;
  saved: boolean;
  isSaving: boolean;
  onSave: () => void;
  onOpen: () => void;
}) {
  const iconStyle = opportunity.category === 'Bursary'
    ? styles.bursaryIcon
    : opportunity.category === 'Internship'
      ? styles.internshipIcon
      : opportunity.category === 'Learnership'
        ? styles.learnershipIcon
        : styles.programmeIcon;

  return (
    <View style={styles.opportunityCard}>
      <View style={styles.cardHeader}>
        <View style={[styles.categoryIcon, iconStyle]}>
          {opportunity.category === 'Bursary' ? <GraduationIcon /> : <BriefcaseIcon />}
        </View>
        <Text style={styles.opportunityCategory}>{formatCategoryLabel(opportunity.category)}</Text>
        {opportunity.matchScore !== undefined ? (
          <Text style={styles.matchScore}>{opportunity.matchScore}% match</Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={saved ? 'Remove saved opportunity' : 'Save opportunity'}
          accessibilityState={{ checked: saved, disabled: isSaving }}
          disabled={isSaving}
          onPress={onSave}
          style={({ pressed }) => [
            styles.saveButton,
            saved && styles.saveButtonSelected,
            pressed && styles.pressed,
          ]}>
          {isSaving ? <ActivityIndicator size="small" color={AgriColors.success} /> :
            <View style={[styles.bookmark, saved && styles.bookmarkSelected]} />}
        </Pressable>
      </View>

      <Pressable
        accessibilityRole="button"
        onPress={onOpen}
        style={({ pressed }) => [styles.cardDetails, pressed && styles.pressed]}>
        <View style={styles.cardCopy}>
          {opportunity.isSample ? (
            <Text style={styles.sampleLabel}>SAMPLE / REFERENCE LISTING</Text>
          ) : null}
          <Text numberOfLines={2} style={styles.opportunityTitle}>{opportunity.title}</Text>
          <Text numberOfLines={1} style={styles.opportunityOrganisation}>
            {opportunity.organisation}
          </Text>
          <Text numberOfLines={1} style={styles.opportunityLocation}>
            {opportunity.location}
          </Text>
          <Text numberOfLines={3} style={styles.opportunityDescription}>
            {opportunity.description ?? 'Discover this opportunity and learn more about the role.'}
          </Text>
        </View>
      </Pressable>

      {opportunity.matchScore !== undefined ? (
        <>
          <Text style={styles.matchReason}>
            {opportunity.matchReasons?.length
              ? opportunity.matchReasons.join(' ')
              : 'No profile criteria matched this opportunity.'}
          </Text>
          <MatchEligibilityDisclaimer />
        </>
      ) : null}
      {opportunity.isSample && !opportunity.matchReasons?.length ? (
        <Text style={styles.matchReason}>Sample/reference listing; not a verified vacancy.</Text>
      ) : null}

      <View style={styles.cardFooter}>
        <View style={styles.closingDate}>
          <CalendarIcon />
          <Text style={styles.closingText}>
            Closing date:
            {' '}{formatClosingDate(opportunity.closingDate)}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={onOpen}
          style={({ pressed }) => [styles.viewButton, pressed && styles.pressed]}>
          <Text style={styles.viewButtonText}>View details</Text>
        </Pressable>
      </View>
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
      <View style={styles.briefcaseBody}>
        <View style={styles.briefcaseDivider} />
      </View>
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

function SearchIcon() {
  return (
    <View style={styles.searchIcon}>
      <View style={styles.searchLens} />
      <View style={styles.searchHandle} />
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
  content: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 92,
  },
  title: {
    color: AgriColors.text,
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '700',
  },
  subtitle: {
    marginTop: 2,
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 14,
  },
  searchRow: {
    marginTop: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  searchBox: {
    flex: 1,
    height: 42,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    backgroundColor: AgriColors.paper,
  },
  searchIcon: {
    width: 15,
    height: 16,
    marginRight: 7,
    justifyContent: 'center',
  },
  searchLens: {
    width: 8,
    height: 8,
    marginLeft: 1,
    borderWidth: 1.2,
    borderColor: AgriColors.muted,
    borderRadius: 5,
  },
  searchHandle: {
    position: 'absolute',
    top: 10,
    left: 9,
    width: 5,
    height: 1.2,
    backgroundColor: AgriColors.muted,
    transform: [{ rotate: '45deg' }],
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 8,
    color: AgriColors.text,
    fontSize: 9,
  },
  searchAction: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: AgriColors.forest,
  },
  searchActionText: {
    color: AgriColors.paper,
    fontSize: 9,
    fontWeight: '700',
  },
  searchClear: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchClearText: {
    color: AgriColors.muted,
    fontSize: 20,
    lineHeight: 22,
  },
  filtersScroll: {
    marginHorizontal: -20,
    marginTop: 9,
    flexGrow: 0,
  },
  filtersRow: {
    paddingHorizontal: 20,
    paddingVertical: 1,
    alignItems: 'center',
    gap: 5,
  },
  filterChip: {
    minHeight: 32,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: '#DCE7DB',
    borderRadius: 12,
    backgroundColor: '#F5F8F4',
  },
  filterChipSelected: {
    borderColor: '#B8D6A8',
    backgroundColor: '#EAF4E5',
  },
  filterChipText: {
    color: '#586A62',
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
  },
  filterChipTextSelected: {
    color: AgriColors.forest,
    fontWeight: '700',
  },
  filterChevron: {
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 12,
  },
  optionPanel: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    backgroundColor: AgriColors.paper,
  },
  locationPanel: {
    marginTop: 8,
    flexDirection: 'row',
    gap: 7,
  },
  locationInput: {
    flex: 1,
    minHeight: 36,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 8,
    backgroundColor: AgriColors.paper,
    color: AgriColors.text,
    fontSize: 10,
  },
  applyButton: {
    minWidth: 54,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: AgriColors.forest,
  },
  applyButtonText: {
    color: AgriColors.paper,
    fontSize: 10,
    fontWeight: '700',
  },
  resultsHeading: {
    marginTop: 18,
    marginBottom: 10,
    gap: 4,
  },
  resultsTitle: {
    color: AgriColors.text,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '700',
  },
  resultsCount: {
    color: AgriColors.muted,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  opportunityCard: {
    marginTop: 12,
    padding: 18,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E7DF',
    backgroundColor: AgriColors.paper,
    shadowColor: '#0F2D22',
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 8 },
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  cardDetails: {
    flex: 1,
    minWidth: 0,
  },
  categoryIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bursaryIcon: {
    backgroundColor: '#E1F0DE',
  },
  internshipIcon: {
    backgroundColor: '#FFF0D0',
  },
  learnershipIcon: {
    backgroundColor: '#DFEDF1',
  },
  programmeIcon: {
    backgroundColor: '#F5E7DC',
  },
  cardCopy: {
    minWidth: 0,
  },
  opportunityCategory: {
    flex: 1,
    color: AgriColors.success,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  matchScore: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#E8F1DB',
    color: AgriColors.forest,
    fontSize: 11,
    fontWeight: '700',
  },
  sampleLabel: {
    marginTop: 3,
    color: '#93652D',
    fontSize: 6,
    lineHeight: 8,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  opportunityTitle: {
    color: AgriColors.text,
    fontSize: 19,
    lineHeight: 27,
    fontWeight: '700',
  },
  opportunityOrganisation: {
    marginTop: 4,
    color: '#485C52',
    fontSize: 13,
    lineHeight: 18,
  },
  opportunityLocation: {
    marginTop: 7,
    color: AgriColors.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  opportunityDescription: {
    marginTop: 10,
    color: '#5A675F',
    fontSize: 13,
    lineHeight: 20,
  },
  saveButton: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F0F4EE',
    marginLeft: 'auto',
  },
  saveButtonSelected: {
    backgroundColor: '#E8F1DB',
  },
  bookmark: {
    width: 12,
    height: 16,
    borderWidth: 1.3,
    borderColor: '#5E6F66',
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    backgroundColor: 'transparent',
  },
  bookmarkSelected: {
    borderColor: AgriColors.success,
    backgroundColor: '#CDE5B3',
  },
  matchReason: {
    marginTop: 10,
    color: AgriColors.success,
    fontSize: 11,
    lineHeight: 16,
  },
  cardFooter: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E2E7DF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  closingDate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  calendarIcon: {
    width: 11,
    height: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calendarHead: {
    width: 7,
    height: 2,
    backgroundColor: '#B77C1C',
    position: 'absolute',
    top: 0,
  },
  calendarBody: {
    width: 9,
    height: 7,
    borderWidth: 1,
    borderColor: '#B77C1C',
    borderTopWidth: 0.6,
    borderRadius: 2,
    position: 'absolute',
    bottom: 1,
  },
  closingText: {
    color: '#7E5C2A',
    fontSize: 12,
    fontWeight: '600',
  },
  viewButton: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: AgriColors.forest,
    minWidth: 122,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewButtonText: {
    color: AgriColors.paper,
    fontSize: 12,
    fontWeight: '700',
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
  feedbackCard: {
    minHeight: 100,
    marginTop: 8,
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
  retryButton: {
    marginTop: 3,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: AgriColors.forest,
  },
  retryText: {
    color: AgriColors.paper,
    fontSize: 10,
    fontWeight: '700',
  },
  loadMoreButton: {
    minHeight: 40,
    marginTop: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    backgroundColor: AgriColors.paper,
  },
  loadMoreText: {
    color: AgriColors.success,
    fontSize: 10,
    fontWeight: '700',
  },
  saveError: {
    marginTop: 8,
    color: '#A33B32',
    fontSize: 10,
  },
  pressed: {
    opacity: 0.78,
  },
});
