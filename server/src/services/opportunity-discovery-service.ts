import { and, eq, or } from 'drizzle-orm';

import { getDatabase } from '../db/client.js';
import {
  opportunityDiscoveryCandidates,
  opportunityDiscoveryRuns,
  opportunitySources,
  opportunities,
} from '../db/schema/index.js';
import {
  canonicalizeUrl,
  isExpiredIsoDate,
  isHttpsUrl,
  isValidIsoDate,
} from './discovery-validation.js';

export type CandidateDiscoveryInput = {
  sourceId: string;
  runId?: string | null;
  externalIdentifier?: string | null;
  sourceUrl: string;
  title?: string | null;
  description?: string | null;
  category?: string | null;
  organisation?: string | null;
  location?: string | null;
  requirements?: string[];
  educationRequirements?: string[];
  eligibilityRequirements?: string[];
  skillsRequirements?: string[];
  closingDate?: string | null;
  officialApplicationUrl?: string | null;
};

export async function recordDiscoveryCandidate(
  input: CandidateDiscoveryInput,
): Promise<{ candidate: typeof opportunityDiscoveryCandidates.$inferSelect; duplicate: boolean }> {
  if (!isHttpsUrl(input.sourceUrl)) {
    throw new Error('Candidate source URL must use HTTPS.');
  }
  if (input.officialApplicationUrl && !isHttpsUrl(input.officialApplicationUrl)) {
    throw new Error('Candidate application URL must use HTTPS.');
  }
  if (input.closingDate && !isValidIsoDate(input.closingDate)) {
    throw new Error('Candidate closing date must be a valid YYYY-MM-DD date.');
  }
  const database = getDatabase();
  const canonicalUrl = canonicalizeUrl(input.sourceUrl);
  const externalIdentifier = input.externalIdentifier?.trim() || null;
  const [source] = await database
    .select({
      enabled: opportunitySources.enabled,
      accessApproved: opportunitySources.accessApproved,
      baseUrl: opportunitySources.baseUrl,
    })
    .from(opportunitySources)
    .where(eq(opportunitySources.id, input.sourceId))
    .limit(1);
  if (!source || !source.enabled || !source.accessApproved) {
    throw new Error('Discovery source must be enabled and access-approved before importing.');
  }
  if (new URL(input.sourceUrl).hostname.toLowerCase() !==
      new URL(source.baseUrl).hostname.toLowerCase()) {
    throw new Error('Candidate source URL does not match the approved source domain.');
  }
  const existingOpportunity = await database
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(or(
      eq(opportunities.canonicalUrl, canonicalUrl),
      ...(externalIdentifier
        ? [
            and(
              eq(opportunities.sourceId, input.sourceId),
              eq(opportunities.sourceExternalId, externalIdentifier),
            )!,
          ]
        : []),
    )!)
    .limit(1);
  const existingCandidate = await database
    .select()
    .from(opportunityDiscoveryCandidates)
    .where(or(
      and(
        eq(opportunityDiscoveryCandidates.sourceId, input.sourceId),
        eq(opportunityDiscoveryCandidates.canonicalUrl, canonicalUrl),
      )!,
      ...(externalIdentifier
        ? [
            and(
              eq(opportunityDiscoveryCandidates.sourceId, input.sourceId),
              eq(opportunityDiscoveryCandidates.externalIdentifier, externalIdentifier),
            )!,
          ]
        : []),
    )!)
    .limit(1);

  if (existingCandidate[0]) {
    const [updated] = await database
      .update(opportunityDiscoveryCandidates)
      .set({
        ...input,
        externalIdentifier,
        canonicalUrl,
        status: existingCandidate[0].status === 'pending_review'
          ? existingOpportunity.length > 0
            ? 'duplicate'
            : input.closingDate && isExpiredIsoDate(input.closingDate)
              ? 'expired'
              : 'pending_review'
          : existingCandidate[0].status,
        lastCheckedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(opportunityDiscoveryCandidates.id, existingCandidate[0].id))
      .returning();
    if (!updated) throw new Error('Unable to update the discovered candidate.');
    return { candidate: updated, duplicate: updated.status === 'duplicate' };
  }

  const duplicate = existingOpportunity.length > 0;
  const [candidate] = await database
    .insert(opportunityDiscoveryCandidates)
    .values({
      ...input,
      externalIdentifier,
      canonicalUrl,
      status: duplicate
        ? 'duplicate'
        : input.closingDate && isExpiredIsoDate(input.closingDate)
          ? 'expired'
          : 'pending_review',
      lastCheckedAt: new Date(),
    })
    .returning();
  if (!candidate) throw new Error('Unable to store the discovered candidate.');
  return { candidate, duplicate };
}

export async function startManualDiscoveryRun(
  adminUserId: string,
): Promise<typeof opportunityDiscoveryRuns.$inferSelect> {
  const database = getDatabase();
  const [run] = await database
    .insert(opportunityDiscoveryRuns)
    .values({
      triggeredBy: adminUserId,
      status: 'running',
      startedAt: new Date(),
    })
    .returning();
  if (!run) throw new Error('Unable to create the discovery run record.');

  const enabledSources = await database
    .select({ id: opportunitySources.id, sourceType: opportunitySources.sourceType })
    .from(opportunitySources)
    .where(eq(opportunitySources.enabled, true));

  const message = enabledSources.length === 0
    ? 'No discovery sources are enabled; no external source was contacted.'
    : 'Discovery adapters are not configured; no external source was contacted.';
  const [completedRun] = await database
    .update(opportunityDiscoveryRuns)
    .set({
      status: 'skipped',
      errorSummary: message,
      details: {
        enabledSourceCount: enabledSources.length,
        adaptersImplemented: [],
      },
      finishedAt: new Date(),
    })
    .where(eq(opportunityDiscoveryRuns.id, run.id))
    .returning();
  if (!completedRun) throw new Error('Unable to finish the discovery run record.');
  return completedRun;
}
