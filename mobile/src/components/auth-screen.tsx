import { Link, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AgriColors } from '@/constants/agrio-design';
import type { AccountType } from '@/services/account-type-preference';
import { useAuth } from '@/services/auth-context';
import type { AuthUser } from '@/services/auth-context';
import { apiRequest, authenticatedApiRequest } from '@/services/api';
import { getLoginRoleVerificationError } from '@/services/login-role-verification';
import { navigateAfterAuthentication } from '@/services/profile-setup-submission';
import {
  getRegistrationPasswordError,
  registrationPasswordMinimumLength,
} from '@/services/registration-validation';

type Profile = {
  educationLevel: string | null;
  institution: string | null;
  fieldOfStudy: string | null;
  skills: string[];
  interests: string[];
  location: string | null;
};

type AuthScreenProps = {
  mode: 'login' | 'register';
};

type AdminRegistrationAvailability = 'checking' | 'enabled' | 'disabled' | 'unavailable';

export function AuthScreen({ mode }: AuthScreenProps) {
  const router = useRouter();
  const {
    accountType,
    signIn,
    setAccountType,
    verifyCurrentUser,
    confirmVerifiedUser,
    signUp,
    signOut,
  } = useAuth();
  const isRegister = mode === 'register';
  const isAdministratorRegistration = isRegister && accountType === 'admin';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetryingProfile, setIsRetryingProfile] = useState(false);
  const [profileCheckError, setProfileCheckError] = useState<string | null>(null);
  const [adminRegistrationAvailability, setAdminRegistrationAvailability] =
    useState<AdminRegistrationAvailability>('checking');

  useEffect(() => {
    if (!isAdministratorRegistration) return;

    let active = true;
    setAdminRegistrationAvailability('checking');
    void apiRequest<{ enabled: boolean }>('/auth/admin-registration-status')
      .then((response) => {
        if (typeof response.enabled !== 'boolean') {
          throw new Error('The administrator registration status was invalid.');
        }
        if (active) {
          setAdminRegistrationAvailability(response.enabled ? 'enabled' : 'disabled');
        }
      })
      .catch(() => {
        if (active) setAdminRegistrationAvailability('unavailable');
      });

    return () => {
      active = false;
    };
  }, [isAdministratorRegistration]);

  async function rejectSignIn(reason: string) {
    try {
      await signOut();
      setMessage(reason);
    } catch (error) {
      setMessage(
        `${reason} Sign-out could not be confirmed: ${
          error instanceof Error ? error.message : 'Please try again.'
        }`,
      );
    }
  }

  async function chooseAccountType(nextAccountType: AccountType) {
    try {
      await setAccountType(nextAccountType);
      setMessage('');
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Unable to save the selected account type.',
      );
    }
  }

  async function continueAfterAuthentication() {
    setProfileCheckError(null);
    try {
      await navigateAfterAuthentication(
        mode,
        () => authenticatedApiRequest<{ profile: Profile }>('/profile'),
        (destination) => router.replace(destination),
      );
    } catch (error) {
      setProfileCheckError(
        error instanceof Error
          ? `You are signed in, but your profile could not be checked. ${error.message}`
          : 'You are signed in, but your profile could not be checked. Please try again.',
      );
    }
  }

  async function submit() {
    if (
      isAdministratorRegistration &&
      adminRegistrationAvailability !== 'enabled'
    ) {
      setMessage(
        adminRegistrationAvailability === 'disabled'
          ? 'Administrator registration is restricted to accounts provisioned by the system administrator.'
          : 'Administrator registration availability could not be verified. Please try again later.',
      );
      return;
    }
    if ((isRegister && !name.trim()) || !email.trim() || !password) {
      setMessage('Please complete all required fields.');
      return;
    }

    if (isRegister) {
      const passwordError = getRegistrationPasswordError(password);
      if (passwordError) {
        setMessage(passwordError);
        return;
      }
    }

    if (isRegister && !consent) {
      setMessage('Please agree to the privacy notice to continue.');
      return;
    }

    if (isRegister && password !== confirmPassword) {
      setMessage('Passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    setMessage('');
    try {
      if (isRegister) {
        await signUp(
          { fullName: name.trim(), email: email.trim(), password, privacyConsent: true },
          accountType,
        );
        if (accountType === 'admin') {
          router.replace('/admin-dashboard');
        } else {
          await navigateAfterAuthentication(
            mode,
            undefined,
            (destination) => router.replace(destination),
          );
        }
      } else {
        const signedInUser = await signIn(email.trim(), password);
        let currentUser: AuthUser;
        try {
          currentUser = await verifyCurrentUser();
        } catch (error) {
          await rejectSignIn(
            `Account access could not be verified. ${
              error instanceof Error ? error.message : 'Please try again.'
            }`,
          );
          return;
        }
        const roleError = getLoginRoleVerificationError(
          accountType,
          signedInUser,
          currentUser,
        );
        if (roleError) {
          await rejectSignIn(roleError);
          return;
        }
        confirmVerifiedUser(currentUser);
        if (currentUser.role === 'admin') {
          router.replace('/admin-dashboard');
          return;
        }
        await continueAfterAuthentication();
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to complete sign in.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function retryProfileCheck() {
    if (isRetryingProfile) return;
    setIsRetryingProfile(true);
    await continueAfterAuthentication();
    setIsRetryingProfile(false);
  }

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Link href="/" asChild>
            <Pressable accessibilityRole="button" accessibilityLabel="Back to welcome" style={styles.backButton}>
              <Text style={styles.backIcon}>‹</Text>
            </Pressable>
          </Link>
          <View style={styles.headerCopy}>
            <Text style={styles.headerTitle}>
              {isAdministratorRegistration
                ? 'Administrator registration'
                : isRegister
                  ? 'Create user account'
                  : 'Welcome back'}
            </Text>
            <Text style={styles.headerSubtitle}>
              {isAdministratorRegistration
                ? adminRegistrationAvailability === 'enabled'
                  ? 'Create your AgriOpportunity administrator account.'
                  : adminRegistrationAvailability === 'disabled'
                    ? 'Administrator access is restricted to provisioned accounts.'
                    : adminRegistrationAvailability === 'checking'
                      ? 'Checking administrator registration availability...'
                      : 'Administrator registration availability could not be verified.'
                : isRegister
                  ? 'Create your AgriOpportunity user account.'
                : 'Choose how you want to log in.'}
            </Text>
          </View>
        </View>

        <View style={styles.form}>
          <View style={styles.accountTypeBadge}>
            <Text style={styles.accountTypeText}>
              Account type: {accountType === 'admin' ? 'Administrator' : 'User'}
            </Text>
          </View>
          {!isRegister && (
            <View style={styles.loginChoiceGroup}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: accountType === 'user' }}
                onPress={() => void chooseAccountType('user')}
                style={({ pressed }) => [
                  styles.loginChoice,
                  accountType === 'user' && styles.loginChoiceSelected,
                  pressed && styles.pressed,
                ]}>
                <Text style={[
                  styles.loginChoiceText,
                  accountType === 'user' && styles.loginChoiceTextSelected,
                ]}>
                  Login as User
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: accountType === 'admin' }}
                onPress={() => void chooseAccountType('admin')}
                style={({ pressed }) => [
                  styles.loginChoice,
                  accountType === 'admin' && styles.loginChoiceSelected,
                  pressed && styles.pressed,
                ]}>
                <Text style={[
                  styles.loginChoiceText,
                  accountType === 'admin' && styles.loginChoiceTextSelected,
                ]}>
                  Login as Administrator
                </Text>
              </Pressable>
            </View>
          )}
          {isAdministratorRegistration && adminRegistrationAvailability !== 'enabled' ? (
            <View style={styles.adminRegistrationNotice}>
              <Text style={styles.adminRegistrationTitle}>
                {adminRegistrationAvailability === 'disabled'
                  ? 'Administrator registration is restricted'
                  : adminRegistrationAvailability === 'checking'
                    ? 'Checking registration availability'
                    : 'Administrator registration is unavailable'}
              </Text>
              <Text style={styles.adminRegistrationText}>
                {adminRegistrationAvailability === 'disabled'
                  ? 'Public registration cannot grant administrator privileges. New administrator accounts must be provisioned by the system operator.'
                  : adminRegistrationAvailability === 'checking'
                    ? 'Checking whether public administrator registration is enabled.'
                    : 'The server setting could not be verified. Public administrator registration is unavailable.'}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.replace('/login')}
                style={({ pressed }) => [styles.submitButton, pressed && styles.pressed]}>
                <Text style={styles.submitButtonText}>Continue to Administrator Login</Text>
              </Pressable>
            </View>
          ) : (
            <>
              {isRegister && (
                <Field
                  label="Full name"
                  value={name}
                  onChangeText={setName}
                  placeholder="Your full name"
                  autoComplete="name"
                />
              )}
              <Field
                label="Email address"
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                autoComplete="email"
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Password</Text>
                <View style={styles.passwordRow}>
                  <TextInput
                    value={password}
                    onChangeText={setPassword}
                    placeholder="Enter your password"
                    placeholderTextColor={AgriColors.muted}
                    secureTextEntry={!passwordVisible}
                    autoComplete={isRegister ? 'new-password' : 'current-password'}
                    style={[styles.input, styles.passwordInput]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
                    onPress={() => setPasswordVisible(!passwordVisible)}
                    hitSlop={8}>
                    <Text style={styles.passwordToggle}>{passwordVisible ? 'Hide' : 'Show'}</Text>
                  </Pressable>
                </View>
                {isRegister ? (
                  <Text style={styles.passwordHint}>
                    Password must be at least {registrationPasswordMinimumLength} characters.
                  </Text>
                ) : null}
              </View>

              {isRegister && (
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Confirm password</Text>
                  <View style={styles.passwordRow}>
                    <TextInput
                      accessibilityLabel="Confirm password"
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      placeholder="Re-enter your password"
                      placeholderTextColor={AgriColors.muted}
                      secureTextEntry={!confirmPasswordVisible}
                      autoComplete="new-password"
                      style={[styles.input, styles.passwordInput]}
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        confirmPasswordVisible
                          ? 'Hide confirm password'
                          : 'Show confirm password'
                      }
                      onPress={() => setConfirmPasswordVisible(!confirmPasswordVisible)}
                      hitSlop={8}>
                      <Text style={styles.passwordToggle}>
                        {confirmPasswordVisible ? 'Hide' : 'Show'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              )}

              {isRegister && (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: consent }}
                  onPress={() => setConsent(!consent)}
                  style={styles.consentRow}>
                  <View style={[styles.checkbox, consent && styles.checkboxChecked]}>
                    {consent && <Text style={styles.checkmark}>✓</Text>}
                  </View>
                  <Text style={styles.consentText}>
                    I agree to the Privacy Notice and consent to my profile information being used for
                    opportunity matching.
                  </Text>
                </Pressable>
              )}

              <Pressable
                accessibilityRole="button"
                disabled={isSubmitting || (profileCheckError !== null && !isRegister)}
                onPress={() => void submit()}
                style={({ pressed }) => [
                  styles.submitButton,
                  (pressed || isSubmitting || (profileCheckError !== null && !isRegister)) &&
                    styles.pressed,
                ]}>
                <Text style={styles.submitButtonText}>
                  {isSubmitting ? 'Please wait…' : isRegister ? 'Create Account' : 'Log In'}
                </Text>
              </Pressable>

              {message ? <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text> : null}
              {profileCheckError ? (
                <View>
                  <Text accessibilityLiveRegion="polite" style={styles.message}>
                    {profileCheckError}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    disabled={isRetryingProfile}
                    onPress={() => void retryProfileCheck()}
                    style={({ pressed }) => [
                      styles.switchLink,
                      (pressed || isRetryingProfile) && styles.pressed,
                    ]}>
                    {isRetryingProfile ? (
                      <Text style={styles.switchText}>Checking profile…</Text>
                    ) : (
                      <Text style={styles.switchText}>Retry profile check</Text>
                    )}
                  </Pressable>
                </View>
              ) : null}
            </>
          )}

          {isRegister ? (
            <Link href="/login" asChild>
              <Pressable style={styles.switchLink}>
                <Text style={styles.switchText}>
                  Already have an account? Login as {accountType === 'admin' ? 'Administrator' : 'User'}
                </Text>
              </Pressable>
            </Link>
          ) : null}

          <View style={styles.privacyNote}>
            <Text style={styles.privacyCheck}>✓</Text>
            <Text style={styles.privacyText}>Your details stay private and can be changed at any time.</Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

