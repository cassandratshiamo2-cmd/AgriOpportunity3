import { Image } from 'expo-image';
import { Redirect, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSyncExternalStore } from 'react';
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
  const { user, isLoading } = useAuth();
  const { height } = useWindowDimensions();
  const hasHydrated = useSyncExternalStore(
    subscribeToHydration,
    getClientHydrationSnapshot,
    getServerHydrationSnapshot
  );

  const heroHeight =
    Platform.OS === 'web' && !hasHydrated ? 315 : Math.min(height * 0.41, 360);

  if (isLoading) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator color={AgriColors.forest} />
      </View>
    );
  }
  if (user) return <Redirect href="/(tabs)/home" />;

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

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/register')}
          style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
          <Text style={styles.primaryButtonText}>Get Started</Text>
          <Text style={styles.buttonArrow}>›</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/login')}
          style={({ pressed }) => [styles.loginLink, pressed && styles.pressed]}>
          <Text style={styles.loginText}>I already have an account</Text>
        </Pressable>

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
  primaryButton: {
    height: 44,
    marginTop: 17,
    paddingHorizontal: 18,
    borderRadius: 9,
    backgroundColor: AgriColors.forest,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    shadowColor: '#0B2E24',
    shadowOpacity: 0.16,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  primaryButtonText: {
    color: AgriColors.paper,
    fontSize: 10,
    fontWeight: '700',
  },
  buttonArrow: {
    color: AgriColors.paper,
    position: 'absolute',
    right: 17,
    fontSize: 21,
    lineHeight: 23,
  },
  loginLink: {
    minHeight: 43,
    marginTop: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loginText: {
    color: AgriColors.text,
    fontSize: 10,
    fontWeight: '600',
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
