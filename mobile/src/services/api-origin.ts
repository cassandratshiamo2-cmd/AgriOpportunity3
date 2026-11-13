const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export function resolveApiBaseUrl(
  configured: string | undefined,
  platform: 'web' | 'native',
  browserHostname?: string,
): string {
  const trimmedConfiguration = configured?.trim();
  const baseUrl = trimmedConfiguration
    ? trimmedConfiguration.replace(/\/+$/, '')
    : platform === 'web'
      ? 'http://localhost:3000'
      : 'http://10.0.2.2:3000';

  if (
    platform !== 'web' ||
    !browserHostname ||
    !loopbackHosts.has(browserHostname)
  ) {
    return baseUrl;
  }

  try {
    const apiUrl = new URL(baseUrl);
    if (!loopbackHosts.has(apiUrl.hostname)) return baseUrl;
    apiUrl.hostname = browserHostname;
    return `${apiUrl.origin}${apiUrl.pathname.replace(/\/+$/, '')}`;
  } catch {
    return baseUrl;
  }
}
