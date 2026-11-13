import { router } from 'expo-router';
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
import { useAuth } from '@/services/auth-context';
import { authenticatedApiRequest } from '@/services/api';
import {
  createProfileSetupSubmitHandler,
} from '@/services/profile-setup-submission';
import {
  agriculturalInterestOptions,
  educationLevelOptions,
  opportunityCategoryOptions,
  parseOptionalYear,
  provinceOptions,
  skillOptions,
  splitProfileSelections,
} from '@/services/profile-customization';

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

type ProfileResponse = { profile: Profile };

export default function ProfileSetupScreen() {
  const { profileUpdated } = useAuth();
  const [educationLevel, setEducationLevel] = useState('');
  const [qualification, setQualification] = useState('');
  const [institution, setInstitution] = useState('');
  const [fieldOfStudy, setFieldOfStudy] = useState('');
  const [studyStatus, setStudyStatus] = useState('');
  const [yearOfStudy, setYearOfStudy] = useState('');
  const [expectedGraduationYear, setExpectedGraduationYear] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [customSkill, setCustomSkill] = useState('');
  const [interests, setInterests] = useState<string[]>([]);
  const [customInterest, setCustomInterest] = useState('');
  const [opportunityCategories, setOpportunityCategories] = useState<string[]>([]);
  const [preferredProvinces, setPreferredProvinces] = useState<string[]>([]);
  const [location, setLocation] = useState('');
  const [careerGoals, setCareerGoals] = useState('');
  const [deadlineAlertsEnabled, setDeadlineAlertsEnabled] = useState(true);
  const [matchNotificationsEnabled, setMatchNotificationsEnabled] = useState(true);
  const [openPicker, setOpenPicker] = useState<'education' | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);

  useEffect(() => {
    let active = true;
    void authenticatedApiRequest<ProfileResponse>('/profile')
      .then(({ profile }) => {
        if (!active) return;
        setEducationLevel(profile.educationLevel ?? '');
        setQualification(profile.qualification ?? '');
        setInstitution(profile.institution ?? '');
        setFieldOfStudy(profile.fieldOfStudy ?? '');
        setStudyStatus(profile.studyStatus ?? '');
        setYearOfStudy(profile.yearOfStudy?.toString() ?? '');
        setExpectedGraduationYear(profile.expectedGraduationYear?.toString() ?? '');
        setSkills(profile.skills);
        const selections = splitProfileSelections(
          profile.interests,
          profile.opportunityCategories,
          profile.preferredProvinces,
          profile.location,
        );
        setInterests(selections.interests);
        setOpportunityCategories(selections.opportunityCategories);
        setPreferredProvinces(selections.preferredProvinces);
        setLocation(profile.location ?? '');
        setCareerGoals(profile.careerGoals ?? '');
        setDeadlineAlertsEnabled(profile.deadlineAlertsEnabled ?? true);
        setMatchNotificationsEnabled(profile.matchNotificationsEnabled ?? true);
        setMessage(null);
      })
      .catch((error: unknown) => {
        if (active) {
          setMessage(error instanceof Error ? error.message : 'Unable to load your profile.');
          setLoadError(true);
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [loadVersion]);

  function toggleValue(values: string[], value: string, update: (next: string[]) => void) {
    update(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  function addCustomValue(
    value: string,
    values: string[],
    update: (next: string[]) => void,
    clear: (next: string) => void,
  ) {
    const trimmed = value.trim();
    if (!trimmed) return;
    if (!values.some((item) => item.toLocaleLowerCase() === trimmed.toLocaleLowerCase())) {
      update([...values, trimmed]);
    }
    clear('');
  }

  const submitProfile = useMemo(
    () => createProfileSetupSubmitHandler({
      save: (payload) => authenticatedApiRequest<{
        profile: Profile;
        completion: number;
      }>('/profile', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
      setSaving: setIsSaving,
      setMessage,
      onSaved: () => {
        profileUpdated();
        router.replace('/(tabs)/home');
      },
    }),
    [profileUpdated],
  );

  function findMatches() {
    const parsedStudyYear = parseOptionalYear(yearOfStudy, 1, 20);
    const parsedGraduationYear = parseOptionalYear(expectedGraduationYear, 1900, 2200);
    if (!parsedStudyYear.valid || !parsedGraduationYear.valid) {
      setMessage('Enter a valid study year (1–20) and expected graduation year.');
      return;
    }
    void submitProfile({
      educationLevel,
      qualification,
      institution,
      fieldOfStudy,
      studyStatus,
      yearOfStudy: parsedStudyYear.value,
      expectedGraduationYear: parsedGraduationYear.value,
      skills,
      interests,
      opportunityCategories,
      preferredProvinces,
      location: location.trim() || preferredProvinces[0] || '',
      careerGoals,
      deadlineAlertsEnabled,
      matchNotificationsEnabled,
    });
  }

  if (isLoading) {
    return (
      <SafeAreaView style={styles.loadingScreen}>
        <ActivityIndicator color={AgriColors.forest} />
      </SafeAreaView>
    );
  }

  if (loadError) {
    return (
      <SafeAreaView style={styles.loadErrorScreen}>
        <Text style={styles.loadErrorTitle}>Your profile could not be loaded</Text>
        <Text style={styles.loadErrorMessage}>{message}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setIsLoading(true);
            setLoadError(false);
            setMessage(null);
            setLoadVersion((version) => version + 1);
          }}
          style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}>
          <Text style={styles.retryText}>Try again</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.screen}>
        <View style={styles.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Return to Home"
            onPress={() => router.replace('/(tabs)/home')}
            style={styles.backButton}>
            <Text style={styles.backArrow}>‹</Text>
          </Pressable>
          <View style={styles.stepCopy}>
            <Text style={styles.stepEyebrow}>PROFILE SETUP</Text>
            <Text style={styles.stepTitle}>Step 2 of 2</Text>
          </View>
          <Text style={styles.progressLabel}>80%</Text>
        </View>
        <View style={styles.progressTrack}>
          <View style={styles.progressFill} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.intro}>
            <View style={styles.introIcon}>
              <View style={styles.leaf} />
              <View style={styles.leafStem} />
            </View>
            <View style={styles.introCopy}>
              <Text style={styles.title}>Tell us about your goals</Text>
              <Text style={styles.subtitle}>
                We use this to recommend opportunities that fit you. You can update it later.
              </Text>
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Education level</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Education level"
              onPress={() => setOpenPicker(openPicker === 'education' ? null : 'education')}
              style={styles.select}>
              <Text style={[styles.selectText, !educationLevel && styles.placeholder]}>
                {educationLevel || 'Select education level'}
              </Text>
              <Text style={styles.chevron}>⌄</Text>
            </Pressable>
            {openPicker === 'education' && (
              <View style={styles.options}>
                {educationLevelOptions.map((level) => (
                  <Pressable
                    key={level}
                    accessibilityRole="button"
                    onPress={() => {
                      setEducationLevel(level);
                      setOpenPicker(null);
                    }}
                    style={styles.option}>
                    <Text style={styles.optionText}>{level}</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Institution</Text>
            <TextInput
              accessibilityLabel="Institution"
              autoCapitalize="words"
              value={institution}
              onChangeText={setInstitution}
              placeholder="e.g. University of Pretoria"
              placeholderTextColor={AgriColors.muted}
              style={styles.input}
            />
            <Text style={styles.institutionHelper}>
              Optional; this helps improve match relevance.
            </Text>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Qualification</Text>
            <TextInput
              accessibilityLabel="Qualification"
              value={qualification}
              onChangeText={setQualification}
              placeholder="e.g. Diploma in Agricultural Management"
              placeholderTextColor={AgriColors.muted}
              style={styles.input}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Field of study</Text>
            <TextInput
              accessibilityLabel="Field of study"
              value={fieldOfStudy}
              onChangeText={setFieldOfStudy}
              placeholder="e.g. Agricultural Science"
              placeholderTextColor={AgriColors.muted}
              style={styles.input}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Current study status</Text>
            <TextInput
              accessibilityLabel="Current study status"
              value={studyStatus}
              onChangeText={setStudyStatus}
              placeholder="e.g. Currently studying"
              placeholderTextColor={AgriColors.muted}
              style={styles.input}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Year of study</Text>
            <TextInput
              accessibilityLabel="Year of study"
              keyboardType="number-pad"
              value={yearOfStudy}
              onChangeText={setYearOfStudy}
              placeholder="e.g. 2"
              placeholderTextColor={AgriColors.muted}
              style={styles.input}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Expected graduation year</Text>
            <TextInput
              accessibilityLabel="Expected graduation year"
              keyboardType="number-pad"
              value={expectedGraduationYear}
              onChangeText={setExpectedGraduationYear}
              placeholder="e.g. 2028"
              placeholderTextColor={AgriColors.muted}
              style={styles.input}
            />
          </View>

          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Skills</Text>
              <Text style={styles.helper}>Choose any or add your own</Text>
            </View>
            <View style={styles.chipList}>
              {[...new Set([...skillOptions, ...skills])].map((skill) => (
                <ChoiceChip
                  key={skill}
                  label={skill}
                  selected={skills.includes(skill)}
                  onPress={() => toggleValue(skills, skill, setSkills)}
                />
              ))}
            </View>
            <View style={styles.customChoiceRow}>
              <TextInput
                accessibilityLabel="Add your own skill"
                value={customSkill}
                onChangeText={setCustomSkill}
                onSubmitEditing={() => addCustomValue(customSkill, skills, setSkills, setCustomSkill)}
                returnKeyType="done"
                placeholder="Write your own skill"
                placeholderTextColor={AgriColors.muted}
                style={styles.customChoiceInput}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add skill"
                onPress={() => addCustomValue(customSkill, skills, setSkills, setCustomSkill)}
                style={({ pressed }) => [styles.addChoiceButton, pressed && styles.pressed]}>
                <Text style={styles.addChoiceText}>Add</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Agricultural career interests</Text>
              <Text style={styles.helper}>Choose any or add your own</Text>
            </View>
            <View style={styles.chipList}>
              {[...new Set([...agriculturalInterestOptions, ...interests])].map((interest) => (
                <ChoiceChip
                  key={interest}
                  label={interest}
                  selected={interests.includes(interest)}
                  onPress={() => toggleValue(interests, interest, setInterests)}
                />
              ))}
            </View>
            <View style={styles.customChoiceRow}>
              <TextInput
                accessibilityLabel="Add your own interest"
                value={customInterest}
                onChangeText={setCustomInterest}
                onSubmitEditing={() => addCustomValue(
                  customInterest,
                  interests,
                  setInterests,
                  setCustomInterest,
                )}
                returnKeyType="done"
                placeholder="Write your own interest"
                placeholderTextColor={AgriColors.muted}
                style={styles.customChoiceInput}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add interest"
                onPress={() => addCustomValue(
                  customInterest,
                  interests,
                  setInterests,
                  setCustomInterest,
                )}
                style={({ pressed }) => [styles.addChoiceButton, pressed && styles.pressed]}>
                <Text style={styles.addChoiceText}>Add</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Opportunity categories</Text>
            <Text style={styles.helper}>Select all that apply</Text>
            <View style={styles.checklist}>
              {opportunityCategoryOptions.map(({ value, label }) => (
                <ChecklistOption
                  key={value}
                  label={label}
                  selected={opportunityCategories.includes(value)}
                  onPress={() => toggleValue(
                    opportunityCategories,
                    value,
                    setOpportunityCategories,
                  )}
                />
              ))}
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Preferred provinces</Text>
            <Text style={styles.helper}>Select all that apply</Text>
            <View style={styles.chipList}>
              {[...new Set([...provinceOptions, ...preferredProvinces])].map((province) => (
                <ChoiceChip
                  key={province}
                  label={province}
                  selected={preferredProvinces.includes(province)}
                  onPress={() => toggleValue(
                    preferredProvinces,
                    province,
                    setPreferredProvinces,
                  )}
                />
              ))}
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Additional location details</Text>
            <Text style={styles.helper}>Optional area, town or region</Text>
            <TextInput
              accessibilityLabel="Additional location details"
              value={location}
              onChangeText={setLocation}
              placeholder="e.g. Polokwane"
              placeholderTextColor={AgriColors.muted}
              style={styles.input}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Career goals</Text>
            <TextInput
              accessibilityLabel="Career goals"
              value={careerGoals}
              onChangeText={setCareerGoals}
              placeholder="Describe the agricultural career you hope to build"
              placeholderTextColor={AgriColors.muted}
              multiline
              textAlignVertical="top"
              style={[styles.input, styles.multilineInput]}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Notification preferences</Text>
            <View style={styles.checklist}>
              <ChecklistOption
                label="Deadline alerts"
                selected={deadlineAlertsEnabled}
                onPress={() => setDeadlineAlertsEnabled((enabled) => !enabled)}
              />
              <ChecklistOption
                label="Opportunity-match notifications"
                selected={matchNotificationsEnabled}
                onPress={() => setMatchNotificationsEnabled((enabled) => !enabled)}
              />
            </View>
          </View>

          {message ? (
            <Text accessibilityLiveRegion="polite" style={styles.message}>
              {message}
            </Text>
          ) : null}
        </ScrollView>

        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: isSaving, busy: isSaving }}
            disabled={isSaving}
            onPress={() => void findMatches()}
            style={({ pressed }) => [styles.submitButton, pressed && styles.pressed]}>
            {isSaving ? (
              <ActivityIndicator color={AgriColors.paper} />
            ) : (
              <>
                <Text style={styles.submitText}>Find My Matches</Text>
                <Text style={styles.submitArrow}>›</Text>
              </>
            )}
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

function ChoiceChip({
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
      style={[styles.chip, selected && styles.chipSelected]}>
      {selected ? <Text style={styles.checkmark}>✓</Text> : null}
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

function ChecklistOption({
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
      style={({ pressed }) => [styles.checklistOption, pressed && styles.pressed]}>
      <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
        {selected ? <Text style={styles.checkboxCheck}>✓</Text> : null}
      </View>
      <Text style={styles.checklistLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: AgriColors.canvas,
  },
  loadingScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.canvas,
  },
  loadErrorScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: AgriColors.canvas,
  },
  loadErrorTitle: {
    color: AgriColors.text,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  loadErrorMessage: {
    marginTop: 8,
    color: AgriColors.muted,
    fontSize: 13,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 18,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: AgriColors.forest,
  },
  retryText: {
    color: AgriColors.paper,
    fontSize: 13,
    fontWeight: '700',
  },
  screen: {
    flex: 1,
    width: '100%',
    maxWidth: 430,
    alignSelf: 'center',
    backgroundColor: AgriColors.canvas,
  },
  topBar: {
    height: 58,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  backButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    color: AgriColors.forest,
    fontSize: 26,
    lineHeight: 28,
    marginTop: -2,
  },
  stepCopy: {
    marginLeft: 11,
    flex: 1,
  },
  stepEyebrow: {
    color: AgriColors.success,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  stepTitle: {
    marginTop: 1,
    color: AgriColors.text,
    fontSize: 11,
    fontWeight: '600',
  },
  progressLabel: {
    color: AgriColors.success,
    fontSize: 10,
    fontWeight: '700',
  },
  progressTrack: {
    height: 2,
    backgroundColor: AgriColors.border,
  },
  progressFill: {
    width: '80%',
    height: 2,
    backgroundColor: AgriColors.success,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 20,
  },
  intro: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 18,
  },
  introIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#EAF3DF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  leaf: {
    width: 11,
    height: 7,
    borderRadius: 8,
    backgroundColor: AgriColors.success,
    transform: [{ rotate: '-35deg' }],
  },
  leafStem: {
    position: 'absolute',
    width: 1,
    height: 11,
    backgroundColor: AgriColors.success,
    transform: [{ rotate: '40deg' }],
  },
  introCopy: {
    flex: 1,
  },
  title: {
    color: AgriColors.text,
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '700',
  },
  subtitle: {
    marginTop: 3,
    maxWidth: 320,
    color: AgriColors.muted,
    fontSize: 11,
    lineHeight: 15,
  },
  fieldGroup: {
    marginBottom: 15,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 7,
    marginBottom: 7,
  },
  label: {
    marginBottom: 7,
    color: AgriColors.text,
    fontSize: 11,
    fontWeight: '700',
  },
  helper: {
    marginBottom: 7,
    color: AgriColors.muted,
    fontSize: 10,
  },
  select: {
    minHeight: 46,
    paddingHorizontal: 13,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  selectText: {
    color: AgriColors.text,
    fontSize: 11,
    fontWeight: '600',
  },
  placeholder: {
    color: AgriColors.muted,
    fontWeight: '400',
  },
  chevron: {
    color: AgriColors.text,
    fontSize: 18,
    lineHeight: 20,
  },
  input: {
    minHeight: 46,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    color: AgriColors.text,
    fontSize: 11,
    fontWeight: '600',
  },
  multilineInput: {
    minHeight: 84,
    paddingTop: 10,
  },
  institutionHelper: {
    marginTop: 6,
    color: AgriColors.muted,
    fontSize: 11,
  },
  options: {
    marginTop: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    overflow: 'hidden',
  },
  option: {
    minHeight: 40,
    paddingHorizontal: 13,
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: AgriColors.border,
  },
  optionText: {
    color: AgriColors.text,
    fontSize: 12,
  },
  chipList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  checklist: {
    marginTop: 2,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    backgroundColor: AgriColors.paper,
  },
  checklistOption: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: AgriColors.border,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.paper,
  },
  checkboxSelected: {
    borderColor: AgriColors.success,
    backgroundColor: '#EAF3DF',
  },
  checkboxCheck: {
    color: AgriColors.forest,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '800',
  },
  checklistLabel: {
    color: AgriColors.text,
    fontSize: 11,
  },
  customChoiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 9,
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
    backgroundColor: '#EAF3DF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addChoiceText: {
    color: AgriColors.forest,
    fontSize: 11,
    fontWeight: '700',
  },
  chip: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 15,
    backgroundColor: AgriColors.paper,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  chipSelected: {
    borderColor: '#C4DFA8',
    backgroundColor: '#EDF5E5',
  },
  checkmark: {
    color: AgriColors.success,
    fontSize: 10,
    fontWeight: '700',
  },
  chipText: {
    color: AgriColors.muted,
    fontSize: 10,
  },
  chipTextSelected: {
    color: AgriColors.forest,
    fontWeight: '600',
  },
  message: {
    marginTop: 2,
    color: '#A33B32',
    fontSize: 12,
    lineHeight: 17,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 9,
    paddingBottom: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: AgriColors.border,
    backgroundColor: AgriColors.canvas,
  },
  submitButton: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: AgriColors.forest,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  submitText: {
    color: AgriColors.paper,
    fontSize: 12,
    fontWeight: '700',
  },
  submitArrow: {
    color: AgriColors.paper,
    fontSize: 22,
    lineHeight: 24,
  },
  pressed: {
    opacity: 0.82,
  },
});
