import { createHash } from 'node:crypto';
import { z } from 'zod';

import { discoveryCategories } from './discovery-validation.js';

export const requiredDiscoveryPermissionScope = [
  'access',
  'extraction',
  'storage',
  'republication',
  'attribution',
  'polling',
] as const;

const notesPrefix = 'agriopportunity-permission:v1\n';
const permissionNotesSchema = z.object({
  basis: z.enum(['written_permission', 'open_license']),
  validFrom: z.string().datetime({ offset: true }),
  reviewedBy: z.string().trim().min(2).max(200),
  reviewedAt: z.string().datetime({ offset: true }),
  permittedContent: z.array(z.enum(discoveryCategories)).min(1).max(discoveryCategories.length),
}).strict();

export type DiscoveryPermissionNotes = z.infer<typeof permissionNotesSchema>;

export type DiscoveryPermissionSource = {
  baseUrl: string;
  enabled: boolean;
  paused: boolean;
  accessApproved: boolean;
  termsUrl: string | null;
  permissionExpiresAt: Date | null;
  permissionScope: string[];
  accessNotes: string | null;
};

export type DiscoveryPermissionAssessment = {
  allowed: boolean;
  reasonCode: string | null;
  reason: string | null;
  basis: DiscoveryPermissionNotes['basis'] | null;
  validFrom: string | null;
  expiresAt: string | null;
  scope: string[];
  permittedContent: string[];
};

export type DiscoveryPermissionSnapshot = {
  fingerprint: string;
};

export class DiscoveryPermissionError extends Error {}

export function createDiscoveryPermissionSnapshot(
  source: DiscoveryPermissionSource & { sourceType?: string },
): DiscoveryPermissionSnapshot {
  const expiryTime = source.permissionExpiresAt?.getTime();
  const permissionState = {
    baseUrl: source.baseUrl,
    sourceType: source.sourceType ?? null,
    enabled: source.enabled,
    paused: source.paused,
    accessApproved: source.accessApproved,
    termsUrl: source.termsUrl,
    permissionExpiresAt: expiryTime === undefined
      ? null
      : Number.isFinite(expiryTime)
        ? new Date(expiryTime).toISOString()
        : 'invalid',
    permissionScope: [...source.permissionScope].sort(),
    accessNotes: source.accessNotes,
  };
  return {
    fingerprint: createHash('sha256').update(JSON.stringify(permissionState)).digest('hex'),
  };
}

export function matchesDiscoveryPermissionSnapshot(
  source: DiscoveryPermissionSource & { sourceType?: string },
  snapshot: DiscoveryPermissionSnapshot,
): boolean {
  return createDiscoveryPermissionSnapshot(source).fingerprint === snapshot.fingerprint;
}

export function serializeDiscoveryPermissionNotes(
  notes: DiscoveryPermissionNotes,
): string {
  return `${notesPrefix}${JSON.stringify(notes)}`;
}

