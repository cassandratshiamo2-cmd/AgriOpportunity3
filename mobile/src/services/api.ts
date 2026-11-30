import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { classifyApiHost, resolveApiBaseUrl, type ApiHostCategory } from './api-origin';

const apiRequestTimeoutMs = 20_000;

export type ApiError = Error & {
  status: number;
  method: string;
  path: string;
};

type ServerDiagnostic = {
  requestId?: string;
  errorName?: string;
  errorCode?: string;
  missingColumn?: string;
};

function getServerDiagnostic(body: unknown): ServerDiagnostic | undefined {
  if (
    typeof body !== 'object' ||
    body === null ||
    !('diagnostic' in body) ||
    typeof body.diagnostic !== 'object' ||
    body.diagnostic === null
  ) {
    return undefined;
  }

  const diagnostic = body.diagnostic;
  return {
    ...('requestId' in diagnostic && typeof diagnostic.requestId === 'string'
      ? { requestId: diagnostic.requestId }
      : {}),
    ...('errorName' in diagnostic && typeof diagnostic.errorName === 'string'
      ? { errorName: diagnostic.errorName }
      : {}),
    ...('errorCode' in diagnostic && typeof diagnostic.errorCode === 'string'
      ? { errorCode: diagnostic.errorCode }
      : {}),
    ...('missingColumn' in diagnostic && typeof diagnostic.missingColumn === 'string'
      ? { missingColumn: diagnostic.missingColumn }
      : {}),
  };
}

function getApiOrigin(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return 'an invalid API URL';
  }
}

function getApiBaseUrl(): string {
  return resolveApiBaseUrl(
    process.env.EXPO_PUBLIC_API_BASE_URL,
    Platform.OS === 'web' ? 'web' : 'native',
    Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.location.hostname
      : undefined,
  );
}

export function getApiHostCategory(): ApiHostCategory {
  return classifyApiHost(getApiBaseUrl());
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  accessToken?: string,
): Promise<T> {
  const headers = new Headers(options.headers);
  const method = (options.method ?? 'GET').toUpperCase();
  const baseUrl = getApiBaseUrl();
  const apiOrigin = getApiOrigin(baseUrl);
  if (options.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  headers.set('x-agri-csrf', '1');
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`);

  const requestController = new AbortController();
  const timeoutId = setTimeout(() => requestController.abort(), apiRequestTimeoutMs);
  const abortRequest = () => requestController.abort(options.signal?.reason);
  if (options.signal?.aborted) abortRequest();
  else options.signal?.addEventListener('abort', abortRequest, { once: true });

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api${path}`, {
      ...options,
      headers,
      signal: requestController.signal,
      credentials: 'include',
    });
  } catch (requestError) {
    clearTimeout(timeoutId);
    options.signal?.removeEventListener('abort', abortRequest);
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[API] Network request failed.', {
        method,
        path,
        apiOrigin,
        errorName: requestError instanceof Error ? requestError.name : 'Error',
      });
    }
    throw Object.assign(
      new Error(
        requestController.signal.aborted
          ? `Request timed out or was cancelled (${method} ${path}).`
          : `Network request failed (${method} ${path}). Check API reachability, browser CORS, or HTTPS certificate configuration.`,
      ),
      { status: 0, method, path },
    ) as ApiError;
  } finally {
    clearTimeout(timeoutId);
    options.signal?.removeEventListener('abort', abortRequest);
  }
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
    const diagnostic = getServerDiagnostic(body);
    const diagnosticSuffix = diagnostic
      ? [
          diagnostic.errorCode ? `server code ${diagnostic.errorCode}` : null,
          diagnostic.missingColumn ? `missing column ${diagnostic.missingColumn}` : null,
          diagnostic.errorName ? `server ${diagnostic.errorName}` : null,
          diagnostic.requestId ? `request ${diagnostic.requestId}` : null,
        ].filter(Boolean).join(', ')
      : '';
    const detail = `${message} (${method} ${path}, HTTP ${response.status}` +
      `${diagnosticSuffix ? `; ${diagnosticSuffix}` : ''}).`;
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[API] Request returned an error.', {
        method,
        path,
        apiOrigin,
        status: response.status,
        diagnostic,
      });
    }
    throw Object.assign(
      new Error(detail),
      { status: response.status, method, path },
    ) as ApiError;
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
    throw Object.assign(new Error('Please sign in to continue.'), {
      status: 401,
      method: (options.method ?? 'GET').toUpperCase(),
      path,
    }) as ApiError;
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
