export function shouldRedirectAdminToDashboard(
  isLoading: boolean,
  isSessionVerified: boolean,
  role: 'user' | 'admin' | undefined,
  segments: string[],
): boolean {
  if (isLoading || !isSessionVerified || role !== 'admin') return false;
  return ![
    'admin-dashboard',
    'admin-opportunities',
  ].includes(segments[0] ?? '');
}

export function shouldRedirectUserFromAdminScreens(
  isLoading: boolean,
  isSessionVerified: boolean,
  role: 'user' | 'admin' | undefined,
  segments: string[],
): boolean {
  if (isLoading || !isSessionVerified || role !== 'user') return false;
  return [
    'admin-dashboard',
    'admin-opportunities',
  ].includes(segments[0] ?? '');
}
