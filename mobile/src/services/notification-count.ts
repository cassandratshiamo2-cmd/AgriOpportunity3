export function formatUnreadNotificationCount(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const unreadCount = Math.max(0, Math.floor(count));
  if (unreadCount === 0) return null;
  return unreadCount > 99 ? '99+' : String(unreadCount);
}
