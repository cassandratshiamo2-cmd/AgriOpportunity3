import { useRouter } from 'expo-router';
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

type Profile = {
  fullName: string;
  educationLevel: string | null;
  institution: string | null;
  fieldOfStudy: string | null;
  interests: string[];
  skills: string[];
  location: string | null;
};
type ProfileResponse = { profile: Profile; completion: number };
type ProfileRequest =
  | { ownerId: string; status: 'ready'; profile: Profile; completion: number }
  | { ownerId: string; status: 'error'; error: string };
type ProfileDraft = {
  fullName: string;
  educationLevel: string;
  institution: string;
  fieldOfStudy: string;
  interests: string;
  skills: string;
  location: string;
};

function toDraft(profile: Profile): ProfileDraft {
  return {
    fullName: profile.fullName,
    educationLevel: profile.educationLevel ?? '',
    institution: profile.institution ?? '',
    fieldOfStudy: profile.fieldOfStudy ?? '',
    interests: profile.interests.join(', '),
    skills: profile.skills.join(', '),
    location: profile.location ?? '',
  };
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '•';
}

function listSummary(values: string[], empty: string): string {
  return values.length > 0 ? values.join(', ') : empty;
}

function parseList(value: string): string[] {
  return [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean))];
}

export default function ProfileScreen() {
  const router = useRouter();
  const { user, isLoading: isAuthLoading, signOut } = useAuth();
  const [profileRequest, setProfileRequest] = useState<ProfileRequest | null>(null);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isPrivacyExpanded, setIsPrivacyExpanded] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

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
  }, [isAuthLoading, reloadKey, user]);

  const currentRequest = user && profileRequest?.ownerId === user.id ? profileRequest : null;
  const profile = currentRequest?.status === 'ready' ? currentRequest.profile : null;
  const completion = currentRequest?.status === 'ready' ? currentRequest.completion : 0;
  const loadError = currentRequest?.status === 'error' ? currentRequest.error : null;
  const isLoading = isAuthLoading || Boolean(user && !currentRequest);
  const name = profile?.fullName.trim() || '';
  const educationSummary = useMemo(() => {
    if (!profile) return '';
    return [
      profile.educationLevel,
      profile.institution,
      profile.fieldOfStudy,
    ].filter(Boolean).join(' · ');
  }, [profile]);

  function updateDraft(key: keyof ProfileDraft, value: string) {
    setDraft((current) => current ? { ...current, [key]: value } : current);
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

    setIsSaving(true);
    setActionError(null);
    try {
      const result = await authenticatedApiRequest<ProfileResponse>('/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: draft.fullName.trim(),
          educationLevel: draft.educationLevel.trim() || null,
          institution: draft.institution.trim() || null,
          fieldOfStudy: draft.fieldOfStudy.trim() || null,
          interests: parseList(draft.interests),
          skills: parseList(draft.skills),
          location: draft.location.trim() || null,
        }),
      });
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
          <Text style={styles.title}>Profile</Text>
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
                    {isEditing ? 'Save' : 'Edit'}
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
        ) : profile ? (
          <>
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <View style={styles.summaryCard}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{initials(name)}</Text>
                </View>
                <Text style={styles.profileName}>{name || 'Name not added'}</Text>
                <Text style={styles.profileCaption}>Your AgriOpportunity profile</Text>
                <View style={styles.completionRow}>
                  <Text style={styles.completionText}>Profile {completion}% complete</Text>
                </View>
                <View
                  accessibilityRole="progressbar"
                  accessibilityValue={{ min: 0, max: 100, now: completion }}
                  style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${completion}%` }]} />
                </View>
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
                  editContent={
                    <ProfileInput
                      label="Full name"
                      value={draft?.fullName ?? ''}
                      onChangeText={(value) => updateDraft('fullName', value)}
                      autoComplete="name"
                    />
                  }
                />
                <View style={styles.divider} />
                <ProfileRow
                  icon={<EducationIcon />}
                  title="Education & qualifications"
                  subtitle={educationSummary || 'Add your education details'}
                  editing={isEditing}
                  editContent={(
                    <>
                      <ProfileInput
                        label="Education level"
                        value={draft?.educationLevel ?? ''}
                        onChangeText={(value) => updateDraft('educationLevel', value)}
                        placeholder="Education level"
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
                    </>
                  )}
                />
                <View style={styles.divider} />
                <ProfileRow
                  icon={<SkillsIcon />}
                  title="Skills & interests"
                  subtitle={[
                    listSummary(profile.skills, ''),
                    listSummary(profile.interests, ''),
                  ].filter(Boolean).join(' · ') || 'Add your skills and interests'}
                  editing={isEditing}
                  editContent={(
                    <>
                      <ProfileInput
                        label="Skills"
                        value={draft?.skills ?? ''}
                        onChangeText={(value) => updateDraft('skills', value)}
                        placeholder="Separate items with commas"
                      />
                      <ProfileInput
                        label="Interests"
                        value={draft?.interests ?? ''}
                        onChangeText={(value) => updateDraft('interests', value)}
                        placeholder="Separate items with commas"
                      />
                    </>
                  )}
                />
                <View style={styles.divider} />
                <ProfileRow
                  icon={<LocationIcon />}
                  title="Opportunity preferences"
                  subtitle={profile.location || 'Add a preferred location'}
                  editing={isEditing}
                  editContent={(
                    <ProfileInput
                      label="Preferred location"
                      value={draft?.location ?? ''}
                      onChangeText={(value) => updateDraft('location', value)}
                      placeholder="Preferred location"
                    />
                  )}
                />
                <View style={styles.divider} />
                <ProfileRow
                  icon={<BellIcon />}
                  title="Notification preferences"
                  subtitle="View deadline and match alerts"
                  onPress={() => router.push('/alerts')}
                />
              </View>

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
                  <ActivityIndicator size="small" color="#B5423D" />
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
  ...props
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  autoComplete?: 'name';
}) {
  return (
    <View style={styles.inputGroup}>
      <Text style={styles.inputLabel}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        placeholderTextColor={AgriColors.muted}
        style={styles.input}
      />
    </View>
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

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: AgriColors.canvas,
  },
  screen: {
    flex: 1,
    width: '100%',
    maxWidth: 430,
    alignSelf: 'center',
    backgroundColor: AgriColors.canvas,
  },
  header: {
    minHeight: 55,
    paddingHorizontal: 15,
    backgroundColor: AgriColors.paper,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    color: AgriColors.text,
    fontSize: 17,
    lineHeight: 21,
    fontWeight: '700',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  editButton: {
    minWidth: 39,
    minHeight: 30,
    paddingHorizontal: 9,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 9,
    backgroundColor: AgriColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editText: {
    color: AgriColors.success,
    fontSize: 8,
    fontWeight: '700',
  },
  saveButton: {
    borderColor: AgriColors.forest,
    backgroundColor: AgriColors.forest,
  },
  saveText: {
    color: AgriColors.paper,
  },
  cancelButton: {
    minHeight: 30,
    paddingHorizontal: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    color: AgriColors.muted,
    fontSize: 8,
    fontWeight: '600',
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 13,
    paddingTop: 9,
    paddingBottom: 10,
  },
  summaryCard: {
    minHeight: 112,
    marginBottom: 9,
    paddingHorizontal: 13,
    paddingTop: 10,
    paddingBottom: 10,
    borderRadius: 13,
    backgroundColor: AgriColors.forest,
    alignItems: 'center',
  },
  avatar: {
    width: 36,
    height: 36,
    marginBottom: 5,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.leaf,
  },
  avatarText: {
    color: AgriColors.forest,
    fontSize: 9,
    fontWeight: '800',
  },
  profileName: {
    maxWidth: '100%',
    color: AgriColors.paper,
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  profileCaption: {
    marginTop: 1,
    color: '#C8D9D0',
    fontSize: 6,
    lineHeight: 9,
  },
  completionRow: {
    width: '100%',
    marginTop: 6,
  },
  completionText: {
    color: '#DDE8E1',
    fontSize: 6,
    lineHeight: 8,
  },
  progressTrack: {
    width: '100%',
    height: 3,
    marginTop: 3,
    overflow: 'hidden',
    borderRadius: 2,
    backgroundColor: '#315F50',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: AgriColors.leaf,
  },
  groupCard: {
    marginBottom: 8,
    paddingHorizontal: 7,
    borderWidth: 1,
    borderColor: '#E8ECE7',
    borderRadius: 12,
    backgroundColor: AgriColors.paper,
  },
  row: {
    minHeight: 38,
    paddingVertical: 6,
    justifyContent: 'center',
  },
  rowPressed: {
    opacity: 0.72,
  },
  rowTop: {
    minHeight: 26,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  iconTile: {
    width: 22,
    height: 22,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EDF5E1',
  },
  rowCopy: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    color: '#223A32',
    fontSize: 7,
    lineHeight: 10,
    fontWeight: '700',
  },
  rowSubtitle: {
    marginTop: 1,
    color: AgriColors.muted,
    fontSize: 6,
    lineHeight: 8,
  },
  chevron: {
    color: '#6A7B73',
    fontSize: 16,
    lineHeight: 18,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 29,
    backgroundColor: '#E9EEEA',
  },
  editFields: {
    paddingLeft: 29,
    paddingTop: 6,
    paddingBottom: 2,
    gap: 7,
  },
  inputGroup: {
    gap: 3,
  },
  inputLabel: {
    color: AgriColors.muted,
    fontSize: 7,
    fontWeight: '600',
  },
  input: {
    minHeight: 33,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 8,
    backgroundColor: '#FBFCFA',
    color: AgriColors.text,
    fontSize: 9,
  },
  privacyCopy: {
    paddingLeft: 29,
    paddingRight: 7,
    paddingBottom: 9,
    color: AgriColors.muted,
    fontSize: 7,
    lineHeight: 11,
  },
  inlineError: {
    marginBottom: 8,
    color: '#A93636',
    fontSize: 8,
    lineHeight: 12,
  },
  logoutButton: {
    minHeight: 31,
    marginTop: 1,
    borderWidth: 1,
    borderColor: '#F1CFCA',
    borderRadius: 8,
    backgroundColor: '#FFF9F8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: {
    color: '#B5423D',
    fontSize: 8,
    fontWeight: '700',
  },
  bottomSpace: {
    height: 72,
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
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  stateDescription: {
    maxWidth: 260,
    marginTop: 6,
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 14,
    textAlign: 'center',
  },
  stateText: {
    marginTop: 10,
    color: AgriColors.muted,
    fontSize: 9,
  },
  primaryButton: {
    minHeight: 34,
    marginTop: 13,
    paddingHorizontal: 18,
    borderRadius: 9,
    backgroundColor: AgriColors.forest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: AgriColors.paper,
    fontSize: 9,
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
    backgroundColor: '#72AF63',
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