export function parseDiscoveryPermissionNotes(
  value: string | null | undefined,
): DiscoveryPermissionNotes | undefined {
  if (!value?.startsWith(notesPrefix)) return undefined;
  try {
    const parsed: unknown = JSON.parse(value.slice(notesPrefix.length));
    const result = permissionNotesSchema.safeParse(parsed);
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

export function assessDiscoveryPermission(
  source: DiscoveryPermissionSource,
  now = new Date(),
  options: { requireEnabled?: boolean } = {},
): DiscoveryPermissionAssessment {
  const notes = parseDiscoveryPermissionNotes(source.accessNotes);
  const expiryTime = source.permissionExpiresAt?.getTime();
  const base = {
    basis: notes?.basis ?? null,
    validFrom: notes?.validFrom ?? null,
    expiresAt: expiryTime !== undefined && Number.isFinite(expiryTime)
      ? new Date(expiryTime).toISOString()
      : null,
    scope: source.permissionScope,
    permittedContent: notes?.permittedContent ?? [],
  };
  const reject = (reasonCode: string, reason: string): DiscoveryPermissionAssessment => ({
    allowed: false,
    reasonCode,
    reason,
    ...base,
  });

  if (!source.accessApproved) {
    return reject(
      'SOURCE_PERMISSION_UNAPPROVED',
      'Current source permission is not approved or has been withdrawn.',
    );
  }
  let validSourceUrl = false;
  try {
    const sourceUrl = new URL(source.baseUrl);
    validSourceUrl = sourceUrl.protocol === 'https:' &&
      !sourceUrl.username &&
      !sourceUrl.password &&
      (!sourceUrl.port || sourceUrl.port === '443');
  } catch {
    validSourceUrl = false;
  }
  if (!validSourceUrl) {
    return reject(
      'SOURCE_URL_INVALID',
      'The configured source URL must use HTTPS without credentials or a non-standard port.',
    );
  }
  if (options.requireEnabled !== false && (!source.enabled || source.paused)) {
    return reject(
      'SOURCE_DISABLED',
      'The discovery source is disabled or paused.',
    );
  }
  let validEvidenceUrl = false;
  try {
    const evidenceUrl = new URL(source.termsUrl ?? '');
    validEvidenceUrl = evidenceUrl.protocol === 'https:' &&
      !evidenceUrl.username &&
      !evidenceUrl.password;
  } catch {
    validEvidenceUrl = false;
  }
  if (!validEvidenceUrl) {
    return reject(
      'SOURCE_PERMISSION_EVIDENCE_MISSING',
      'An HTTPS permission evidence URL is required.',
    );
  }
  if (!requiredDiscoveryPermissionScope.every((scope) => source.permissionScope.includes(scope))) {
    return reject(
      'SOURCE_PERMISSION_SCOPE_INCOMPLETE',
      'Permission must separately cover access, extraction, storage, republication, attribution, and polling.',
    );
  }
  if (!notes) {
    return reject(
      'SOURCE_PERMISSION_DETAILS_INVALID',
      'Structured permission details, including permitted content, are missing or invalid.',
    );
  }
  const nowMs = now.getTime();
  const validFrom = Date.parse(notes.validFrom);
  const reviewedAt = Date.parse(notes.reviewedAt);
  if (!Number.isFinite(validFrom) || !Number.isFinite(reviewedAt) ||
      reviewedAt > nowMs || validFrom > nowMs) {
    return reject(
      'SOURCE_PERMISSION_NOT_YET_VALID',
      'Permission review and effective dates must be valid and no later than today.',
    );
  }
  if (source.permissionExpiresAt &&
      (expiryTime === undefined || !Number.isFinite(expiryTime) || expiryTime <= nowMs)) {
    return reject(
      'SOURCE_PERMISSION_EXPIRED',
      'Source permission has expired.',
    );
  }

  return {
    allowed: true,
    reasonCode: null,
    reason: null,
    ...base,
  };
}

export function isContentWithinDiscoveryPermission(
  assessment: DiscoveryPermissionAssessment,
  category: string | null | undefined,
): boolean {
  return assessment.allowed &&
    typeof category === 'string' &&
    assessment.permittedContent.includes(category);
}

export async function withLockedDiscoveryPermission<TResult>(
  withLockedSource: (
    verify: (source: DiscoveryPermissionSource) => Promise<TResult>,
  ) => Promise<TResult>,
  category: string | null | undefined,
  operation: () => Promise<TResult>,
  now = new Date(),
  expectedSnapshot?: DiscoveryPermissionSnapshot,
): Promise<TResult> {
  return withLockedSource(async (source) => {
    if (expectedSnapshot && !matchesDiscoveryPermissionSnapshot(source, expectedSnapshot)) {
      throw new DiscoveryPermissionError(
        'Discovery source permission changed during retrieval; the candidate was not stored.',
      );
    }
    const permission = assessDiscoveryPermission(source, now);
    if (!permission.allowed) {
      throw new DiscoveryPermissionError(
        permission.reason ?? 'Discovery source permission is invalid.',
      );
    }
    if (category !== undefined && !isContentWithinDiscoveryPermission(permission, category)) {
      throw new DiscoveryPermissionError(
        'Current source permission does not cover this opportunity content.',
      );
    }
    return operation();
  });
}
