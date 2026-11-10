import { Link, useRouter } from 'expo-router';
import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AgriColors } from '@/constants/agrio-design';
import { useAuth } from '@/services/auth-context';
import { authenticatedApiRequest } from '@/services/api';
import { navigateAfterAuthentication } from '@/services/profile-setup-submission';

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

export function AuthScreen({ mode }: AuthScreenProps) {
  const router = useRouter();
  const { signIn, signUp } = useAuth();
  const isRegister = mode === 'register';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetryingProfile, setIsRetryingProfile] = useState(false);
  const [profileCheckError, setProfileCheckError] = useState<string | null>(null);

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
    if ((isRegister && !name.trim()) || !email.trim() || !password) {
      setMessage('Please complete all required fields.');
      return;
    }

    if (isRegister && !consent) {
      setMessage('Please agree to the privacy notice to continue.');
      return;
    }

    setIsSubmitting(true);
    setMessage('');
    try {
      if (isRegister) {
        await signUp({ fullName: name.trim(), email: email.trim(), password, privacyConsent: true });
        await navigateAfterAuthentication(
          mode,
          undefined,
          (destination) => router.replace(destination),
        );
      } else {
        await signIn(email.trim(), password);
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
            <Text style={styles.headerTitle}>{isRegister ? 'Create account' : 'Welcome back'}</Text>
            <Text style={styles.headerSubtitle}>
              {isRegister ? "Let's find the right opportunity for you." : 'Log in to continue your journey.'}
            </Text>
          </View>
        </View>

        <View style={styles.form}>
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
          </View>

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

          <Link href={isRegister ? '/login' : '/register'} asChild>
            <Pressable style={styles.switchLink}>
              <Text style={styles.switchText}>
                {isRegister ? 'Already have an account? Log in' : 'New to AgriOpportunity? Create an account'}
              </Text>
            </Pressable>
          </Link>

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
  autoComplete: 'name' | 'email';
  keyboardType?: 'email-address';
  autoCapitalize?: 'none';
};

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  autoComplete,
  keyboardType,
  autoCapitalize,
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
  fieldGroup: {
    marginBottom: 13,
  },
  label: {
    color: '#33443E',
    fontSize: 9,
    fontWeight: '600',
    marginBottom: 5,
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
    color: '#A0443D',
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
    backgroundColor: '#EDF5DF',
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
    color: '#637265',
    fontSize: 8,
  },
  pressed: {
    opacity: 0.82,
  },
});
