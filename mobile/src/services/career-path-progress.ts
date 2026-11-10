import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { careerPaths, type CareerGoalId } from '@/data/career-paths';

export type CareerPathProgress = {
  selectedGoal: CareerGoalId | null;
  completedMilestoneIds: string[];
};

const storageVersion = 'v1';
const validGoals = new Set<string>(careerPaths.map(({ id }) => id));
const validMilestones = new Set<string>(
  careerPaths.flatMap(({ milestones }) => milestones.map(({ id }) => id)),
);

export function getCareerPathProgressStorageKey(ownerId: string): string {
  return `agrio.career-path.${storageVersion}.${encodeURIComponent(ownerId)}`;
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

function isCareerGoalId(value: unknown): value is CareerGoalId {
  return typeof value === 'string' && validGoals.has(value);
}

export async function loadCareerPathProgress(
  ownerId: string,
): Promise<CareerPathProgress> {
  const stored = await readValue(getCareerPathProgressStorageKey(ownerId));
  if (!stored) return { selectedGoal: null, completedMilestoneIds: [] };

  const value: unknown = JSON.parse(stored);
  if (typeof value !== 'object' || value === null) {
    throw new Error('Saved career journey progress is invalid.');
  }

  const record = value as Record<string, unknown>;
  if (
    record.selectedGoal !== null &&
    record.selectedGoal !== undefined &&
    !isCareerGoalId(record.selectedGoal)
  ) {
    throw new Error('Saved career goal is not recognized.');
  }
  if (!Array.isArray(record.completedMilestoneIds)) {
    throw new Error('Saved career milestones are invalid.');
  }

  return {
    selectedGoal: isCareerGoalId(record.selectedGoal) ? record.selectedGoal : null,
    completedMilestoneIds: [...new Set(
      record.completedMilestoneIds.filter(
        (id): id is string => typeof id === 'string' && validMilestones.has(id),
      ),
    )],
  };
}

export async function saveCareerPathProgress(
  ownerId: string,
  progress: CareerPathProgress,
): Promise<void> {
  if (progress.selectedGoal !== null && !isCareerGoalId(progress.selectedGoal)) {
    throw new Error('Cannot save an unrecognized career goal.');
  }
  if (progress.completedMilestoneIds.some((id) => !validMilestones.has(id))) {
    throw new Error('Cannot save an unrecognized career milestone.');
  }
  await writeValue(
    getCareerPathProgressStorageKey(ownerId),
    JSON.stringify({
      selectedGoal: progress.selectedGoal,
      completedMilestoneIds: [...new Set(progress.completedMilestoneIds)],
    }),
  );
}
