import {
  Tabs,
  TabList,
  TabTrigger,
  TabSlot,
  TabTriggerSlotProps,
  TabListProps,
} from 'expo-router/ui';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Pressable, View, StyleSheet, Text } from 'react-native';

import { AgriColors } from '@/constants/agrio-design';
import { Spacing } from '@/constants/theme';
import { formatUnreadNotificationCount } from '@/services/notification-count';
import { useUnreadNotifications } from '@/services/unread-notifications';

import { ThemedText } from './themed-text';

const tabIcons = {
  home: { ios: 'house.fill', android: 'home', web: 'home' },
  explore: { ios: 'magnifyingglass', android: 'explore', web: 'explore' },
  saved: { ios: 'bookmark.fill', android: 'bookmark', web: 'bookmark' },
  alerts: { ios: 'bell.fill', android: 'notifications', web: 'notifications' },
  profile: { ios: 'person.crop.circle.fill', android: 'person', web: 'person' },
} satisfies Record<'home' | 'explore' | 'saved' | 'alerts' | 'profile', SymbolViewProps['name']>;

export default function AppTabs() {
  const { unreadCount } = useUnreadNotifications();
  const badgeText = formatUnreadNotificationCount(unreadCount);

  return (
    <Tabs>
      <TabSlot style={{ height: '100%' }} />
      <TabList asChild>
        <CustomTabList>
          <TabTrigger name="home" href="/home" asChild>
            <TabButton icon="home">Home</TabButton>
          </TabTrigger>
          <TabTrigger name="explore" href="/explore" asChild>
            <TabButton icon="explore">Explore</TabButton>
          </TabTrigger>
          <TabTrigger name="saved" href="/saved" asChild>
            <TabButton icon="saved">Saved</TabButton>
          </TabTrigger>
          <TabTrigger name="alerts" href="/alerts" asChild>
            <TabButton icon="alerts" badgeText={badgeText}>Notifications</TabButton>
          </TabTrigger>
          <TabTrigger name="profile" href="/profile" asChild>
            <TabButton icon="profile">Profile</TabButton>
          </TabTrigger>
        </CustomTabList>
      </TabList>
    </Tabs>
  );
}

export function TabButton({
  children,
  icon,
  badgeText,
  isFocused,
  ref: _ref,
  ...props
}: TabTriggerSlotProps & {
  icon: keyof typeof tabIcons;
  badgeText?: string | null;
}) {
  return (
    <Pressable {...props} style={({ pressed }) => pressed && styles.pressed}>
      <View style={[styles.tabButtonView, isFocused && styles.tabButtonSelected]}>
        <View style={styles.iconContainer}>
          <SymbolView
            name={tabIcons[icon]}
            size={15}
            tintColor={isFocused ? AgriColors.text : AgriColors.muted}
            style={styles.tabIcon}
          />
          {badgeText ? (
            <View
              accessible
              accessibilityRole="text"
              accessibilityLabel={`${badgeText} unread notifications`}
              style={styles.unreadBadge}>
              <Text style={styles.unreadBadgeText}>{badgeText}</Text>
            </View>
          ) : null}
        </View>
        <ThemedText style={[styles.tabButtonText, isFocused && styles.tabButtonTextSelected]}>
          {children}
        </ThemedText>
      </View>
    </Pressable>
  );
}

export function CustomTabList(props: TabListProps) {
  return (
    <View {...props} style={styles.tabListContainer}>
      <View style={styles.innerContainer}>
        {props.children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tabListContainer: {
    position: 'absolute',
    bottom: 12,
    width: '100%',
    padding: Spacing.two,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    zIndex: 1,
  },
  innerContainer: {
    minHeight: 56,
    width: '100%',
    maxWidth: 430,
    paddingVertical: Spacing.two,
    paddingHorizontal: 8,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: AgriColors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    gap: 2,
    backgroundColor: 'rgba(252, 254, 254, 0.94)',
    shadowColor: AgriColors.darkBrown,
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  pressed: {
    opacity: 0.7,
  },
  tabButtonView: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 13,
  },
  tabIcon: {
    width: 15,
    height: 15,
  },
  iconContainer: {
    width: 15,
    height: 15,
    position: 'relative',
  },
  unreadBadge: {
    position: 'absolute',
    top: -7,
    right: -9,
    minWidth: 14,
    height: 14,
    paddingHorizontal: 3,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.danger,
    zIndex: 1,
  },
  unreadBadgeText: {
    color: AgriColors.paper,
    fontSize: 8,
    lineHeight: 10,
    fontWeight: '700',
  },
  tabButtonSelected: {
    backgroundColor: AgriColors.sand,
  },
  tabButtonText: {
    color: AgriColors.muted,
    fontSize: 11,
    fontWeight: '500',
  },
  tabButtonTextSelected: {
    color: AgriColors.text,
    fontWeight: '700',
  },
});
