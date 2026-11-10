import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { referenceOpportunities } from '@/data/reference-opportunities';

const knownSampleIds = new Set(referenceOpportunities.map(({ id }) => id));

export function getReferenceSavedStorageKey(ownerId: string): string {
  return `agrio.reference-saved.v1.${encodeURIComponent(ownerId)}`;
}

async function readValue(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(key);
  }
  return SecureStore.getItemAsync(key);
}

async function writeValue(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.localStorage.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

export async function getReferenceSavedIds(ownerId: string): Promise<string[]> {
  try {
    const value = await readValue(getReferenceSavedStorageKey(ownerId));
    if (!value) return [];
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter(
          (id): id is string => typeof id === 'string' && knownSampleIds.has(id),
        ))]
      : [];
  } catch (error) {
    console.error('Unable to load saved sample/reference opportunities.', error);
    return [];
  }
}

export async function toggleReferenceSavedId(
  ownerId: string,
  id: string,
): Promise<string[]> {
  if (!knownSampleIds.has(id)) {
    throw new Error('Only known sample/reference opportunities can use local saved storage.');
  }
  const current = await getReferenceSavedIds(ownerId);
  const updated = current.includes(id)
    ? current.filter((savedId) => savedId !== id)
    : [...current, id];
  await writeValue(
    getReferenceSavedStorageKey(ownerId),
    JSON.stringify(updated),
  );
  return updated;
}
