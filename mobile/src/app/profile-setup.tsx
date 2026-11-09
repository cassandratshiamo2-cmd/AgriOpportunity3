import { router } from 'expo-router';
import { useEffect, useState } from 'react';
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
import { authenticatedApiRequest } from '@/services/api';

const educationLevels = [
  'Secondary school',
  'Certificate',
  'Diploma',
  "Bachelor's degree",
  'Honours degree',
  'Postgraduate',
  'Other',
];

const skillOptions = [
  'Crop production',
  'Teamwork',
  'Data capture',
  'Farm operations',
  'Communication',
];

const interestOptions = [
  'Sustainable farming',
  'Agribusiness',
  'Food security',
  'Technology',
];

const opportunityTypes = [
  'All relevant opportunities',
  'Bursary',
  'Internship',
  'Learnership',
  'Graduate placement',
  'Programme',
  'Job',
];

type Profile = {
  fullName: string;
  educationLevel: string | null;
  institution: string | null;
  fieldOfStudy: string | null;
  interests: string[];
  skills: string[];
  location: string | null;
};

type ProfileResponse = { profile: Profile };

export default function ProfileSetupScreen() {
  const [educationLevel, setEducationLevel] = useState('');
  const [fieldOfStudy, setFieldOfStudy] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [interests, setInterests] = useState<string[]>([]);
  const [opportunityType, setOpportunityType] = useState(opportunityTypes[0]);
  const [location, setLocation] = useState('');
  const [openPicker, setOpenPicker] = useState<'education' | 'type' | null>(null);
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
        setFieldOfStudy(profile.fieldOfStudy ?? '');
        setSkills(profile.skills);
        setInterests(profile.interests);
        setLocation(profile.location ?? '');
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

  async function findMatches() {
    if (!educationLevel || !fieldOfStudy.trim()) {
      setMessage('Add your education level and field of study to continue.');
      return;
    }

    setIsSaving(true);
    setMessage(null);
    try {
      await authenticatedApiRequest('/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          educationLevel,
          fieldOfStudy: fieldOfStudy.trim(),
          skills,
          interests,
          location: location.trim() || null,
        }),
      });
      router.replace({
        pathname: '/(tabs)/explore',
        params: {
          recommended: 'true',
          ...(opportunityType !== opportunityTypes[0] ? { category: opportunityType } : {}),
        },
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to save your profile.');
    } finally {
      setIsSaving(false);
    }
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
                {educationLevels.map((level) => (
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
            <Text style={styles.label}>Qualification or field of study</Text>
            <TextInput
              accessibilityLabel="Qualification or field of study"
              value={fieldOfStudy}
              onChangeText={setFieldOfStudy}
              placeholder="e.g. Diploma in Agricultural Management"
              placeholderTextColor={AgriColors.muted}
              style={styles.input}
            />
          </View>

          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Skills</Text>
              <Text style={styles.helper}>Select all that apply</Text>
            </View>
            <View style={styles.chipList}>
              {skillOptions.map((skill) => (
                <ChoiceChip
                  key={skill}
                  label={skill}
                  selected={skills.includes(skill)}
                  onPress={() => toggleValue(skills, skill, setSkills)}
                />
              ))}
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Interests</Text>
            <View style={styles.chipList}>
              {interestOptions.map((interest) => (
                <ChoiceChip
                  key={interest}
                  label={interest}
                  selected={interests.includes(interest)}
                  onPress={() => toggleValue(interests, interest, setInterests)}
                />
              ))}
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Preferred opportunity types</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Preferred opportunity types"
              onPress={() => setOpenPicker(openPicker === 'type' ? null : 'type')}
              style={styles.select}>
              <Text style={styles.selectText}>{opportunityType}</Text>
              <Text style={styles.chevron}>⌄</Text>
            </Pressable>
            {openPicker === 'type' && (
              <View style={styles.options}>
                {opportunityTypes.map((type) => (
                  <Pressable
                    key={type}
                    accessibilityRole="button"
                    onPress={() => {
                      setOpportunityType(type);
                      setOpenPicker(null);
                    }}
                    style={styles.option}>
                    <Text style={styles.optionText}>{type}</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Preferred location</Text>
            <Text style={styles.helper}>Optional</Text>
            <TextInput
              accessibilityLabel="Preferred location"
              value={location}
              onChangeText={setLocation}
              placeholder="e.g. Gauteng, South Africa"
              placeholderTextColor={AgriColors.muted}
              style={styles.input}
            />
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
