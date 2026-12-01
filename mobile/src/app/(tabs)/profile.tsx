import { useRouter, type Href } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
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
import {
  MatchDisclaimer,
  OpportunityCard,
  type Opportunity,
} from '@/components/opportunity-card';
import { useAuth } from '@/services/auth-context';
import { authenticatedApiRequest } from '@/services/api';
import {
  agriculturalInterestOptions,
  getYearOfStudyOption,
  opportunityCategoryOptions,
  parseOptionalYear,
  parseYearOfStudyOption,
  provinceOptions,
  skillOptions,
  splitProfileSelections,
} from '@/services/profile-customization';
import { getProfileSectionPath } from '@/services/profile-section-editing';
import { YearOfStudySelect } from '@/components/year-of-study-select';

type Profile = {
  fullName: string;
  educationLevel: string | null;
  qualification: string | null;
  institution: string | null;
  fieldOfStudy: string | null;
  studyStatus: string | null;
  yearOfStudy: number | null;
  expectedGraduationYear: number | null;
  interests: string[];
  opportunityCategories: string[];
  skills: string[];
  location: string | null;
  preferredProvinces: string[];
  careerGoals: string | null;
  deadlineAlertsEnabled: boolean;
  matchNotificationsEnabled: boolean;
};
type ProfileResponse = { profile: Profile; completion: number };
type RecommendationResponse = {
  items: { opportunity: Opportunity; matchScore: number; matchReasons: string[] }[];
};
type ProfileRequest =
  | { ownerId: string; status: 'ready'; profile: Profile; completion: number }
  | { ownerId: string; status: 'missing' }
  | { ownerId: string; status: 'error'; error: string };
type ProfileDraft = {
  fullName: string;
  educationLevel: string;
  qualification: string;
  institution: string;
  fieldOfStudy: string;
  studyStatus: string;
  yearOfStudy: string;
  expectedGraduationYear: string;
  interests: string[];
  opportunityCategories: string[];
  skills: string[];
  location: string;
  preferredProvinces: string[];
  careerGoals: string;
  deadlineAlertsEnabled: boolean;
  matchNotificationsEnabled: boolean;
};
type RecommendationState = 'idle' | 'loading' | 'ready' | 'error';

function isApiError(error: unknown, status: number): boolean {
  return typeof error === 'object' && error !== null && 'status' in error &&
    error.status === status;
}

function toDraft(profile: Profile): ProfileDraft {
  const selections = splitProfileSelections(
    profile.interests,
    profile.opportunityCategories,
    profile.preferredProvinces,
  );
  return {
    fullName: profile.fullName,
    educationLevel: profile.educationLevel ?? '',
    qualification: profile.qualification ?? '',
    institution: profile.institution ?? '',
    fieldOfStudy: profile.fieldOfStudy ?? '',
    studyStatus: profile.studyStatus ?? '',
    yearOfStudy: getYearOfStudyOption(profile.yearOfStudy),
    expectedGraduationYear: profile.expectedGraduationYear?.toString() ?? '',
    interests: selections.interests,
    opportunityCategories: selections.opportunityCategories,
    skills: profile.skills,
    location: profile.location ?? '',
    preferredProvinces: selections.preferredProvinces,
    careerGoals: profile.careerGoals ?? '',
    deadlineAlertsEnabled: profile.deadlineAlertsEnabled,
    matchNotificationsEnabled: profile.matchNotificationsEnabled,
  };
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '•';
}

function listSummary(values: string[], empty: string): string {
  return values.length > 0 ? values.join(', ') : empty;
}

