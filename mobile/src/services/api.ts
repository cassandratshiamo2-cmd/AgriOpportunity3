import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export type ApiError = Error & { status: number };

function getApiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (Platform.OS === 'web') return 'http://localhost:3000';
  return 'http://10.0.2.2:3000';
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  accessToken?: string,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  headers.set('x-agri-csrf', '1');
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`);

  const response = await fetch(`${getApiBaseUrl()}/api${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });
  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get('content-type') ?? '';
  const body: unknown = contentType.includes('application/json')
    ? await response.json()
    : undefined;
  if (!response.ok) {
    const message =
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string'
        ? body.error
        : `Request failed with status ${response.status}.`;
    throw Object.assign(new Error(message), { status: response.status }) as ApiError;
  }
  return body as T;
}

export function getAccessTokenKey(): string {
  return 'agrio.access-token';
}

export async function authenticatedApiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  if (Platform.OS === 'web') return apiRequest<T>(path, options);

  const accessToken = await SecureStore.getItemAsync(getAccessTokenKey());
  if (!accessToken) {
    throw Object.assign(new Error('Please sign in to continue.'), { status: 401 }) as ApiError;
  }
  try {
    return await apiRequest<T>(path, options, accessToken);
  } catch (error) {
    if ((error as ApiError).status !== 401) throw error;

    const refreshToken = await SecureStore.getItemAsync('agrio.refresh-token');
    if (!refreshToken) throw error;
    const refreshed = await apiRequest<{
      accessToken: string;
      refreshToken: string;
    }>('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    });
    await SecureStore.setItemAsync(getAccessTokenKey(), refreshed.accessToken);
    await SecureStore.setItemAsync('agrio.refresh-token', refreshed.refreshToken);
    return apiRequest<T>(path, options, refreshed.accessToken);
  }
}