type FieldProps = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  autoComplete: 'name' | 'email' | 'new-password';
  keyboardType?: 'email-address';
  autoCapitalize?: 'none';
  secureTextEntry?: boolean;
};

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  autoComplete,
  keyboardType,
  autoCapitalize,
  secureTextEntry,
}: FieldProps) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={AgriColors.muted}
        autoComplete={autoComplete}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        secureTextEntry={secureTextEntry}
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    backgroundColor: AgriColors.canvas,
  },
  scrollContent: {
    flexGrow: 1,
  },
  header: {
    minHeight: 76,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: AgriColors.paper,
  },
  backButton: {
    width: 30,
    height: 30,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: AgriColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backIcon: {
    color: AgriColors.forest,
    fontSize: 24,
    lineHeight: 26,
    marginTop: -3,
  },
  headerCopy: {
    flex: 1,
  },
  headerTitle: {
    color: AgriColors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  headerSubtitle: {
    color: AgriColors.muted,
    fontSize: 10,
    marginTop: 2,
  },
  form: {
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  accountTypeBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 9,
    paddingVertical: 5,
    marginBottom: 12,
    borderRadius: 8,
    backgroundColor: '#EAF3F5',
  },
  accountTypeText: {
    color: AgriColors.forest,
    fontSize: 9,
    fontWeight: '700',
  },
  loginChoiceGroup: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 15,
  },
  loginChoice: {
    flex: 1,
    minHeight: 40,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.paper,
  },
  loginChoiceSelected: {
    borderColor: AgriColors.forest,
    backgroundColor: AgriColors.forest,
  },
  loginChoiceText: {
    color: AgriColors.forest,
    fontSize: 9,
    fontWeight: '700',
    textAlign: 'center',
  },
  loginChoiceTextSelected: {
    color: AgriColors.paper,
  },
  adminRegistrationNotice: {
    padding: 14,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    backgroundColor: AgriColors.paper,
  },
  adminRegistrationTitle: {
    color: AgriColors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  adminRegistrationText: {
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 16,
    marginTop: 6,
  },
  fieldGroup: {
    marginBottom: 13,
  },
  label: {
    color: '#172024',
    fontSize: 9,
    fontWeight: '600',
    marginBottom: 5,
  },
  passwordHint: {
    color: AgriColors.muted,
    fontSize: 9,
    lineHeight: 14,
    marginTop: 5,
  },
  input: {
    minHeight: 40,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 8,
    backgroundColor: AgriColors.paper,
    color: AgriColors.text,
    fontSize: 10,
  },
  passwordInput: {
    flex: 1,
    minHeight: 38,
    borderWidth: 0,
    backgroundColor: 'transparent',
  },
  passwordRow: {
    minHeight: 40,
    paddingRight: 10,
    paddingLeft: 0,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 8,
    backgroundColor: AgriColors.paper,
    flexDirection: 'row',
    alignItems: 'center',
  },
  passwordToggle: {
    color: AgriColors.muted,
    fontSize: 9,
  },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    marginBottom: 12,
  },
  checkbox: {
    width: 12,
    height: 12,
    borderWidth: 1,
    borderColor: AgriColors.muted,
    borderRadius: 2,
    marginTop: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    borderColor: AgriColors.success,
    backgroundColor: AgriColors.success,
  },
  checkmark: {
    color: AgriColors.paper,
    fontSize: 9,
    lineHeight: 10,
  },
  consentText: {
    flex: 1,
    color: AgriColors.muted,
    fontSize: 8,
    lineHeight: 12,
  },
  submitButton: {
    minHeight: 43,
    borderRadius: 9,
    backgroundColor: AgriColors.forest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitButtonText: {
    color: AgriColors.paper,
    fontSize: 10,
    fontWeight: '700',
  },
  message: {
    color: '#172024',
    fontSize: 10,
    lineHeight: 15,
    marginTop: 9,
  },
  switchLink: {
    minHeight: 37,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchText: {
    color: AgriColors.success,
    fontSize: 9,
    fontWeight: '600',
    textAlign: 'center',
  },
  privacyNote: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#EAF3F5',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  privacyCheck: {
    color: AgriColors.success,
    fontSize: 12,
  },
  privacyText: {
    flex: 1,
    color: '#52646A',
    fontSize: 8,
  },
  pressed: {
    opacity: 0.82,
  },
});
