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
import { CloudDecoration } from '@/components/cloud-decoration';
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
      <StatusBar style="dark" />
      <View style={[styles.hero, { height: heroHeight }]}>
        <Image
          source={require('@/assets/images/welcome-farmer.webp')}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          contentPosition="center"
          accessibilityLabel="Farmer tending crops in a green field"
        />
        <View style={styles.heroShade} />
        <CloudDecoration style={styles.heroCloudPrimary} />
        <CloudDecoration style={styles.heroCloudSecondary} />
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
          <View
            style={[
              styles.accountCard,
              accountType === 'user' && styles.accountCardSelected,
            ]}>
            <View style={styles.accountHeading}>
              <View style={[styles.accountIcon, styles.userIcon]}>
                <Text style={styles.accountIconText}>🎓</Text>
              </View>
              <Text style={styles.accountTitle}>User</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => void openAuth('user', '/login')}
              style={({ pressed }) => [styles.accountButton, styles.userButton, pressed && styles.pressed]}>
              <Text style={styles.accountButtonText}>User Login</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void openAuth('user', '/register')}
              style={({ pressed }) => [styles.accountButton, styles.accountButtonSecondary, styles.userButtonSecondary, pressed && styles.pressed]}>
              <Text style={[styles.accountButtonSecondaryText, styles.userButtonText]}>Register as User</Text>
            </Pressable>
            <View pointerEvents="none" style={styles.cardLeaves}>
              <View style={[styles.cardLeaf, styles.cardLeafOlive]} />
              <View style={[styles.cardLeaf, styles.cardLeafOrange]} />
            </View>
          </View>
          <View
            style={[
              styles.accountCard,
              accountType === 'admin' && styles.accountCardSelected,
            ]}>
            <View style={styles.accountHeading}>
              <View style={[styles.accountIcon, styles.adminIcon]}>
                <Text style={styles.accountIconText}>🌱</Text>
              </View>
              <Text style={styles.accountTitle}>Administrator</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => void openAuth('admin', '/login')}
              style={({ pressed }) => [styles.accountButton, styles.adminButton, pressed && styles.pressed]}>
              <Text style={styles.accountButtonText}>Administrator Login</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void openAuth('admin', '/register')}
              style={({ pressed }) => [styles.accountButton, styles.accountButtonSecondary, styles.adminButtonSecondary, pressed && styles.pressed]}>
              <Text style={[styles.accountButtonSecondaryText, styles.adminButtonText]}>Register as Administrator</Text>
            </Pressable>
            <View pointerEvents="none" style={styles.cardLeaves}>
              <View style={[styles.cardLeaf, styles.cardLeafOlive]} />
              <View style={[styles.cardLeaf, styles.cardLeafOrange]} />
            </View>
          </View>
        </View>
        {selectionError || error ? (
          <Text accessibilityLiveRegion="polite" style={styles.selectionError}>
            {selectionError ?? error}
          </Text>
        ) : null}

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
    backgroundColor: AgriColors.sand,
  },
  hero: {
    width: '100%',
    overflow: 'hidden',
    backgroundColor: AgriColors.darkBrown,
  },
  heroShade: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(228, 240, 242, 0.16)',
  },
  heroCloudPrimary: {
    top: 78,
    right: 12,
    opacity: 0.38,
  },
  heroCloudSecondary: {
    top: 22,
    right: 105,
    opacity: 0.3,
    transform: [{ scale: 0.68 }],
  },
  brand: {
    position: 'absolute',
    top: 42,
    left: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 24,
    backgroundColor: 'rgba(252, 254, 254, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.86)',
  },
  brandMark: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: AgriColors.harvest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaf: {
    width: 14,
    height: 9,
    borderTopLeftRadius: 10,
    borderBottomRightRadius: 10,
    backgroundColor: AgriColors.darkBrown,
    transform: [{ rotate: '-35deg' }],
  },
  leafStem: {
    position: 'absolute',
    width: 2,
    height: 13,
    backgroundColor: AgriColors.darkBrown,
    transform: [{ rotate: '38deg' }],
  },
  brandName: {
    color: AgriColors.text,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  photoCredit: {
    position: 'absolute',
    bottom: 8,
    right: 12,
    color: AgriColors.sand,
    fontSize: 7,
    textShadowColor: 'rgba(0, 0, 0, 0.65)',
    textShadowRadius: 3,
  },
  contentScroll: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 0,
  },
  eyebrow: {
    color: AgriColors.harvest,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2.2,
    marginBottom: 8,
  },
  title: {
    color: AgriColors.text,
    fontSize: 27,
    fontWeight: '800',
    lineHeight: 31,
    letterSpacing: -0.7,
    maxWidth: 340,
  },
  description: {
    color: AgriColors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
    maxWidth: 350,
  },
  accountPrompt: {
    color: AgriColors.text,
    fontSize: 12,
    fontWeight: '800',
    marginTop: 16,
    marginBottom: 9,
  },
  accountChoices: {
    flexDirection: 'row',
    gap: 10,
  },
  accountCard: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
    padding: 11,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 16,
    backgroundColor: AgriColors.sand,
    shadowColor: AgriColors.darkBrown,
    shadowOpacity: 0.12,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  accountCardSelected: {
    borderColor: AgriColors.burgundy,
  },
  accountHeading: {
    minHeight: 35,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginBottom: 8,
  },
  accountIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userIcon: {
    backgroundColor: AgriColors.sand,
    borderWidth: 1,
    borderColor: AgriColors.burgundy,
  },
  adminIcon: {
    backgroundColor: AgriColors.sand,
    borderWidth: 1,
    borderColor: AgriColors.olive,
  },
  accountIconText: {
    fontSize: 15,
  },
  accountTitle: {
    flex: 1,
    color: AgriColors.darkBrown,
    fontSize: 11,
    fontWeight: '800',
  },
  accountButton: {
    minHeight: 38,
    paddingHorizontal: 6,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userButton: {
    backgroundColor: AgriColors.burgundy,
  },
  adminButton: {
    backgroundColor: AgriColors.darkBrown,
  },
  accountButtonText: {
    color: AgriColors.sand,
    fontSize: 10,
    fontWeight: '800',
    textAlign: 'center',
  },
  accountButtonSecondary: {
    marginTop: 7,
    borderWidth: 1,
    backgroundColor: 'transparent',
  },
  accountButtonSecondaryText: {
    fontSize: 9,
    fontWeight: '800',
    textAlign: 'center',
  },
  userButtonSecondary: {
    borderColor: AgriColors.burgundy,
  },
  adminButtonSecondary: {
    borderColor: AgriColors.darkBrown,
  },
  userButtonText: {
    color: AgriColors.burgundy,
  },
  adminButtonText: {
    color: AgriColors.darkBrown,
  },
  cardLeaves: {
    position: 'absolute',
    right: 10,
    bottom: 3,
    width: 23,
    height: 14,
    opacity: 0.75,
  },
  cardLeaf: {
    position: 'absolute',
    width: 12,
    height: 7,
    borderTopLeftRadius: 10,
    borderBottomRightRadius: 10,
  },
  cardLeafOlive: {
    left: 1,
    top: 5,
    backgroundColor: AgriColors.olive,
    transform: [{ rotate: '-25deg' }],
  },
  cardLeafOrange: {
    right: 0,
    top: 1,
    backgroundColor: AgriColors.harvest,
    transform: [{ rotate: '22deg' }],
  },
  selectionError: {
    marginTop: 8,
    color: '#172024',
    fontSize: 10,
  },
  trustNote: {
    color: AgriColors.muted,
    fontSize: 9,
    textAlign: 'center',
    marginTop: 12,
  },
  pressed: {
    opacity: 0.82,
  },
});
