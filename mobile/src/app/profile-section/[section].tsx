import { useFocusEffect, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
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
import { authenticatedApiRequest, getApiHostCategory } from '@/services/api';
import {
  agriculturalInterestOptions,
  educationLevelOptions,
  opportunityCategoryOptions,
  provinceOptions,
  skillOptions,
} from '@/services/profile-customization';
import {
  createProfileSectionDraft,
  getProfileSectionTitle,
  isProfileSectionKey,
  reconcileProfileSectionDraft,
  resetProfileSectionDraft,
  saveProfileSection,
  type EditableProfile,
  type ProfileSectionDraft,
  type ProfileSectionKey,
} from '@/services/profile-section-editing';

type ProfileResponse = {
  profile: EditableProfile & { userId: string };
  completion: number;
};
type ProfileLoadState = {
  requestKey: string;
  profile?: EditableProfile;
  draft?: ProfileSectionDraft;
  savedDraft?: ProfileSectionDraft;
  error?: string;
};
type Choice = string | { value: string; label: string };

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unable to save these profile changes.';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function logProfileGetDiagnostics(
  succeeded: boolean,
  response: unknown,
  currentUserId: string | null,
) {
  if (process.env.NODE_ENV !== 'development') return;

  const responseObject = isRecord(response) ? response : null;
  const profile = responseObject && isRecord(responseObject.profile)
    ? responseObject.profile
    : null;
  console.info('[AgriOpportunity profile diagnostics] GET /api/profile', {
    succeeded,
    hasProfileObject: Boolean(profile),
    hasFullName: typeof profile?.fullName === 'string' &&
      profile.fullName.trim().length > 0,
    hasLocation: typeof profile?.location === 'string' &&
      profile.location.trim().length > 0,
    belongsToCurrentUser: Boolean(
      profile && currentUserId && profile.userId === currentUserId,
    ),
    apiHostCategory: getApiHostCategory(),
  });
}

async function loadProfileWithDiagnostics(
  currentUserId: string | null,
): Promise<ProfileResponse> {
  try {
    const response = await authenticatedApiRequest<ProfileResponse>('/profile');
    logProfileGetDiagnostics(true, response, currentUserId);
    return response;
  } catch (error) {
    logProfileGetDiagnostics(false, null, currentUserId);
    throw error;
  }
}

function appendUnique(values: string[], value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed || values.some((item) => item.toLowerCase() === trimmed.toLowerCase())) {
    return values;
  }
  return [...values, trimmed];
}

