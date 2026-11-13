import { Image } from 'expo-image';
import { Redirect, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { AgriColors } from '@/constants/agrio-design';
import { useAuth } from '@/services/auth-context';

function subscribeToHydration() {
  return () => {};
}

function getClientHydrationSnapshot() {
  return true;
}

function getServerHydrationSnapshot() {
  return false;
}

export default function WelcomeScreen() {
  const { user, isLoading, isSessionVerified, accountType, setAccountType, error } = useAuth();
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const { height } = useWindowDimensions();
  const hasHydrated = useSyncExternalStore(
    subscribeToHydration,
    getClientHydrationSnapshot,
    getServerHydrationSnapshot
  );

  const heroHeight =
    Platform.OS === 'web' && !hasHydrated ? 315 : Math.min(height * 0.41, 360);

  async function openAuth(account: 'user' | 'admin', destination: '/login' | '/register') {
    try {
      await setAccountType(account);
      setSelectionError(null);
      router.push(destination);
    } catch (selectionFailure) {
      setSelectionError(
        selectionFailure instanceof Error
          ? selectionFailure.message
          : 'Unable to save the selected account type.',
      );
    }
  }

  if (isLoading) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator color={AgriColors.forest} />
      </View>
    );
  }
  if (user && isSessionVerified) {
    return <Redirect href={user.role === 'admin' ? '/admin-dashboard' : '/(tabs)/home'} />;
  }

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <View style={[styles.hero, { height: heroHeight }]}>
        <Image
          source={require('@/assets/images/welcome-farmer.webp')}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          contentPosition="center"
          accessibilityLabel="Farmer tending crops in a green field"
        />
        <View style={styles.heroShade} />
        <View style={styles.brand}>
          <View style={styles.brandMark}>
            <View style={styles.leaf} />
            <View style={styles.leafStem} />
          </View>
          <Text style={styles.brandName}>AgriOpportunity</Text>
        </View>
        <Text style={styles.photoCredit}>Photo: Richard Nyoni / Unsplash</Text>
      </View>

      <ScrollView
        style={styles.contentScroll}
        contentContainerStyle={styles.content}
        bounces={false}
        showsVerticalScrollIndicator={false}>
        <Text style={styles.eyebrow}>GROW YOUR FUTURE</Text>
        <Text style={styles.title}>Find opportunities that match your future.</Text>
        <Text style={styles.description}>
          Discover bursaries, internships, learnerships, graduate programmes and jobs — all in one
          place.
        </Text>

        <Text style={styles.accountPrompt}>Choose your account type</Text>
        <View style={styles.accountChoices}>
          <View style={[
            styles.accountCard,
            accountType === 'user' && styles.accountCardSelected,
          ]}>
            <Text style={styles.accountTitle}>User</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void openAuth('user', '/login')}
              style={({ pressed }) => [styles.accountButton, pressed && styles.pressed]}>
              <Text style={styles.accountButtonText}>User Login</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void openAuth('user', '/register')}
              style={({ pressed }) => [styles.accountButton, styles.accountButtonSecondary, pressed && styles.pressed]}>
              <Text style={styles.accountButtonSecondaryText}>Register as User</Text>
            </Pressable>
          </View>
          <View style={[
            styles.accountCard,
            accountType === 'admin' && styles.accountCardSelected,
          ]}>
            <Text style={styles.accountTitle}>Administrator</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void openAuth('admin', '/login')}
              style={({ pressed }) => [styles.accountButton, pressed && styles.pressed]}>
              <Text style={styles.accountButtonText}>Administrator Login</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void openAuth('admin', '/register')}
              style={({ pressed }) => [styles.accountButton, styles.accountButtonSecondary, pressed && styles.pressed]}>
              <Text style={styles.accountButtonSecondaryText}>Register as Administrator</Text>
            </Pressable>
          </View>
        </View>
        {selectionError || error ? (
          <Text accessibilityLiveRegion="polite" style={styles.selectionError}>
            {selectionError ?? error}
          </Text>
        ) : null}

        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/(tabs)/home')}
          style={({ pressed }) => [styles.demoLink, pressed && styles.pressed]}>
          <Text style={styles.demoText}>Continue with demo</Text>
        </Pressable>

        <Text style={styles.trustNote}>Trusted guidance for young agricultural talent.</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  loadingScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.canvas,
  },
  screen: {
    flex: 1,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    backgroundColor: AgriColors.paper,
  },
  hero: {
    width: '100%',
    overflow: 'hidden',
    backgroundColor: AgriColors.forest,
  },
  heroShade: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(7, 29, 22, 0.18)',
  },
  brand: {
    position: 'absolute',
    top: 46,
    left: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandMark: {
    width: 22,
    height: 22,
    borderRadius: 6,
    backgroundColor: AgriColors.leaf,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaf: {
    width: 11,
    height: 7,
    borderTopLeftRadius: 8,
    borderBottomRightRadius: 8,
    backgroundColor: AgriColors.forest,
    transform: [{ rotate: '-35deg' }],
  },
  leafStem: {
    position: 'absolute',
    width: 1,
    height: 10,
    backgroundColor: AgriColors.forest,
    transform: [{ rotate: '38deg' }],
  },
  brandName: {
    color: AgriColors.paper,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  photoCredit: {
    position: 'absolute',
    bottom: 8,
    right: 12,
    color: AgriColors.paper,
    fontSize: 7,
    textShadowColor: 'rgba(0, 0, 0, 0.65)',
    textShadowRadius: 3,
  },
  contentScroll: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingTop: 23,
    paddingBottom: 22,
  },
  eyebrow: {
    color: AgriColors.success,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.65,
    marginBottom: 10,
  },
  title: {
    color: AgriColors.text,
    fontSize: 24,
    fontWeight: '700',
    lineHeight: 27,
    letterSpacing: -0.65,
    maxWidth: 320,
  },
  description: {
    color: AgriColors.muted,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 9,
    maxWidth: 330,
  },
  accountPrompt: {
    color: AgriColors.text,
    fontSize: 10,
    fontWeight: '700',
    marginTop: 15,
    marginBottom: 8,
  },
  accountChoices: {
    flexDirection: 'row',
    gap: 9,
  },
  accountCard: {
    flex: 1,
    padding: 9,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    backgroundColor: AgriColors.paper,
  },
  accountCardSelected: {
    borderColor: AgriColors.forest,
  },
  accountTitle: {
    color: AgriColors.forest,
    fontSize: 10,
    fontWeight: '700',
    minHeight: 24,
  },
  accountButton: {
    minHeight: 34,
    paddingHorizontal: 5,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.forest,
  },
  accountButtonText: {
    color: AgriColors.paper,
    fontSize: 8,
    fontWeight: '700',
    textAlign: 'center',
  },
  accountButtonSecondary: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: AgriColors.forest,
    backgroundColor: AgriColors.paper,
  },
  accountButtonSecondaryText: {
    color: AgriColors.forest,
    fontSize: 8,
    fontWeight: '700',
    textAlign: 'center',
  },
  selectionError: {
    marginTop: 8,
    color: '#B42318',
    fontSize: 9,
  },
  demoLink: {
    alignSelf: 'center',
    minHeight: 36,
    marginTop: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoText: {
    color: AgriColors.muted,
    fontSize: 9,
    fontWeight: '600',
  },
  trustNote: {
    color: '#A4B0AA',
    fontSize: 8,
    textAlign: 'center',
    marginTop: 9,
  },
  pressed: {
    opacity: 0.82,
  },
});
