import AppTabs from '@/components/app-tabs';
import { UnreadNotificationsProvider } from '@/services/unread-notifications';

export default function MainTabsLayout() {
  return (
    <UnreadNotificationsProvider>
      <AppTabs />
    </UnreadNotificationsProvider>
  );
}
