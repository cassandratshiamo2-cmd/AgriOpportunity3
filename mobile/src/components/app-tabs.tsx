import { NativeTabs } from 'expo-router/native-tabs';

import { AgriColors } from '@/constants/agrio-design';
import { formatUnreadNotificationCount } from '@/services/notification-count';
import { useUnreadNotifications } from '@/services/unread-notifications';

export default function AppTabs() {
  const { unreadCount } = useUnreadNotifications();
  const badgeText = formatUnreadNotificationCount(unreadCount);

  return (
    <NativeTabs
      backgroundColor={AgriColors.paper}
      indicatorColor={AgriColors.sand}
      iconColor={AgriColors.muted}
      badgeBackgroundColor={AgriColors.danger}
      badgeTextColor={AgriColors.paper}
      labelStyle={{
        default: { color: AgriColors.muted, fontWeight: '500' },
        selected: { color: AgriColors.text, fontWeight: '700' },
      }}>
      <NativeTabs.Trigger name="home">
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          src={require('@/assets/images/tabIcons/home.png')}
          renderingMode="template"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="explore">
        <NativeTabs.Trigger.Label>Explore</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          src={require('@/assets/images/tabIcons/explore.png')}
          renderingMode="template"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="saved">
        <NativeTabs.Trigger.Label>Saved</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'bookmark', selected: 'bookmark.fill' }}
          md={{ default: 'bookmark_border', selected: 'bookmark' }}
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="alerts">
        <NativeTabs.Trigger.Label>Notifications</NativeTabs.Trigger.Label>
        {badgeText ? (
          <NativeTabs.Trigger.Badge selectedBackgroundColor={AgriColors.danger}>
            {badgeText}
          </NativeTabs.Trigger.Badge>
        ) : null}
        <NativeTabs.Trigger.Icon
          sf={{ default: 'bell', selected: 'bell.fill' }}
          md={{ default: 'notifications_none', selected: 'notifications' }}
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="profile">
        <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'person.crop.circle', selected: 'person.crop.circle.fill' }}
          md={{ default: 'person_outline', selected: 'person' }}
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
