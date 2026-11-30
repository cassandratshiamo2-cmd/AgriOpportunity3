const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const defaultApiBaseUrl = 'https://agriopportunity3.onrender.com';
const deploymentHost = new URL(defaultApiBaseUrl).hostname;

export type ApiHostCategory = 'local/private' | 'deployment' | 'other/unknown';

function isLocalOrPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    loopbackHosts.has(hostname.toLowerCase()) ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    /^(fc|fd)[0-9a-f]{2}:/i.test(host) ||
    /^fe[89ab][0-9a-f]:/i.test(host)
  ) {
    return true;
  }

  const octets = host.split('.');
  if (
    octets.length !== 4 ||
    octets.some((octet) => !/^\d{1,3}$/.test(octet) || Number(octet) > 255)
  ) {
    return false;
  }
  const [first, second] = octets.map(Number);
  return first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

export function classifyApiHost(baseUrl: string): ApiHostCategory {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    if (isLocalOrPrivateHost(hostname)) return 'local/private';
    if (hostname === deploymentHost) return 'deployment';
  } catch {
    return 'other/unknown';
  }
  return 'other/unknown';
}

export function resolveApiBaseUrl(
  configured: string | undefined,
  platform: 'web' | 'native',
  browserHostname?: string,
): string {
  const trimmedConfiguration = configured?.trim();
  const baseUrl = trimmedConfiguration
    ? trimmedConfiguration.replace(/\/+$/, '')
    : defaultApiBaseUrl;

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