export default function ProfileSectionScreen() {
  const router = useRouter();
  const { section: sectionParam } = useLocalSearchParams<{ section?: string }>();
  const section: ProfileSectionKey | null = isProfileSectionKey(sectionParam)
    ? sectionParam
    : null;
  const { user, isLoading: isAuthLoading, profileUpdated } = useAuth();
  const [loadState, setLoadState] = useState<ProfileLoadState | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customSkill, setCustomSkill] = useState('');
  const [customInterest, setCustomInterest] = useState('');
  const [showDiscardPrompt, setShowDiscardPrompt] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const repeatBlockedNavigation = useRef<(() => void) | null>(null);
  const navigateToProfileAfterSave = useRef(false);
  const requestKey = `${user?.id ?? ''}:${section ?? ''}:${reloadKey}`;
  const currentLoadState = loadState?.requestKey === requestKey ? loadState : null;
  const profile = currentLoadState?.profile ?? null;
  const draft = currentLoadState?.draft ?? null;
  const savedDraft = currentLoadState?.savedDraft ?? null;
  const loadError = currentLoadState?.error ?? null;
  const isLoading = isAuthLoading || Boolean(user && section && !currentLoadState);

  useFocusEffect(useCallback(() => {
    let active = true;
    if (isAuthLoading || !user || !section) {
      return () => { active = false; };
    }
    void loadProfileWithDiagnostics(user.id)
      .then(({ profile: loadedProfile }) => {
        if (!active) return;
        setLoadState((current) => {
          const previous = current?.requestKey === requestKey ? current : null;
          const { draft: nextDraft, savedDraft: nextSavedDraft } =
            reconcileProfileSectionDraft(
              loadedProfile,
              previous?.draft,
              previous?.savedDraft,
            );
          return {
            requestKey,
            profile: loadedProfile,
            draft: nextDraft,
            savedDraft: nextSavedDraft,
          };
        });
        setSaveError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        const message = getErrorMessage(error);
        setLoadState((current) =>
          current?.requestKey === requestKey && current.profile
            ? current
            : { requestKey, error: message },
        );
        setSaveError(`Unable to refresh your saved profile details. ${message}`);
      });

    return () => {
      active = false;
    };
  }, [isAuthLoading, requestKey, section, user]));

  const isDirty = Boolean(
    (draft && savedDraft && JSON.stringify(draft) !== JSON.stringify(savedDraft)) ||
    customSkill.trim() ||
    customInterest.trim(),
  );

  usePreventRemove(isDirty || isSaving, ({ repeat }) => {
    repeatBlockedNavigation.current = repeat;
    setShowDiscardPrompt(true);
  });

  useEffect(() => {
    if (!navigateToProfileAfterSave.current || isSaving || isDirty) return;
    navigateToProfileAfterSave.current = false;
    router.replace('/(tabs)/profile');
  }, [isDirty, isSaving, router]);

  function navigateBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/profile');
  }

  function updateDraft(
    update: (current: ProfileSectionDraft) => ProfileSectionDraft,
  ) {
    setLoadState((current) => {
      if (
        !current ||
        current.requestKey !== requestKey ||
        !current.draft
      ) {
        return current;
      }
      return { ...current, draft: update(current.draft) };
    });
  }

  function changeDraft<K extends keyof ProfileSectionDraft>(
    key: K,
    value: ProfileSectionDraft[K],
  ) {
    updateDraft((current) => ({ ...current, [key]: value }));
    setSaveError(null);
    setSuccessMessage(null);
  }

  function toggleValue(key: 'skills' | 'interests' | 'opportunityCategories' | 'preferredProvinces', value: string) {
    updateDraft((current) => {
      const values = current[key];
      return {
        ...current,
        [key]: values.includes(value)
          ? values.filter((item) => item !== value)
          : [...values, value],
      };
    });
    setSaveError(null);
    setSuccessMessage(null);
  }

  async function saveChanges() {
    if (!section || !profile || !draft || isSaving) return;

    const nextDraft = section === 'skills-interests'
      ? {
          ...draft,
          skills: appendUnique(draft.skills, customSkill),
          interests: appendUnique(draft.interests, customInterest),
        }
      : draft;
    setIsSaving(true);
    setSaveError(null);
    setSuccessMessage(null);
    try {
      const result = await saveProfileSection(
        section,
        nextDraft,
        profile,
        (patch) => authenticatedApiRequest<ProfileResponse>('/profile', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),
      );
      if (result.status === 'invalid') {
        setSaveError(result.error);
        return;
      }
      const response = result.response;
      const updatedDraft = createProfileSectionDraft(response.profile);
      setLoadState({
        requestKey,
        profile: response.profile,
        draft: updatedDraft,
        savedDraft: updatedDraft,
      });
      setCustomSkill('');
      setCustomInterest('');
      profileUpdated();
      navigateToProfileAfterSave.current = true;
      setShowDiscardPrompt(false);
      repeatBlockedNavigation.current = null;
      setSuccessMessage(`${getProfileSectionTitle(section)} saved.`);
    } catch (error) {
      setSaveError(getErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }

  function discardChangesAndLeave() {
    if (isSaving) {
      setShowDiscardPrompt(false);
      repeatBlockedNavigation.current = null;
      return;
    }
    if (savedDraft) updateDraft(() => resetProfileSectionDraft(savedDraft));
    setCustomSkill('');
    setCustomInterest('');
    setShowDiscardPrompt(false);
    const repeat = repeatBlockedNavigation.current;
    repeatBlockedNavigation.current = null;
    setTimeout(() => repeat?.(), 0);
  }

  const title = section ? getProfileSectionTitle(section) : 'Profile section';

  if (isAuthLoading || (user && section && isLoading)) {
    return (
      <SafeAreaView style={styles.centeredScreen}>
        <ActivityIndicator color={AgriColors.success} />
        <Text style={styles.stateText}>Loading your saved information…</Text>
      </SafeAreaView>
    );
  }

  if (!user) {
    return (
      <SafeAreaView style={styles.centeredScreen}>
        <Text style={styles.stateTitle}>Sign in to edit your profile</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/login')}
          style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
          <Text style={styles.primaryButtonText}>Go to sign in</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  if (!section) {
    return (
      <SafeAreaView style={styles.centeredScreen}>
        <Text style={styles.stateTitle}>Profile section not found</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back to profile"
          onPress={navigateBack}
          style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
          <Text style={styles.primaryButtonText}>Back to profile</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  if (loadError || !profile || !draft) {
    return (
      <SafeAreaView style={styles.centeredScreen}>
        <Text style={styles.stateTitle}>Profile details could not be loaded</Text>
        <Text accessibilityLiveRegion="polite" style={styles.errorText}>
          {loadError ?? 'Your profile is unavailable.'}
        </Text>
        <View style={styles.stateActions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setReloadKey((value) => value + 1);
            }}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
            <Text style={styles.primaryButtonText}>Try again</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={navigateBack}
            style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
            <Text style={styles.secondaryButtonText}>Back</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.screen}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={navigateBack}
            style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}>
            <Text style={styles.backArrow}>‹</Text>
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>YOUR PROFILE</Text>
            <Text style={styles.title}>{title}</Text>
          </View>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {section === 'personal-details' ? (
            <View style={styles.card}>
              <ProfileField
                label="Full name"
                value={draft.fullName}
                onChangeText={(value) => changeDraft('fullName', value)}
                autoComplete="name"
                maxLength={200}
              />
              <ProfileField
                label="Email address (read-only)"
                value={user.email}
                editable={false}
                onChangeText={() => undefined}
              />
              <ProfileField
                label="Location"
                value={draft.location}
                onChangeText={(value) => changeDraft('location', value)}
                placeholder="Town, city or region"
                maxLength={200}
              />
            </View>
          ) : null}

          {section === 'education' ? (
            <View style={styles.card}>
              <ProfileField
                label="Education level"
                value={draft.educationLevel}
                onChangeText={(value) => changeDraft('educationLevel', value)}
                placeholder={educationLevelOptions.join(', ')}
                maxLength={100}
              />
              <ProfileField
                label="Qualification"
                value={draft.qualification}
                onChangeText={(value) => changeDraft('qualification', value)}
                placeholder="e.g. Diploma in Agricultural Management"
                maxLength={200}
              />
              <ProfileField
                label="Institution"
                value={draft.institution}
                onChangeText={(value) => changeDraft('institution', value)}
                maxLength={200}
              />
              <ProfileField
                label="Field of study"
                value={draft.fieldOfStudy}
                onChangeText={(value) => changeDraft('fieldOfStudy', value)}
                maxLength={200}
              />
              <ProfileField
                label="Study status"
                value={draft.studyStatus}
                onChangeText={(value) => changeDraft('studyStatus', value)}
                placeholder="e.g. Currently studying"
                maxLength={100}
              />
              <ProfileField
                label="Year of study"
                value={draft.yearOfStudy}
                onChangeText={(value) => changeDraft('yearOfStudy', value)}
                keyboardType="number-pad"
                placeholder="1–20"
              />
              <ProfileField
                label="Expected graduation year"
                value={draft.expectedGraduationYear}
                onChangeText={(value) => changeDraft('expectedGraduationYear', value)}
                keyboardType="number-pad"
                placeholder="e.g. 2028"
              />
            </View>
          ) : null}

          {section === 'skills-interests' ? (
            <View style={styles.card}>
              <ChoiceEditor
                label="Skills"
                values={draft.skills}
                options={skillOptions}
                onToggle={(value) => toggleValue('skills', value)}
                customValue={customSkill}
                onCustomValueChange={(value) => {
                  setCustomSkill(value);
                  setSaveError(null);
                  setSuccessMessage(null);
                }}
                placeholder="Add a skill"
              />
              <ChoiceEditor
                label="Agricultural interests"
                values={draft.interests}
                options={agriculturalInterestOptions}
                onToggle={(value) => toggleValue('interests', value)}
                customValue={customInterest}
                onCustomValueChange={(value) => {
                  setCustomInterest(value);
                  setSaveError(null);
                  setSuccessMessage(null);
                }}
                placeholder="Add an interest"
              />
            </View>
          ) : null}

          {section === 'opportunity-preferences' ? (
            <View style={styles.card}>
              <ChoiceEditor
                label="Opportunity categories"
                values={draft.opportunityCategories}
                options={opportunityCategoryOptions}
                onToggle={(value) => toggleValue('opportunityCategories', value)}
              />
              <ChoiceEditor
                label="Preferred provinces"
                values={draft.preferredProvinces}
                options={provinceOptions}
                onToggle={(value) => toggleValue('preferredProvinces', value)}
              />
              <ProfileField
                label="Career goals"
                value={draft.careerGoals}
                onChangeText={(value) => changeDraft('careerGoals', value)}
                placeholder="Describe your agricultural career ambitions"
                multiline
                maxLength={2_000}
              />
            </View>
          ) : null}

          {section === 'notifications' ? (
            <View style={styles.card}>
              <PreferenceToggle
                label="Deadline alerts"
                description="Get reminders about saved opportunities nearing their closing date."
                selected={draft.deadlineAlertsEnabled}
                onPress={() => changeDraft(
                  'deadlineAlertsEnabled',
                  !draft.deadlineAlertsEnabled,
                )}
              />
              <View style={styles.divider} />
              <PreferenceToggle
                label="Opportunity-match notifications"
                description="Hear about new opportunities that match your profile."
                selected={draft.matchNotificationsEnabled}
                onPress={() => changeDraft(
                  'matchNotificationsEnabled',
                  !draft.matchNotificationsEnabled,
                )}
              />
            </View>
          ) : null}

          {saveError ? (
            <Text accessibilityLiveRegion="assertive" style={styles.errorText}>
              {saveError}
            </Text>
          ) : null}
          {successMessage ? (
            <Text accessibilityLiveRegion="polite" style={styles.successText}>
              {successMessage}
            </Text>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              disabled={isSaving}
              onPress={navigateBack}
              style={({ pressed }) => [
                styles.secondaryButton,
                isSaving && styles.disabledButton,
                pressed && styles.pressed,
              ]}>
              <Text style={styles.secondaryButtonText}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={isSaving || !isDirty}
              onPress={() => void saveChanges()}
              style={({ pressed }) => [
                styles.primaryButton,
                (isSaving || !isDirty) && styles.disabledButton,
                pressed && styles.pressed,
              ]}>
              {isSaving ? (
                <ActivityIndicator color={AgriColors.paper} />
              ) : (
                <Text style={styles.primaryButtonText}>Save changes</Text>
              )}
            </Pressable>
          </View>
          <View style={styles.bottomSpace} />
        </ScrollView>

        <Modal
          transparent
          visible={showDiscardPrompt}
          animationType="fade"
          onRequestClose={() => {
            setShowDiscardPrompt(false);
            repeatBlockedNavigation.current = null;
          }}>
          <View style={styles.modalBackdrop}>
            <View
              accessibilityViewIsModal
              style={styles.confirmDialog}>
              <Text style={styles.confirmTitle}>
                {isSaving ? 'Saving your changes' : 'Discard unsaved changes?'}
              </Text>
              <Text style={styles.confirmMessage}>
                {isSaving
                  ? 'Please wait for the save to finish before leaving this screen.'
                  : 'Your edits have not been saved.'}
              </Text>
              <View style={styles.confirmActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setShowDiscardPrompt(false);
                    repeatBlockedNavigation.current = null;
                  }}
                  style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
                  <Text style={styles.secondaryButtonText}>Stay</Text>
                </Pressable>
                {!isSaving ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={discardChangesAndLeave}
                    style={({ pressed }) => [styles.discardButton, pressed && styles.pressed]}>
                    <Text style={styles.discardButtonText}>Discard</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </SafeAreaView>
  );
}

function ProfileField({
  label,
  editable = true,
  multiline = false,
  ...props
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  editable?: boolean;
  multiline?: boolean;
  placeholder?: string;
  autoComplete?: 'name';
  keyboardType?: 'number-pad';
  maxLength?: number;
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        editable={editable}
        multiline={multiline}
        textAlignVertical={multiline ? 'top' : 'center'}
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

function ChoiceEditor({
  label,
  values,
  options,
  onToggle,
  customValue,
  onCustomValueChange,
  placeholder,
}: {
  label: string;
  values: string[];
  options: readonly Choice[];
  onToggle: (value: string) => void;
  customValue?: string;
  onCustomValueChange?: (value: string) => void;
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
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.chipList}>
        {[...choices].map(([value, choiceLabel]) => {
          const selected = values.includes(value);
          return (
            <Pressable
              key={value}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected }}
              onPress={() => onToggle(value)}
              style={({ pressed }) => [
                styles.chip,
                selected && styles.selectedChip,
                pressed && styles.pressed,
              ]}>
              <Text style={[styles.chipText, selected && styles.selectedChipText]}>
                {choiceLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {onCustomValueChange ? (
        <TextInput
          accessibilityLabel={`Add ${label.toLowerCase()}`}
          value={customValue ?? ''}
          onChangeText={onCustomValueChange}
          placeholder={placeholder}
          placeholderTextColor={AgriColors.muted}
          maxLength={100}
          style={styles.input}
        />
      ) : null}
    </View>
  );
}

function PreferenceToggle({
  label,
  description,
  selected,
  onPress,
}: {
  label: string;
  description: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.preferenceRow, pressed && styles.pressed]}>
      <View style={styles.preferenceCopy}>
        <Text style={styles.preferenceLabel}>{label}</Text>
        <Text style={styles.preferenceDescription}>{description}</Text>
      </View>
      <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
        {selected ? <Text style={styles.checkmark}>✓</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: AgriColors.canvas,
  },
  centeredScreen: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 14,
    padding: 24,
    backgroundColor: AgriColors.canvas,
  },
  screen: {
    flex: 1,
  },
  header: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 20,
    paddingVertical: 12,
    backgroundColor: AgriColors.canvas,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.paper,
  },
  backArrow: {
    color: AgriColors.text,
    fontSize: 30,
    lineHeight: 34,
    marginTop: -3,
  },
  headerCopy: {
    flex: 1,
  },
  eyebrow: {
    color: AgriColors.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  title: {
    color: AgriColors.text,
    fontSize: 21,
    lineHeight: 28,
    fontWeight: '700',
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  card: {
    gap: 18,
    padding: 18,
    borderRadius: 18,
    backgroundColor: AgriColors.paper,
    borderWidth: 1,
    borderColor: AgriColors.border,
  },
  fieldGroup: {
    gap: 8,
  },
  fieldLabel: {
    color: AgriColors.text,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
  },
  input: {
    minHeight: 48,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    color: AgriColors.text,
    backgroundColor: AgriColors.paper,
    fontSize: 14,
  },
  readOnlyInput: {
    color: AgriColors.muted,
    backgroundColor: AgriColors.canvas,
  },
  multilineInput: {
    minHeight: 112,
    textAlignVertical: 'top',
  },
  chipList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 13,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
  },
  selectedChip: {
    borderColor: AgriColors.success,
    backgroundColor: AgriColors.olive,
  },
  chipText: {
    color: AgriColors.text,
    fontSize: 12,
  },
  selectedChipText: {
    color: AgriColors.sand,
    fontWeight: '700',
  },
  preferenceRow: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 6,
  },
  preferenceCopy: {
    flex: 1,
    gap: 4,
  },
  preferenceLabel: {
    color: AgriColors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  preferenceDescription: {
    color: AgriColors.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  checkbox: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
  },
  checkboxSelected: {
    borderColor: AgriColors.success,
    backgroundColor: AgriColors.olive,
  },
  checkmark: {
    color: AgriColors.paper,
    fontSize: 15,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: AgriColors.border,
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 18,
  },
  primaryButton: {
    minHeight: 48,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: AgriColors.forest,
  },
  primaryButtonText: {
    color: AgriColors.paper,
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryButton: {
    minHeight: 48,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
  },
  secondaryButtonText: {
    color: AgriColors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  discardButton: {
    minHeight: 48,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: '#172024',
  },
  discardButtonText: {
    color: AgriColors.paper,
    fontSize: 14,
    fontWeight: '700',
  },
  disabledButton: {
    opacity: 0.55,
  },
  pressed: {
    opacity: 0.75,
  },
  errorText: {
    marginTop: 12,
    color: '#172024',
    fontSize: 13,
    lineHeight: 19,
  },
  successText: {
    marginTop: 12,
    color: AgriColors.success,
    fontSize: 13,
    fontWeight: '700',
  },
  stateTitle: {
    color: AgriColors.text,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  stateText: {
    color: AgriColors.muted,
    fontSize: 14,
  },
  stateActions: {
    width: '100%',
    gap: 10,
  },
  bottomSpace: {
    height: 30,
  },
  modalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
  },
  confirmDialog: {
    width: '100%',
    maxWidth: 420,
    gap: 12,
    padding: 20,
    borderRadius: 18,
    backgroundColor: AgriColors.paper,
  },
  confirmTitle: {
    color: AgriColors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  confirmMessage: {
    color: AgriColors.muted,
    fontSize: 14,
    lineHeight: 20,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
});