export default function ProfileScreen() {
  const router = useRouter();
  const {
    user,
    isLoading: isAuthLoading,
    signOut,
    profileRevision,
    profileUpdated,
  } = useAuth();
  const [profileRequest, setProfileRequest] = useState<ProfileRequest | null>(null);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isPrivacyExpanded, setIsPrivacyExpanded] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [customSkill, setCustomSkill] = useState('');
  const [customInterest, setCustomInterest] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [recommendations, setRecommendations] = useState<
    RecommendationResponse['items']
  >([]);
  const [recommendationState, setRecommendationState] =
    useState<RecommendationState>('idle');
  const [recommendationOwnerId, setRecommendationOwnerId] = useState<string | null>(null);
  const [recommendationRevision, setRecommendationRevision] = useState<number | null>(null);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [recommendationReloadKey, setRecommendationReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    if (isAuthLoading || !user) return () => { active = false; };
    void authenticatedApiRequest<ProfileResponse>('/profile')
      .then(({ profile: loadedProfile, completion: loadedCompletion }) => {
        if (!active) return;
        setProfileRequest({
          ownerId: user.id,
          status: 'ready',
          profile: loadedProfile,
          completion: loadedCompletion,
        });
        setDraft(toDraft(loadedProfile));
        setIsEditing(false);
      })
      .catch((requestError: unknown) => {
        if (!active) return;
        if (isApiError(requestError, 404)) {
          setProfileRequest({ ownerId: user.id, status: 'missing' });
          return;
        }
        setProfileRequest({
          ownerId: user.id,
          status: 'error',
          error: requestError instanceof Error
            ? requestError.message
            : 'Unable to load your profile.',
        });
      });

    return () => {
      active = false;
    };
  }, [isAuthLoading, profileRevision, reloadKey, user]);

  useEffect(() => {
    let active = true;
    if (
      isAuthLoading ||
      !user ||
      profileRequest?.ownerId !== user.id ||
      profileRequest.status !== 'ready'
    ) return () => { active = false; };

    void authenticatedApiRequest<RecommendationResponse>('/opportunities/recommended')
      .then((response) => {
        if (!active) return;
        const items = response.items;
        setRecommendations(items);
        setRecommendationState('ready');
        setRecommendationOwnerId(user.id);
        setRecommendationRevision(profileRevision);
      })
      .catch((requestError: unknown) => {
        if (!active) return;
        if (isApiError(requestError, 404)) {
          setRecommendations([]);
          setRecommendationState('ready');
          setRecommendationOwnerId(user.id);
          setRecommendationRevision(profileRevision);
          return;
        }
        setRecommendationError(
          requestError instanceof Error
            ? requestError.message
            : 'Recommendations could not be loaded.',
        );
        setRecommendationState('error');
        setRecommendationOwnerId(user.id);
        setRecommendationRevision(profileRevision);
      });

    return () => {
      active = false;
    };
  }, [isAuthLoading, profileRequest, profileRevision, recommendationReloadKey, user]);

  const currentRequest = user && profileRequest?.ownerId === user.id ? profileRequest : null;
  const profile = currentRequest?.status === 'ready' ? currentRequest.profile : null;
  const completion = currentRequest?.status === 'ready' ? currentRequest.completion : 0;
  const selections = profile
    ? splitProfileSelections(
        profile.interests,
        profile.opportunityCategories,
        profile.preferredProvinces,
      )
    : null;
  const currentRecommendationState: RecommendationState = !user
    ? 'idle'
    : recommendationOwnerId !== user.id || recommendationRevision !== profileRevision
      ? 'loading'
      : recommendationState;
  const loadError = currentRequest?.status === 'error' ? currentRequest.error : null;
  const isLoading = isAuthLoading || Boolean(user && !currentRequest);
  const name = profile?.fullName.trim() || '';
  const educationSummary = useMemo(() => {
    if (!profile) return '';
    return [
      profile.educationLevel,
      profile.qualification,
      profile.institution,
      profile.fieldOfStudy,
      profile.studyStatus,
      profile.yearOfStudy ? `Year ${profile.yearOfStudy}` : null,
      profile.expectedGraduationYear
        ? `Graduates ${profile.expectedGraduationYear}`
        : null,
    ].filter(Boolean).join(' · ');
  }, [profile]);

  function updateDraft(
    key: keyof ProfileDraft,
    value: string | string[] | boolean,
  ) {
    setDraft((current) => current ? { ...current, [key]: value } : current);
  }

  function toggleDraftValue(key: 'interests' | 'opportunityCategories' | 'skills' | 'preferredProvinces', value: string) {
    setDraft((current) => {
      if (!current) return current;
      const values = current[key];
      return {
        ...current,
        [key]: values.includes(value)
          ? values.filter((item) => item !== value)
          : [...values, value],
      };
    });
  }

  function addDraftValue(key: 'interests' | 'skills', value: string) {
    const trimmed = value.trim();
    if (!trimmed) return;
    setDraft((current) => {
      if (!current) return current;
      const values = current[key];
      if (values.some((item) => item.toLocaleLowerCase() === trimmed.toLocaleLowerCase())) {
        return current;
      }
      return { ...current, [key]: [...values, trimmed] };
    });
    if (key === 'skills') setCustomSkill('');
    else setCustomInterest('');
  }

  function cancelEdit() {
    if (profile) setDraft(toDraft(profile));
    setIsEditing(false);
    setActionError(null);
  }

  async function saveProfile() {
    if (!draft || isSaving) return;
    if (draft.fullName.trim().length < 2) {
      setActionError('Enter your full name (at least 2 characters).');
      return;
    }
    const existingYearOfStudy = profileRequest?.status === 'ready'
      ? profileRequest.profile.yearOfStudy
      : null;
    const yearOfStudy = parseYearOfStudyOption(
      draft.yearOfStudy,
      existingYearOfStudy,
    );
    const expectedGraduationYear = parseOptionalYear(
      draft.expectedGraduationYear,
      1900,
      2200,
    );
    if (!yearOfStudy.valid || !expectedGraduationYear.valid) {
      setActionError('Choose a valid year of study and enter a valid expected graduation year.');
      return;
    }

    setIsSaving(true);
    setActionError(null);
    try {
      const result = await authenticatedApiRequest<ProfileResponse>('/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: draft.fullName.trim(),
          educationLevel: draft.educationLevel.trim() || null,
          qualification: draft.qualification.trim() || null,
          institution: draft.institution.trim() || null,
          fieldOfStudy: draft.fieldOfStudy.trim() || null,
          studyStatus: draft.studyStatus.trim() || null,
          yearOfStudy: yearOfStudy.value,
          expectedGraduationYear: expectedGraduationYear.value,
          interests: draft.interests,
          opportunityCategories: draft.opportunityCategories,
          skills: draft.skills,
          location: draft.location.trim() || null,
          preferredProvinces: draft.preferredProvinces,
          careerGoals: draft.careerGoals.trim() || null,
          deadlineAlertsEnabled: draft.deadlineAlertsEnabled,
          matchNotificationsEnabled: draft.matchNotificationsEnabled,
        }),
      });
      profileUpdated();
      if (!user) return;
      setProfileRequest({
        ownerId: user.id,
        status: 'ready',
        profile: result.profile,
        completion: result.completion,
      });
      setDraft(toDraft(result.profile));
      setIsEditing(false);
    } catch (saveError) {
      setActionError(saveError instanceof Error ? saveError.message : 'Unable to save your profile.');
    } finally {
      setIsSaving(false);
    }
  }

  async function logOut() {
    if (isSigningOut) return;
    setIsSigningOut(true);
    setActionError(null);
    try {
      await signOut();
      router.replace('/login');
    } catch (signOutError) {
      setActionError(
        signOutError instanceof Error ? signOutError.message : 'Unable to complete sign out.',
      );
    } finally {
      setIsSigningOut(false);
    }
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.screen}>
        <View style={styles.header}>
          <View style={styles.headingCopy}>
            <Text style={styles.title}>Your profile</Text>
            <Text style={styles.subtitle}>Your agricultural journey, all in one place.</Text>
          </View>
          {profile ? (
            <View style={styles.headerActions}>
              {isEditing ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={isSaving}
                  onPress={cancelEdit}
                  style={({ pressed }) => [styles.cancelButton, pressed && styles.pressed]}>
                  <Text style={styles.cancelText}>Cancel</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                disabled={isSaving}
                onPress={() => {
                  if (isEditing) void saveProfile();
                  else {
                    setDraft(toDraft(profile));
                    setIsEditing(true);
                  }
                }}
                style={({ pressed }) => [
                  styles.editButton,
                  isEditing && styles.saveButton,
                  pressed && styles.pressed,
                ]}>
                {isSaving ? (
                  <ActivityIndicator size="small" color={isEditing ? AgriColors.paper : AgriColors.success} />
                ) : (
                  <Text style={[styles.editText, isEditing && styles.saveText]}>
                    {isEditing
                      ? 'Save changes'
                      : completion === 0
                        ? 'Set up profile'
                        : 'Edit profile'}
                  </Text>
                )}
              </Pressable>
            </View>
          ) : null}
        </View>

        {isAuthLoading || isLoading ? (
          <View style={styles.centeredState}>
            <ActivityIndicator color={AgriColors.success} />
            <Text style={styles.stateText}>Loading your profile…</Text>
          </View>
        ) : !user ? (
          <View style={styles.centeredState}>
            <View style={styles.iconTile}><PersonIcon /></View>
            <Text style={styles.stateTitle}>Sign in to view your profile</Text>
            <Text style={styles.stateDescription}>
              Your profile details are saved to your account.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/login')}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Log in</Text>
            </Pressable>
          </View>
        ) : loadError && !profile ? (
          <View style={styles.centeredState}>
            <Text style={styles.stateTitle}>Profile unavailable</Text>
            <Text accessibilityLiveRegion="polite" style={styles.stateDescription}>{loadError}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setProfileRequest(null);
                setReloadKey((value) => value + 1);
              }}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Try again</Text>
            </Pressable>
          </View>
        ) : currentRequest?.status === 'missing' ? (
          <View style={styles.centeredState}>
            <View style={styles.iconTile}><PersonIcon /></View>
            <Text style={styles.stateTitle}>Build your opportunity profile</Text>
            <Text style={styles.stateDescription}>
              Add your education, interests, skills and location to get personalized opportunity matches.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/profile-setup')}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Set up profile</Text>
            </Pressable>
          </View>
        ) : profile ? (
          <>
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <View style={styles.summaryCard}>
                <View style={styles.personRow}>
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{initials(name)}</Text>
                  </View>
                  <View style={styles.personInfo}>
                    <Text style={styles.profileName}>{name || 'Your name'}</Text>
                    <Text style={styles.profileCaption}>{user.email}</Text>
                    {profile.location ? (
                      <Text style={styles.profileLocation}>
                        {profile.location}
                      </Text>
                    ) : null}
                  </View>
                </View>
                <View style={styles.completionRow}>
                  <Text style={styles.completionText}>Profile completion</Text>
                  <Text style={styles.completionPercent}>{completion}%</Text>
                </View>
                <View
                  accessibilityRole="progressbar"
                  accessibilityValue={{ min: 0, max: 100, now: completion }}
                  style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${completion}%` }]} />
                </View>
              </View>

              <View style={styles.sectionHeading}>
                <Text style={styles.sectionTitle}>Build your opportunity profile</Text>
                <Text style={styles.sectionSubtitle}>
                  Education, interests, skills and preferred provinces help tailor your matches.
                </Text>
              </View>

              {actionError ? (
                <Text accessibilityLiveRegion="polite" style={styles.inlineError}>{actionError}</Text>
              ) : null}

              <View style={styles.groupCard}>
                <ProfileRow
                  icon={<PersonIcon />}
                  title="Personal details"
                  subtitle={user.email}
                  editing={isEditing}
                  onPress={() => router.push(getProfileSectionPath('personal-details') as Href)}
                  editContent={(
                    <>
                      <ProfileInput
                        label="Full name"
                        value={draft?.fullName ?? ''}
                        onChangeText={(value) => updateDraft('fullName', value)}
                        autoComplete="name"
                      />
                      <ProfileInput
                        label="Email address (sign-in email)"
                        value={user.email}
                        onChangeText={() => undefined}
                        editable={false}
                      />
                      <ProfileInput
                        label="Location"
                        value={draft?.location ?? ''}
                        onChangeText={(value) => updateDraft('location', value)}
                        placeholder="Where you live"
                      />
                    </>
                  )}
                />
                <View style={styles.divider} />
                <ProfileRow
                  icon={<EducationIcon />}
                  title="Education & qualifications"
                  subtitle={educationSummary || 'Add your education details'}
                  editing={isEditing}
                  onPress={() => router.push(getProfileSectionPath('education') as Href)}
                  editContent={(
                    <>
                      <ProfileInput
                        label="Education level"
                        value={draft?.educationLevel ?? ''}
                        onChangeText={(value) => updateDraft('educationLevel', value)}
                        placeholder="Education level"
                      />
                      <ProfileInput
                        label="Qualification"
                        value={draft?.qualification ?? ''}
                        onChangeText={(value) => updateDraft('qualification', value)}
                        placeholder="e.g. Diploma in Agricultural Management"
                      />
                      <ProfileInput
                        label="Institution"
                        value={draft?.institution ?? ''}
                        onChangeText={(value) => updateDraft('institution', value)}
                        placeholder="Institution"
                      />
                      <ProfileInput
                        label="Field of study"
                        value={draft?.fieldOfStudy ?? ''}
                        onChangeText={(value) => updateDraft('fieldOfStudy', value)}
                        placeholder="Field of study"
                      />
                      <ProfileInput
                        label="Current study status"
                        value={draft?.studyStatus ?? ''}
                        onChangeText={(value) => updateDraft('studyStatus', value)}
                        placeholder="e.g. Currently studying"
                      />
                      <YearOfStudySelect
                        value={draft?.yearOfStudy ?? 'Not applicable'}
                        onChange={(value) => updateDraft('yearOfStudy', value)}
                      />
                      <ProfileInput
                        label="Expected graduation year"
                        value={draft?.expectedGraduationYear ?? ''}
                        onChangeText={(value) => updateDraft('expectedGraduationYear', value)}
                        placeholder="e.g. 2028"
                        keyboardType="number-pad"
                      />
                    </>
                  )}
                />
                <View style={styles.divider} />
                <ProfileRow
                  icon={<SkillsIcon />}
                  title="Skills & interests"
                  subtitle={[
                    listSummary(profile.skills, ''),
                    listSummary(selections?.interests ?? [], ''),
                  ].filter(Boolean).join(' · ') || 'Add your skills and interests'}
                  editing={isEditing}
                  onPress={() => router.push(getProfileSectionPath('skills-interests') as Href)}
                  editContent={(
                    <>
                      <ProfileChipEditor
                        label="Skills"
                        values={draft?.skills ?? []}
                        options={skillOptions}
                        onToggle={(value) => toggleDraftValue('skills', value)}
                        customValue={customSkill}
                        onCustomValueChange={setCustomSkill}
                        onAddCustom={() => addDraftValue('skills', customSkill)}
                        placeholder="Add a skill"
                      />
                      <ProfileChipEditor
                        label="Agricultural career interests"
                        values={draft?.interests ?? []}
                        options={agriculturalInterestOptions}
                        onToggle={(value) => toggleDraftValue('interests', value)}
                        customValue={customInterest}
                        onCustomValueChange={setCustomInterest}
                        onAddCustom={() => addDraftValue('interests', customInterest)}
                        placeholder="Add an interest"
                      />
                    </>
                  )}
                />
                <View style={styles.divider} />
                <ProfileRow
                  icon={<LocationIcon />}
                  title="Opportunity preferences"
                  subtitle={[
                    listSummary(selections?.opportunityCategories ?? [], ''),
                    listSummary(selections?.preferredProvinces ?? [], ''),
                  ].filter(Boolean).join(' · ') || 'Choose categories and provinces'}
                  editing={isEditing}
                  onPress={() => router.push(getProfileSectionPath('opportunity-preferences') as Href)}
                  editContent={(
                    <>
                      <ProfileChipEditor
                        label="Opportunity categories"
                        values={draft?.opportunityCategories ?? []}
                        options={opportunityCategoryOptions.map(({ value, label }) => ({
                          value,
                          label,
                        }))}
                        onToggle={(value) => toggleDraftValue('opportunityCategories', value)}
                      />
                      <ProfileChipEditor
                        label="Preferred provinces"
                        values={draft?.preferredProvinces ?? []}
                        options={provinceOptions}
                        onToggle={(value) => toggleDraftValue('preferredProvinces', value)}
                      />
                    </>
                  )}
                />
                <View style={styles.divider} />
                <ProfileRow
                  icon={<SkillsIcon />}
                  title="Career goals"
                  subtitle={profile.careerGoals || 'Add your agricultural career ambitions'}
                  editing={isEditing}
                  editContent={(
                    <ProfileInput
                      label="Career goals"
                      value={draft?.careerGoals ?? ''}
                      onChangeText={(value) => updateDraft('careerGoals', value)}
                      placeholder="Describe the career you hope to build"
                      multiline
                    />
                  )}
                />
                <View style={styles.divider} />
                <ProfileRow
                  icon={<BellIcon />}
                  title="Notification preferences"
                  subtitle={[
                    profile.deadlineAlertsEnabled ? 'Deadline alerts on' : 'Deadline alerts off',
                    profile.matchNotificationsEnabled ? 'Match alerts on' : 'Match alerts off',
                  ].join(' · ')}
                  editing={isEditing}
                  onPress={() => router.push(getProfileSectionPath('notifications') as Href)}
                  editContent={(
                    <>
                      <PreferenceToggle
                        label="Deadline alerts"
                        selected={draft?.deadlineAlertsEnabled ?? true}
                        onPress={() => updateDraft(
                          'deadlineAlertsEnabled',
                          !(draft?.deadlineAlertsEnabled ?? true),
                        )}
                      />
                      <PreferenceToggle
                        label="Opportunity-match notifications"
                        selected={draft?.matchNotificationsEnabled ?? true}
                        onPress={() => updateDraft(
                          'matchNotificationsEnabled',
                          !(draft?.matchNotificationsEnabled ?? true),
                        )}
                      />
                    </>
                  )}
                />
                <View style={styles.divider} />
                <ProfileRow
                  icon={<TrackerIcon />}
                  title="Application tracker"
                  subtitle="Update your progress and checklist"
                  onPress={() => router.push('/applications')}
                />
                {user.role === 'admin' ? (
                  <>
                    <View style={styles.divider} />
                    <ProfileRow
                      icon={<TrackerIcon />}
                      title="Manage opportunities"
                      subtitle="Create, publish, and archive listings"
                      onPress={() => router.push('/admin-opportunities')}
                    />
                  </>
                ) : null}
              </View>

              <View style={styles.recommendHeading}>
                <View style={styles.recommendCopy}>
                  <Text style={styles.recommendTitle}>Recommended for You</Text>
                  <Text style={styles.recommendSubtitle}>
                    Reasons show which profile details matched each listing.
                  </Text>
                </View>
              </View>
              {currentRecommendationState === 'loading' ? (
                <View style={styles.recommendState}>
                  <ActivityIndicator color={AgriColors.success} />
                  <Text style={styles.recommendStateText}>Finding opportunities for you…</Text>
                </View>
              ) : currentRecommendationState === 'error' ? (
                <View style={styles.recommendEmpty}>
                  <Text accessibilityLiveRegion="polite" style={styles.recommendStateText}>
                    {recommendationError}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setRecommendationState('loading');
                      setRecommendationError(null);
                      setRecommendationReloadKey((value) => value + 1);
                    }}
                    style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}>
                    <Text style={styles.retryText}>Try recommendations again</Text>
                  </Pressable>
                </View>
              ) : recommendations.length ? (
                recommendations.map(({ opportunity, matchScore, matchReasons }) => (
                  <View key={opportunity.id} style={styles.recommendationCard}>
                    <View style={styles.matchHeader}>
                      <Text style={styles.matchLabel}>PROFILE MATCH</Text>
                      <Text style={styles.matchScore}>{matchScore}% match</Text>
                    </View>
                    {matchReasons.length ? (
                      <Text style={styles.matchReasons}>{matchReasons.join(' · ')}</Text>
                    ) : null}
                    <MatchDisclaimer />
                    <OpportunityCard opportunity={{ ...opportunity, matchScore, matchReasons }} />
                  </View>
                ))
              ) : (
                <View style={styles.recommendEmpty}>
                  <Text style={styles.recommendEmptyTitle}>Your next opportunity starts here</Text>
                  <Text style={styles.recommendStateText}>
                    {profile.interests.length ||
                    profile.opportunityCategories.length ||
                    profile.skills.length ||
                    profile.fieldOfStudy ||
                    profile.qualification ||
                    profile.educationLevel ||
                    profile.preferredProvinces.length ||
                    profile.location
                      ? 'There are no matching opportunities right now. Check back as new opportunities are added.'
                      : 'Add education, field of study, skills, agricultural interests or preferred provinces to build relevant matches.'}
                  </Text>
                </View>
              )}

              <View style={styles.groupCard}>
                <ProfileRow
                  icon={<PrivacyIcon />}
                  title="Privacy information"
                  subtitle="How profile details are used"
                  onPress={() => setIsPrivacyExpanded((expanded) => !expanded)}
                  trailing={isPrivacyExpanded ? '⌄' : '›'}
                />
                {isPrivacyExpanded ? (
                  <Text style={styles.privacyCopy}>
                    Your profile details are stored with your account and used to personalize
                    opportunity recommendations. You can update your profile at any time.
                  </Text>
                ) : null}
              </View>

              <Pressable
                accessibilityRole="button"
                disabled={isSigningOut}
                onPress={() => void logOut()}
                style={({ pressed }) => [styles.logoutButton, pressed && styles.pressed]}>
                {isSigningOut ? (
                  <ActivityIndicator size="small" color="#172024" />
                ) : (
                  <Text style={styles.logoutText}>Log out</Text>
                )}
              </Pressable>
              <View style={styles.bottomSpace} />
            </ScrollView>
          </>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

function ProfileRow({
  icon,
  title,
  subtitle,
  editing = false,
  editContent,
  onPress,
  trailing = '›',
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  editing?: boolean;
  editContent?: React.ReactNode;
  onPress?: () => void;
  trailing?: string;
}) {
  const content = (
    <>
      <View style={styles.rowTop}>
        <View style={styles.iconTile}>{icon}</View>
        <View style={styles.rowCopy}>
          <Text style={styles.rowTitle}>{title}</Text>
          {editing && editContent ? null : (
            <Text numberOfLines={1} style={styles.rowSubtitle}>{subtitle}</Text>
          )}
        </View>
        {!editing && onPress ? <Text style={styles.chevron}>{trailing}</Text> : null}
      </View>
      {editing && editContent ? <View style={styles.editFields}>{editContent}</View> : null}
    </>
  );

  return onPress && !editing ? (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
      {content}
    </Pressable>
  ) : (
    <View style={styles.row}>{content}</View>
  );
}

function ProfileInput({
  label,
  editable = true,
  multiline = false,
  ...props
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  autoComplete?: 'name';
  editable?: boolean;
  multiline?: boolean;
  keyboardType?: 'number-pad';
}) {
  return (
    <View style={styles.inputGroup}>
      <Text style={styles.inputLabel}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        editable={editable}
        multiline={multiline}
        textAlignVertical={multiline ? 'top' : 'auto'}
        placeholderTextColor={AgriColors.muted}
        style={[
          styles.input,
          !editable && styles.readOnlyInput,
          multiline && styles.multilineInput,
        ]}
      />
    </View>
  );
}

type ProfileChoice = string | { value: string; label: string };

function ProfileChipEditor({
  label,
  values,
  options,
  onToggle,
  customValue,
  onCustomValueChange,
  onAddCustom,
  placeholder,
}: {
  label: string;
  values: string[];
  options: readonly ProfileChoice[];
  onToggle: (value: string) => void;
  customValue?: string;
  onCustomValueChange?: (value: string) => void;
  onAddCustom?: () => void;
  placeholder?: string;
}) {
  const choices = new Map<string, string>();
  for (const option of options) {
    if (typeof option === 'string') choices.set(option, option);
    else choices.set(option.value, option.label);
  }
  for (const value of values) {
    if (!choices.has(value)) choices.set(value, value);
  }

  return (
    <View style={styles.inputGroup}>
      <Text style={styles.inputLabel}>{label}</Text>
      <View style={styles.profileChipList}>
        {[...choices].map(([value, choiceLabel]) => {
          const selected = values.includes(value);
          return (
            <Pressable
              key={value}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected }}
              onPress={() => onToggle(value)}
              style={({ pressed }) => [
                styles.profileChip,
                selected && styles.profileChipSelected,
                pressed && styles.pressed,
              ]}>
              {selected ? <Text style={styles.profileChipCheck}>✓</Text> : null}
              <Text style={[
                styles.profileChipText,
                selected && styles.profileChipTextSelected,
              ]}>
                {choiceLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {onCustomValueChange && onAddCustom ? (
        <View style={styles.customChoiceRow}>
          <TextInput
            accessibilityLabel={`Add ${label.toLocaleLowerCase()}`}
            value={customValue ?? ''}
            onChangeText={onCustomValueChange}
            onSubmitEditing={onAddCustom}
            returnKeyType="done"
            placeholder={placeholder ?? `Add ${label.toLocaleLowerCase()}`}
            placeholderTextColor={AgriColors.muted}
            style={styles.customChoiceInput}
          />
          <Pressable
            accessibilityRole="button"
            onPress={onAddCustom}
            style={({ pressed }) => [styles.addChoiceButton, pressed && styles.pressed]}>
            <Text style={styles.addChoiceText}>Add</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function PreferenceToggle({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.preferenceToggle, pressed && styles.pressed]}>
      <View style={[styles.preferenceCheckbox, selected && styles.preferenceCheckboxSelected]}>
        {selected ? <Text style={styles.preferenceCheck}>✓</Text> : null}
      </View>
      <Text style={styles.preferenceLabel}>{label}</Text>
    </Pressable>
  );
}

function PersonIcon() {
  return (
    <View style={styles.personIcon}>
      <View style={styles.personHead} />
      <View style={styles.personShoulders} />
    </View>
  );
}

function EducationIcon() {
  return (
    <View style={styles.educationIcon}>
      <View style={styles.bookTop} />
      <View style={styles.bookLine} />
    </View>
  );
}

function SkillsIcon() {
  return (
    <View style={styles.skillsIcon}>
      <View style={styles.skillStem} />
      <View style={styles.skillLeaf} />
      <View style={styles.skillDot} />
    </View>
  );
}

function LocationIcon() {
  return (
    <View style={styles.locationIcon}>
      <View style={styles.locationBody} />
      <View style={styles.locationHandle} />
    </View>
  );
}

function BellIcon() {
  return (
    <View style={styles.bellIcon}>
      <View style={styles.bellBody} />
      <View style={styles.bellBase} />
      <View style={styles.bellDot} />
    </View>
  );
}

function PrivacyIcon() {
  return (
    <View style={styles.privacyIcon}>
      <View style={styles.privacyShort} />
      <View style={styles.privacyLong} />
    </View>
  );
}

function TrackerIcon() {
  return (
    <View style={styles.trackerIcon}>
      <View style={styles.trackerLine} />
      <View style={styles.trackerLine} />
      <View style={styles.trackerCheck} />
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
    maxWidth: 820,
    alignSelf: 'center',
    backgroundColor: AgriColors.canvas,
  },
  header: {
    minHeight: 82,
    paddingHorizontal: 20,
    paddingVertical: 12,
    backgroundColor: AgriColors.canvas,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headingCopy: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    color: AgriColors.text,
    fontSize: 27,
    lineHeight: 34,
    fontWeight: '800',
  },
  subtitle: {
    marginTop: 2,
    color: AgriColors.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  editButton: {
    minHeight: 38,
    paddingHorizontal: 13,
    borderWidth: 1,
    borderColor: AgriColors.sand,
    borderRadius: 10,
    backgroundColor: AgriColors.sand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editText: {
    color: AgriColors.burgundy,
    fontSize: 11,
    fontWeight: '700',
  },
  saveButton: {
    borderColor: AgriColors.olive,
    backgroundColor: AgriColors.olive,
  },
  saveText: {
    color: AgriColors.sand,
  },
  cancelButton: {
    minHeight: 38,
    paddingHorizontal: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    color: AgriColors.muted,
    fontSize: 11,
    fontWeight: '600',
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 9,
    paddingBottom: 24,
  },
  summaryCard: {
    marginBottom: 18,
    padding: 18,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 18,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF3F5',
  },
  avatarText: {
    color: AgriColors.forest,
    fontSize: 16,
    fontWeight: '800',
  },
  personInfo: {
    flex: 1,
    minWidth: 0,
  },
  profileName: {
    maxWidth: '100%',
    color: AgriColors.text,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '800',
  },
  profileCaption: {
    marginTop: 3,
    color: AgriColors.muted,
    fontSize: 11,
  },
  profileLocation: {
    marginTop: 5,
    color: AgriColors.muted,
    fontSize: 10,
  },
  completionRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  completionText: {
    color: AgriColors.text,
    fontSize: 11,
    fontWeight: '700',
  },
  completionPercent: {
    color: AgriColors.text,
    fontSize: 14,
    fontWeight: '800',
  },
  progressTrack: {
    width: '100%',
    height: 6,
    marginTop: 8,
    overflow: 'hidden',
    borderRadius: 4,
    backgroundColor: AgriColors.border,
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
    backgroundColor: AgriColors.forest,
  },
  sectionHeading: {
    marginBottom: 12,
  },
  sectionTitle: {
    color: AgriColors.text,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '800',
  },
  sectionSubtitle: {
    marginTop: 3,
    color: AgriColors.muted,
    fontSize: 11,
    lineHeight: 16,
  },
  groupCard: {
    marginBottom: 14,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#D6E3E5',
    borderRadius: 16,
    backgroundColor: AgriColors.paper,
  },
  row: {
    minHeight: 56,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  rowPressed: {
    opacity: 0.72,
  },
  rowTop: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconTile: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF3F5',
  },
  rowCopy: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    color: '#172024',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  rowSubtitle: {
    marginTop: 3,
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 14,
  },
  chevron: {
    color: '#52646A',
    fontSize: 16,
    lineHeight: 18,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 44,
    backgroundColor: '#EAF3F5',
  },
  editFields: {
    paddingLeft: 44,
    paddingTop: 8,
    paddingBottom: 8,
    gap: 10,
  },
  inputGroup: {
    gap: 5,
  },
  inputLabel: {
    color: AgriColors.muted,
    fontSize: 10,
    fontWeight: '600',
  },
  input: {
    minHeight: 42,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    backgroundColor: '#EAF3F5',
    color: AgriColors.text,
    fontSize: 12,
  },
  readOnlyInput: {
    backgroundColor: '#EAF3F5',
    color: AgriColors.muted,
  },
  multilineInput: {
    minHeight: 88,
    paddingTop: 10,
  },
  profileChipList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  profileChip: {
    minHeight: 32,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 16,
    backgroundColor: AgriColors.paper,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  profileChipSelected: {
    borderColor: AgriColors.olive,
    backgroundColor: AgriColors.olive,
  },
  profileChipCheck: {
    color: AgriColors.sand,
    fontSize: 10,
    fontWeight: '700',
  },
  profileChipText: {
    color: AgriColors.muted,
    fontSize: 10,
  },
  profileChipTextSelected: {
    color: AgriColors.sand,
    fontWeight: '600',
  },
  customChoiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  customChoiceInput: {
    minHeight: 40,
    flex: 1,
    paddingHorizontal: 11,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    color: AgriColors.text,
    fontSize: 11,
  },
  addChoiceButton: {
    minHeight: 40,
    minWidth: 54,
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: '#EAF3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addChoiceText: {
    color: AgriColors.forest,
    fontSize: 11,
    fontWeight: '700',
  },
  preferenceToggle: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  preferenceCheckbox: {
    width: 18,
    height: 18,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  preferenceCheckboxSelected: {
    borderColor: AgriColors.success,
    backgroundColor: AgriColors.olive,
  },
  preferenceCheck: {
    color: AgriColors.sand,
    fontSize: 11,
    fontWeight: '800',
  },
  preferenceLabel: {
    color: AgriColors.text,
    fontSize: 11,
  },
  privacyCopy: {
    paddingLeft: 44,
    paddingRight: 10,
    paddingBottom: 12,
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 15,
  },
  trackerIcon: {
    width: 13,
    height: 13,
    justifyContent: 'center',
    gap: 3,
  },
  trackerLine: {
    width: 9,
    height: 1,
    backgroundColor: AgriColors.success,
  },
  trackerCheck: {
    position: 'absolute',
    right: 0,
    bottom: 1,
    width: 5,
    height: 3,
    borderLeftWidth: 1,
    borderBottomWidth: 1,
    borderColor: AgriColors.success,
    transform: [{ rotate: '-45deg' }],
  },
  inlineError: {
    marginBottom: 12,
    color: '#172024',
    fontSize: 11,
    lineHeight: 16,
  },
  recommendHeading: {
    marginTop: 8,
    marginBottom: 12,
  },
  recommendCopy: {
    flex: 1,
  },
  recommendTitle: {
    color: AgriColors.text,
    fontSize: 19,
    lineHeight: 25,
    fontWeight: '800',
  },
  recommendSubtitle: {
    marginTop: 3,
    color: AgriColors.muted,
    fontSize: 11,
    lineHeight: 16,
  },
  recommendState: {
    minHeight: 92,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#D6E3E5',
    borderRadius: 16,
    backgroundColor: AgriColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recommendStateText: {
    color: AgriColors.muted,
    fontSize: 11,
    lineHeight: 17,
  },
  recommendationCard: {
    marginBottom: 12,
    padding: 13,
    borderWidth: 1,
    borderColor: '#D6E3E5',
    borderRadius: 16,
    backgroundColor: AgriColors.paper,
  },
  matchHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 5,
  },
  matchLabel: {
    color: AgriColors.sand,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: AgriColors.olive,
  },
  matchScore: {
    color: AgriColors.forest,
    fontSize: 11,
    fontWeight: '800',
  },
  matchReasons: {
    marginBottom: 10,
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 15,
  },
  recommendEmpty: {
    marginBottom: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#D6E3E5',
    borderRadius: 16,
    backgroundColor: AgriColors.paper,
    gap: 6,
  },
  recommendEmptyTitle: {
    color: AgriColors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  retryButton: {
    alignSelf: 'flex-start',
    marginTop: 5,
    paddingVertical: 6,
    paddingHorizontal: 9,
    borderRadius: 8,
    backgroundColor: '#EAF3F5',
  },
  retryText: {
    color: AgriColors.success,
    fontSize: 10,
    fontWeight: '700',
  },
  logoutButton: {
    minHeight: 42,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#D6E3E5',
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: {
    color: '#172024',
    fontSize: 11,
    fontWeight: '700',
  },
  bottomSpace: {
    height: 84,
  },
  centeredState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    paddingBottom: 55,
  },
  stateTitle: {
    color: AgriColors.text,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    textAlign: 'center',
  },
  stateDescription: {
    maxWidth: 260,
    marginTop: 8,
    color: AgriColors.muted,
    fontSize: 11,
    lineHeight: 17,
    textAlign: 'center',
  },
  stateText: {
    marginTop: 10,
    color: AgriColors.muted,
    fontSize: 11,
  },
  primaryButton: {
    minHeight: 42,
    marginTop: 15,
    paddingHorizontal: 20,
    borderRadius: 10,
    backgroundColor: AgriColors.forest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: AgriColors.paper,
    fontSize: 11,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.75,
  },
  personIcon: {
    width: 13,
    height: 14,
    alignItems: 'center',
  },
  personHead: {
    width: 5,
    height: 5,
    borderWidth: 1,
    borderColor: AgriColors.success,
    borderRadius: 3,
  },
  personShoulders: {
    width: 11,
    height: 6,
    marginTop: 1,
    borderWidth: 1,
    borderColor: AgriColors.success,
    borderTopLeftRadius: 6,
    borderTopRightRadius: 6,
  },
  educationIcon: {
    width: 13,
    height: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookTop: {
    width: 12,
    height: 6,
    borderWidth: 1,
    borderColor: AgriColors.success,
    borderRadius: 2,
    transform: [{ rotate: '0deg' }],
  },
  bookLine: {
    position: 'absolute',
    top: 5,
    width: 1,
    height: 5,
    backgroundColor: AgriColors.success,
  },
  skillsIcon: {
    width: 13,
    height: 13,
  },
  skillStem: {
    position: 'absolute',
    left: 6,
    top: 3,
    width: 1,
    height: 9,
    backgroundColor: AgriColors.success,
    transform: [{ rotate: '25deg' }],
  },
  skillLeaf: {
    position: 'absolute',
    left: 2,
    top: 2,
    width: 7,
    height: 4,
    borderTopLeftRadius: 6,
    borderBottomRightRadius: 6,
    backgroundColor: '#52646A',
  },
  skillDot: {
    position: 'absolute',
    right: 1,
    top: 1,
    width: 4,
    height: 4,
    borderRadius: 3,
    backgroundColor: AgriColors.success,
  },
  locationIcon: {
    width: 14,
    height: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locationBody: {
    width: 11,
    height: 9,
    borderWidth: 1,
    borderColor: AgriColors.success,
    borderRadius: 2,
  },
  locationHandle: {
    position: 'absolute',
    top: 1,
    width: 5,
    height: 3,
    borderWidth: 1,
    borderColor: AgriColors.success,
    borderBottomWidth: 0,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
  },
  bellIcon: {
    width: 13,
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellBody: {
    width: 9,
    height: 9,
    borderWidth: 1,
    borderColor: AgriColors.success,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
  },
  bellBase: {
    width: 12,
    height: 1,
    backgroundColor: AgriColors.success,
  },
  bellDot: {
    width: 2,
    height: 2,
    borderRadius: 1,
    backgroundColor: AgriColors.success,
  },
  privacyIcon: {
    width: 13,
    height: 13,
  },
  privacyShort: {
    position: 'absolute',
    left: 2,
    top: 6,
    width: 4,
    height: 1,
    backgroundColor: AgriColors.success,
    transform: [{ rotate: '45deg' }],
  },
  privacyLong: {
    position: 'absolute',
    left: 4,
    top: 5,
    width: 8,
    height: 1,
    backgroundColor: AgriColors.success,
    transform: [{ rotate: '-45deg' }],
  },
});
