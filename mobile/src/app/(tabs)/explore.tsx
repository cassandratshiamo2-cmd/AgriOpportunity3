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
import type { Opportunity } from '@/components/opportunity-card';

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

type Category = (typeof categories)[number];
type DisplayOpportunity = Opportunity & { matchReasons?: string[] };
type OpportunitiesResponse = {
  items: Opportunity[];
  total: number;
  page: number;
  pageSize: number;
};
type RecommendedResponse = {
  items: { opportunity: Opportunity; matchReasons: string[] }[];
};
type SavedResponse = {
  items: { opportunity: Opportunity }[];
};

function isCategory(value: string | undefined): value is Category {
  return categories.some((category) => category === value);
}

function isUnauthorized(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error &&
    error.status === 401;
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
  const { user } = useAuth();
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
  const [showFilters, setShowFilters] = useState(false);
  const [showCategoryOptions, setShowCategoryOptions] = useState(false);
  const [showLocationInput, setShowLocationInput] = useState(false);
  const [items, setItems] = useState<DisplayOpportunity[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [requestResult, setRequestResult] = useState<{
    key: string;
    error: string | null;
  } | null>(null);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [savedOwnerId, setSavedOwnerId] = useState<string | null>(null);
  const [savedLoadError, setSavedLoadError] = useState<string | null>(null);
  const [busySaveId, setBusySaveId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const savedSet = useMemo(
    () => new Set(user && savedOwnerId === user.id ? savedIds : []),
    [savedIds, savedOwnerId, user],
  );
  const requestKey = [
    category ?? '',
    closingFirst,
    recommended,
    reloadKey,
    submittedLocation,
    submittedSearch,
  ].join('|');
  const isLoading = requestResult?.key !== requestKey;
  const error = isLoading ? null : requestResult?.error ?? null;

  useEffect(() => {
    let active = true;

    const request: Promise<{ items: DisplayOpportunity[]; total: number }> = recommended
      ? authenticatedApiRequest<RecommendedResponse>('/opportunities/recommended').then(
          ({ items: recommendedItems }) => {
            const search = submittedSearch.trim().toLocaleLowerCase();
            const location = submittedLocation.trim().toLocaleLowerCase();
            const matching = recommendedItems
              .map(({ opportunity, matchReasons }) => ({ ...opportunity, matchReasons }))
              .filter((opportunity) =>
                (!category || opportunity.category === category) &&
                (!search ||
                  opportunity.title.toLocaleLowerCase().includes(search) ||
                  opportunity.organisation.toLocaleLowerCase().includes(search)) &&
                (!location || opportunity.location.toLocaleLowerCase().includes(location)),
              );
            return { items: matching, total: matching.length };
          },
        )
      : (() => {
          const query = new URLSearchParams({
            page: '1',
            pageSize: String(pageSize),
          });
          if (submittedSearch.trim()) query.set('search', submittedSearch.trim());
          if (category) query.set('category', category);
          if (submittedLocation.trim()) query.set('location', submittedLocation.trim());
          if (closingFirst) query.set('sort', 'closingDate');
          return apiRequest<OpportunitiesResponse>(
            `/opportunities?${query.toString()}`,
          ).then(({ items, total: resultTotal }) => ({ items, total: resultTotal }));
        })();

    void withRequestTimeout(request)
      .then((response) => {
        if (!active) return;
        setItems(response.items);
        setTotal(response.total);
        setRequestResult({ key: requestKey, error: null });
      })
      .catch((requestError: unknown) => {
        if (!active) return;
        setRequestResult({
          key: requestKey,
          error: isUnauthorized(requestError)
            ? 'Sign in and complete your profile to view your best matches.'
            : requestError instanceof Error
              ? requestError.message
              : 'Unable to load opportunities.',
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
  ]);

  useEffect(() => {
    let active = true;
    if (!user) return;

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
  }, [reloadKey, user]);

  const retry = useCallback(() => {
    setReloadKey((value) => value + 1);
  }, []);

  async function loadMore() {
    if (recommended || isLoadingMore || items.length >= total) return;
    setIsLoadingMore(true);
    const nextPage = Math.floor(items.length / pageSize) + 1;
    const query = new URLSearchParams({
      page: String(nextPage),
      pageSize: String(pageSize),
    });
    if (submittedSearch.trim()) query.set('search', submittedSearch.trim());
    if (category) query.set('category', category);
    if (submittedLocation.trim()) query.set('location', submittedLocation.trim());
    if (closingFirst) query.set('sort', 'closingDate');

    try {
      const response = await withRequestTimeout(
        apiRequest<OpportunitiesResponse>(`/opportunities?${query.toString()}`),
      );
      setItems((current) => [...current, ...response.items]);
      setTotal(response.total);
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

  function applySearch() {
    setSubmittedSearch(searchText.trim());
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

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>Explore</Text>
        <Text style={styles.subtitle}>Find your next opportunity</Text>

        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <SearchIcon />
            <TextInput
              accessibilityLabel="Search title, organisation or keyword"
              value={searchText}
              onChangeText={setSearchText}
              onSubmitEditing={applySearch}
              placeholder="Title, organisation or keyword"
              placeholderTextColor={AgriColors.muted}
              returnKeyType="search"
              style={styles.searchInput}
            />
            {searchText ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Search"
                onPress={applySearch}
                style={({ pressed }) => [styles.searchAction, pressed && styles.pressed]}>
                <Text style={styles.searchActionText}>Go</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={showFilters ? 'Hide filters' : 'Show filters'}
            accessibilityState={{ expanded: showFilters }}
            onPress={() => setShowFilters(!showFilters)}
            style={({ pressed }) => [
              styles.filterButton,
              showFilters && styles.filterButtonSelected,
              pressed && styles.pressed,
            ]}>
            <FilterIcon />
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
            onPress={() => selectRecommended(!recommended)}
          />
          <FilterChip
            label={category ?? 'Opportunity Type'}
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

        {showFilters ? (
          <View style={styles.filterPanel}>
            <Text style={styles.filterPanelTitle}>Filter opportunities</Text>
            <Text style={styles.filterPanelDescription}>
              Refine results by opportunity type or preferred location.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setCategory(null);
                setSubmittedLocation('');
                setLocationText('');
                setClosingFirst(false);
                setRecommendedOverride(false);
              }}
              style={({ pressed }) => [styles.clearFilters, pressed && styles.pressed]}>
              <Text style={styles.clearFiltersText}>Clear filters</Text>
            </Pressable>
          </View>
        ) : null}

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
                label={item}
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
          <Text style={styles.resultsCount}>
            {isLoading
              ? 'Loading opportunities…'
              : error
                ? 'Opportunities'
                : `${total} ${total === 1 ? 'opportunity' : 'opportunities'}`}
          </Text>
          <Text style={styles.sortedBy}>
            Sorted by {recommended ? 'Best Match' : closingFirst ? 'Closing Soon' : 'Closing Date'}
          </Text>
        </View>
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
              Try changing your search or filters. Only published database listings are shown.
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
      <View style={styles.cardMain}>
        <Pressable
          accessibilityRole="button"
          onPress={onOpen}
          style={({ pressed }) => [styles.cardDetails, pressed && styles.pressed]}>
          <View style={[styles.categoryIcon, iconStyle]}>
            {opportunity.category === 'Bursary' ? <GraduationIcon /> : <BriefcaseIcon />}
          </View>
          <View style={styles.cardCopy}>
            <Text style={styles.opportunityCategory}>{opportunity.category.toUpperCase()}</Text>
            <Text numberOfLines={2} style={styles.opportunityTitle}>{opportunity.title}</Text>
            <Text numberOfLines={1} style={styles.opportunityOrganisation}>
              {opportunity.organisation}
            </Text>
          </View>
        </Pressable>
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
      {opportunity.matchReasons?.length ? (
        <Text numberOfLines={1} style={styles.matchReason}>
          {opportunity.matchReasons[0]}
        </Text>
      ) : null}
      <View style={styles.cardFooter}>
        <View style={styles.closingDate}>
          <CalendarIcon />
          <Text style={styles.closingText}>Closes {formatClosingDate(opportunity.closingDate)}</Text>
        </View>
        {opportunity.matchReasons?.length ? (
          <Text style={styles.matchLabel}>Profile match</Text>
        ) : null}
      </View>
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

function FilterIcon() {
  return (
    <View style={styles.filterIcon}>
      <View style={styles.filterLineTop} />
      <View style={styles.filterLineMiddle} />
      <View style={styles.filterLineBottom} />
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
    maxWidth: 430,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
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
  filterButton: {
    width: 42,
    height: 42,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.paper,
  },
  filterButtonSelected: {
    borderColor: AgriColors.success,
    backgroundColor: '#EFF5E9',
  },
  filterIcon: {
    width: 16,
    height: 15,
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  filterLineTop: {
    width: 13,
    height: 1,
    alignSelf: 'center',
    backgroundColor: AgriColors.success,
  },
  filterLineMiddle: {
    width: 9,
    height: 1,
    alignSelf: 'center',
    backgroundColor: AgriColors.success,
  },
  filterLineBottom: {
    width: 5,
    height: 1,
    alignSelf: 'center',
    backgroundColor: AgriColors.success,
  },
  filtersScroll: {
    marginHorizontal: -16,
    marginTop: 9,
    flexGrow: 0,
  },
  filtersRow: {
    paddingHorizontal: 16,
    paddingVertical: 1,
    alignItems: 'center',
    gap: 5,
  },
  filterChip: {
    minHeight: 24,
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 14,
    backgroundColor: AgriColors.paper,
  },
  filterChipSelected: {
    borderColor: '#C6DDB0',
    backgroundColor: '#EEF5E6',
  },
  filterChipText: {
    color: AgriColors.muted,
    fontSize: 8,
    fontWeight: '500',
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
  filterPanel: {
    marginTop: 8,
    padding: 11,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    backgroundColor: AgriColors.paper,
  },
  filterPanelTitle: {
    color: AgriColors.text,
    fontSize: 11,
    fontWeight: '700',
  },
  filterPanelDescription: {
    marginTop: 3,
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 13,
  },
  clearFilters: {
    alignSelf: 'flex-start',
    marginTop: 5,
    paddingVertical: 4,
  },
  clearFiltersText: {
    color: AgriColors.success,
    fontSize: 9,
    fontWeight: '700',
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
    minHeight: 37,
    marginHorizontal: -16,
    marginTop: 8,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F1F4EE',
  },
  resultsCount: {
    color: AgriColors.text,
    fontSize: 9,
    fontWeight: '700',
  },
  sortedBy: {
    color: AgriColors.muted,
    fontSize: 8,
  },
  opportunityCard: {
    minHeight: 86,
    marginTop: 8,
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
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  cardDetails: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  categoryIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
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
    flex: 1,
    minWidth: 0,
  },
  opportunityCategory: {
    color: AgriColors.success,
    fontSize: 7,
    lineHeight: 9,
    fontWeight: '700',
    letterSpacing: 0.65,
  },
  opportunityTitle: {
    marginTop: 2,
    color: AgriColors.text,
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '700',
  },
  opportunityOrganisation: {
    marginTop: 2,
    color: AgriColors.muted,
    fontSize: 8,
    lineHeight: 11,
  },
  saveButton: {
    width: 27,
    height: 27,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F2F5F0',
  },
  saveButtonSelected: {
    backgroundColor: '#E8F1DB',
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
    borderColor: AgriColors.success,
    backgroundColor: '#CDE5B3',
  },
  matchReason: {
    marginTop: 3,
    marginLeft: 42,
    color: AgriColors.success,
    fontSize: 8,
    lineHeight: 11,
  },
  cardFooter: {
    minHeight: 25,
    marginTop: 5,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: AgriColors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  closingDate: {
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
    backgroundColor: '#BA7A1E',
  },
  calendarBody: {
    width: 8,
    height: 6,
    borderWidth: 1,
    borderColor: '#BA7A1E',
    borderTopWidth: 0.6,
    borderRadius: 1,
  },
  closingText: {
    color: '#9C671D',
    fontSize: 8,
    fontWeight: '600',
  },
  matchLabel: {
    color: AgriColors.success,
    fontSize: 7,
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
