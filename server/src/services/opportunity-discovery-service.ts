import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';

import { getDatabase, withAdvisoryLock } from '../db/client.js';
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
import {
  DiscoveryAdapterError,
  discoverHtmlSource,
  getConfiguredHtmlSource,
} from './html-opportunity-discovery-adapter.js';
import {
  AssistedDiscoveryError,
  extractAssistedOpportunityFromUrl,
  validateAssistedDiscoveryUrl,
  type AssistedOpportunityCandidate,
} from './assisted-opportunity-discovery.js';
import { discoverFeedSource } from './feed-opportunity-discovery-adapter.js';
import { isAllowlistedAdvertUrl } from './html-discovery-sources.js';
import { processAutomaticOpportunity } from './automatic-opportunity-publisher.js';
import {
  DiscoveryPermissionError,
  assessDiscoveryPermission,
  createDiscoveryPermissionSnapshot,
  isContentWithinDiscoveryPermission,
  matchesDiscoveryPermissionSnapshot,
  withLockedDiscoveryPermission,
  type DiscoveryPermissionSource,
  type DiscoveryPermissionSnapshot,
} from './discovery-permission.js';
import { shouldOpenGlobalDiscoveryCircuit } from './discovery-circuit-breaker.js';
import { runIsolatedSourceJobs } from './isolated-source-jobs.js';
import { isDiscoverySourceDue } from './discovery-polling.js';
import type {
  AutomaticDiscoverySource,
  DiscoveryDecision,
} from './discovery-decision.js';

export type CandidateDiscoveryInput = {
  sourceId: string;
  runId?: string | null;
  externalIdentifier?: string | null;
  sourceUrl: string;
  advertUrl?: string | null;
  title?: string | null;
  description?: string | null;
  category?: string | null;
  organisation?: string | null;
  location?: string | null;
  requirements?: string[];
  educationRequirements?: string[];
  eligibilityRequirements?: string[];
  skillsRequirements?: string[];
  openingDate?: string | null;
  closingDate?: string | null;
  fundingBenefits?: string | null;
  applicationInstructions?: string | null;
  sourceWithdrawn?: boolean;
  officialApplicationUrl?: string | null;
  reviewNotes?: string | null;
};

export type AssistedDiscoveryAuthorization = {
  sourceId: string;
  permissionSnapshot: DiscoveryPermissionSnapshot;
};

function normalizeDuplicateText(value: string | null | undefined): string {
  return value?.toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() ?? '';
}

function hasMeaningfulChanges(
  candidate: typeof opportunityDiscoveryCandidates.$inferSelect,
  input: CandidateDiscoveryInput,
): boolean {
  const fields: Array<keyof CandidateDiscoveryInput> = [
    'title',
    'description',
    'category',
    'organisation',
    'location',
    'openingDate',
    'closingDate',
    'officialApplicationUrl',
    'fundingBenefits',
    'applicationInstructions',
    'sourceWithdrawn',
    'reviewNotes',
  ];
  if (fields.some((field) =>
    input[field] !== undefined &&
      normalizeDuplicateText(String(candidate[field] ?? '')) !==
        normalizeDuplicateText(String(input[field] ?? '')),
  )) return true;

  const arrayFields = [
    ['requirements', candidate.requirements, input.requirements],
    ['educationRequirements', candidate.educationRequirements, input.educationRequirements],
    ['eligibilityRequirements', candidate.eligibilityRequirements, input.eligibilityRequirements],
    ['skillsRequirements', candidate.skillsRequirements, input.skillsRequirements],
  ] as const;
  return arrayFields.some(([, previous, next]) =>
    next !== undefined &&
      JSON.stringify(previous.map(normalizeDuplicateText).sort()) !==
        JSON.stringify(next.map(normalizeDuplicateText).sort()),
  );
}

function validateCandidateSourceUrls(
  source: typeof opportunitySources.$inferSelect,
  input: CandidateDiscoveryInput,
): void {
  if (new URL(input.sourceUrl).hostname.toLowerCase() !==
      new URL(source.baseUrl).hostname.toLowerCase()) {
    throw new Error('Candidate source URL does not match the approved source domain.');
  }
  if (
    (source.sourceType === 'api' || source.sourceType === 'rss') &&
    canonicalizeUrl(input.sourceUrl) !== canonicalizeUrl(source.baseUrl)
  ) {
    throw new Error('Feed candidates must retain the exact approved source URL.');
  }
  if (source.sourceType === 'html') {
    const htmlSource = getConfiguredHtmlSource(source.baseUrl);
    if (!htmlSource || input.sourceUrl !== htmlSource.pageUrl) {
      throw new Error('Candidate source URL must match its configured official source page.');
    }
  }
  if (
    source.sourceType === 'html' &&
    (!input.advertUrl || !isAllowlistedAdvertUrl(source.baseUrl, input.advertUrl))
  ) {
    throw new Error('HTML candidates require an allowlisted official advert document URL.');
  }
}

export async function recordDiscoveryCandidate(
  input: CandidateDiscoveryInput,
  permissionSnapshot: DiscoveryPermissionSnapshot,
): Promise<{
  candidate: typeof opportunityDiscoveryCandidates.$inferSelect;
  duplicate: 'none' | 'possible' | 'exact';
}> {
  if (!isHttpsUrl(input.sourceUrl)) {
    throw new Error('Candidate source URL must use HTTPS.');
  }
  if (input.officialApplicationUrl && !isHttpsUrl(input.officialApplicationUrl)) {
    throw new Error('Candidate application URL must use HTTPS.');
  }
  if (input.advertUrl && !isHttpsUrl(input.advertUrl)) {
    throw new Error('Candidate advert URL must use HTTPS.');
  }
  if (input.closingDate && !isValidIsoDate(input.closingDate)) {
    throw new Error('Candidate closing date must be a valid YYYY-MM-DD date.');
  }
  const database = getDatabase();
  const canonicalUrl = canonicalizeUrl(input.advertUrl ?? input.sourceUrl);
  const externalIdentifier = input.externalIdentifier?.trim() || null;
  const [source] = await database
    .select()
    .from(opportunitySources)
    .where(eq(opportunitySources.id, input.sourceId))
    .limit(1);
  if (!source) throw new DiscoveryPermissionError('Discovery source was not found.');
  const permission = assessDiscoveryPermission(source);
  if (!permission.allowed) {
    throw new DiscoveryPermissionError(
      permission.reason ?? 'Discovery source permission is invalid.',
    );
  }
  if (!isContentWithinDiscoveryPermission(permission, input.category)) {
    throw new DiscoveryPermissionError(
      'Current source permission does not cover this opportunity content.',
    );
  }
  validateCandidateSourceUrls(source, input);
  const normalizedTitle = normalizeDuplicateText(input.title);
  const normalizedOrganisation = normalizeDuplicateText(input.organisation);
  const exactContentMatch = normalizedTitle && normalizedOrganisation && input.closingDate
    ? and(
        sql`lower(regexp_replace(${opportunities.title}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizedTitle}`,
        sql`lower(regexp_replace(${opportunities.organisation}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizedOrganisation}`,
        eq(opportunities.closingDate, input.closingDate),
      )
    : undefined;
  const duplicateConditions = [
    eq(opportunities.canonicalUrl, canonicalUrl),
    ...(input.officialApplicationUrl
      ? [eq(opportunities.officialApplicationUrl, canonicalizeUrl(input.officialApplicationUrl))]
      : []),
    ...(externalIdentifier
      ? [
          and(
            eq(opportunities.sourceId, input.sourceId),
            eq(opportunities.sourceExternalId, externalIdentifier),
          )!,
        ]
      : []),
    ...(exactContentMatch ? [exactContentMatch] : []),
  ];
  const existingOpportunity = await database
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(or(...duplicateConditions)!)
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
  const crossSourceCandidateConditions = [
    eq(opportunityDiscoveryCandidates.canonicalUrl, canonicalUrl),
    ...(input.officialApplicationUrl
      ? [
          eq(
            opportunityDiscoveryCandidates.officialApplicationUrl,
            canonicalizeUrl(input.officialApplicationUrl),
          ),
        ]
      : []),
    ...(normalizedTitle && normalizedOrganisation && input.closingDate
      ? [
          and(
            sql`lower(regexp_replace(${opportunityDiscoveryCandidates.title}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizedTitle}`,
            sql`lower(regexp_replace(${opportunityDiscoveryCandidates.organisation}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizedOrganisation}`,
            eq(opportunityDiscoveryCandidates.closingDate, input.closingDate),
          )!,
        ]
      : []),
  ];
  const [candidateDuplicate] = await database
    .select({ id: opportunityDiscoveryCandidates.id })
    .from(opportunityDiscoveryCandidates)
    .where(and(
      or(...crossSourceCandidateConditions)!,
      ...(existingCandidate[0]
        ? [sql`${opportunityDiscoveryCandidates.id} <> ${existingCandidate[0].id}`]
        : []),
    )!)
    .limit(1);
  const exactOpportunityMatch = existingOpportunity.find(
    ({ id }) => id !== existingCandidate[0]?.opportunityId,
  );
  const exactDuplicate = Boolean(exactOpportunityMatch || candidateDuplicate);
  let possibleDuplicate = false;
  if (!exactDuplicate && normalizedTitle && normalizedOrganisation) {
    const [possibleOpportunity] = await database
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(and(
        sql`lower(regexp_replace(${opportunities.title}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizedTitle}`,
        sql`lower(regexp_replace(${opportunities.organisation}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizedOrganisation}`,
        ...(existingCandidate[0]?.opportunityId
          ? [sql`${opportunities.id} <> ${existingCandidate[0].opportunityId}`]
          : []),
      )!)
      .limit(1);
    const [possibleCandidate] = await database
      .select({ id: opportunityDiscoveryCandidates.id })
      .from(opportunityDiscoveryCandidates)
      .where(and(
        sql`lower(regexp_replace(${opportunityDiscoveryCandidates.title}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizedTitle}`,
        sql`lower(regexp_replace(${opportunityDiscoveryCandidates.organisation}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizedOrganisation}`,
        ...(existingCandidate[0]
          ? [sql`${opportunityDiscoveryCandidates.id} <> ${existingCandidate[0].id}`]
          : []),
      )!)
      .limit(1);
    possibleDuplicate = Boolean(possibleOpportunity || possibleCandidate);
  }
  const duplicate = exactDuplicate ? 'exact' : possibleDuplicate ? 'possible' : 'none';
  const reviewNotes = [
    input.reviewNotes?.trim() || null,
    duplicate === 'exact'
      ? 'An exact match was found; do not approve this candidate as a new opportunity.'
      : duplicate === 'possible'
        ? 'A possible duplicate was found; compare it with existing records before approval.'
        : null,
  ].filter((note): note is string => Boolean(note)).join(' ');
  const candidateInput = { ...input, reviewNotes: reviewNotes || null };

  return database.transaction((transaction) =>
    withLockedDiscoveryPermission(
      async (verify) => {
        const [lockedSource] = await transaction
          .select()
          .from(opportunitySources)
          .where(eq(opportunitySources.id, input.sourceId))
          .for('update')
          .limit(1);
        if (!lockedSource) {
          throw new DiscoveryPermissionError('Discovery source was not found.');
        }
        validateCandidateSourceUrls(lockedSource, input);
        return verify(lockedSource);
      },
      input.category,
      async () => {
        if (existingCandidate[0]) {
          const existing = existingCandidate[0];
          const changed = hasMeaningfulChanges(existing, candidateInput);
          const [updated] = await transaction
            .update(opportunityDiscoveryCandidates)
            .set({
              ...candidateInput,
              opportunityId: existing.opportunityId ?? exactOpportunityMatch?.id ?? null,
              externalIdentifier,
              canonicalUrl,
              status: exactDuplicate
                ? 'duplicate'
                : input.closingDate && isExpiredIsoDate(input.closingDate)
                  ? 'expired'
                  : !changed && existing.status === 'approved'
                    ? 'approved'
                    : !changed && existing.status === 'rejected'
                      ? 'rejected'
                      : 'pending_review',
              ...(changed
                ? {
                    verificationStatus: 'unverified' as const,
                    reviewNotes: 'Rediscovered advert content changed and is being revalidated automatically.',
                    reviewedBy: null,
                    reviewedAt: null,
                  }
                : {}),
              lastCheckedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(opportunityDiscoveryCandidates.id, existing.id))
            .returning();
          if (!updated) throw new Error('Unable to update the discovered candidate.');
          return {
            candidate: updated,
            duplicate,
          };
        }

        const [candidate] = await transaction
          .insert(opportunityDiscoveryCandidates)
          .values({
            ...candidateInput,
            opportunityId: exactOpportunityMatch?.id ?? null,
            externalIdentifier,
            canonicalUrl,
            status: duplicate === 'exact'
              ? 'duplicate'
              : input.closingDate && isExpiredIsoDate(input.closingDate)
                ? 'expired'
                : 'pending_review',
            lastCheckedAt: new Date(),
          })
          .onConflictDoNothing()
          .returning();
        if (candidate) return { candidate, duplicate };

        const [existingAfterConflict] = await transaction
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
        if (!existingAfterConflict) {
          throw new Error('Unable to load the concurrent discovery candidate.');
        }
        const [updatedAfterConflict] = await transaction
          .update(opportunityDiscoveryCandidates)
          .set({
            ...input,
            opportunityId: existingAfterConflict.opportunityId ?? exactOpportunityMatch?.id ?? null,
            externalIdentifier,
            canonicalUrl,
            lastCheckedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(opportunityDiscoveryCandidates.id, existingAfterConflict.id))
          .returning();
        if (!updatedAfterConflict) throw new Error('Unable to update the discovered candidate.');
        return {
          candidate: updatedAfterConflict,
          duplicate: existingOpportunity.length > 0 ? 'exact' : duplicate,
        };
      },
      new Date(),
      permissionSnapshot,
    ),
  );
}

export async function recordAssistedOpportunityCandidate(
  authorization: AssistedDiscoveryAuthorization,
  input: AssistedOpportunityCandidate,
): Promise<{
  candidate: typeof opportunityDiscoveryCandidates.$inferSelect;
  duplicate: 'none' | 'possible' | 'exact';
}> {
  const sourceUrl = validateAssistedDiscoveryUrl(input.sourceUrl);
  if (
    !input.advertUrl ||
    validateAssistedDiscoveryUrl(input.advertUrl).hostname !== sourceUrl.hostname
  ) {
    throw new AssistedDiscoveryError('UNSAFE_DESTINATION');
  }
  const database = getDatabase();
  const [source] = await database
    .select()
    .from(opportunitySources)
    .where(eq(opportunitySources.id, authorization.sourceId))
    .limit(1);
  if (
    !source ||
    !matchesDiscoveryPermissionSnapshot(source, authorization.permissionSnapshot)
  ) {
    throw new AssistedDiscoveryError('PERMISSION_REQUIRED');
  }
  const permission = assessDiscoveryPermission(source);
  if (!permission.allowed ||
      !isContentWithinDiscoveryPermission(permission, input.category)) {
    throw new AssistedDiscoveryError('PERMISSION_REQUIRED');
  }
  if (!isAssistedUrlWithinSource(source, sourceUrl)) {
    throw new AssistedDiscoveryError('UNSAFE_DESTINATION');
  }
  try {
    return await recordDiscoveryCandidate(
      { ...input, sourceId: source.id, runId: null },
      authorization.permissionSnapshot,
    );
  } catch (error) {
    if (error instanceof DiscoveryPermissionError) {
      throw new AssistedDiscoveryError('PERMISSION_REQUIRED');
    }
    throw error;
  }
}

export type AssistedExtractionDependencies = {
  loadSource?: (
    sourceId: string,
  ) => Promise<(
    DiscoveryPermissionSource &
    Pick<typeof opportunitySources.$inferSelect, 'sourceType'>
  ) | undefined>;
  extract?: (
    url: string,
  ) => Promise<Awaited<ReturnType<typeof extractAssistedOpportunityFromUrl>>>;
};

export async function extractAssistedOpportunityFromAuthorizedSource(
  urlValue: string,
  authorization: AssistedDiscoveryAuthorization,
  dependencies: AssistedExtractionDependencies = {},
): Promise<Awaited<ReturnType<typeof extractAssistedOpportunityFromUrl>>> {
  const url = validateAssistedDiscoveryUrl(urlValue);
  const loadSource = dependencies.loadSource ?? (async (sourceId: string) => {
    const [source] = await getDatabase()
      .select()
      .from(opportunitySources)
      .where(eq(opportunitySources.id, sourceId))
      .limit(1);
    return source;
  });
  const source = await loadSource(authorization.sourceId);
  if (
    !source ||
    !matchesDiscoveryPermissionSnapshot(source, authorization.permissionSnapshot) ||
    !assessDiscoveryPermission(source).allowed
  ) {
    throw new AssistedDiscoveryError('PERMISSION_REQUIRED');
  }
  if (!isAssistedUrlWithinSource(source, url)) {
    throw new AssistedDiscoveryError('UNSAFE_DESTINATION');
  }
  return (dependencies.extract ?? extractAssistedOpportunityFromUrl)(url.toString());
}

function isAssistedUrlWithinSource(
  source: Pick<typeof opportunitySources.$inferSelect, 'sourceType' | 'baseUrl'>,
  url: URL,
): boolean {
  if (source.sourceType !== 'html') return false;
  const sourceUrl = new URL(source.baseUrl);
  return url.origin === sourceUrl.origin &&
    (url.toString() === sourceUrl.toString() ||
      isAllowlistedAdvertUrl(source.baseUrl, url.toString()));
}

export async function authorizeAssistedOpportunityUrl(
  urlValue: string,
): Promise<AssistedDiscoveryAuthorization> {
  const url = validateAssistedDiscoveryUrl(urlValue);
  const sources = await getDatabase()
    .select()
    .from(opportunitySources)
    .where(and(
      eq(opportunitySources.enabled, true),
      eq(opportunitySources.paused, false),
      eq(opportunitySources.accessApproved, true),
    ));
  const source = sources.find((candidate) => {
    const permission = assessDiscoveryPermission(candidate);
    return permission.allowed && isAssistedUrlWithinSource(candidate, url);
  });
  if (!source) throw new AssistedDiscoveryError('PERMISSION_REQUIRED');
  return {
    sourceId: source.id,
    permissionSnapshot: createDiscoveryPermissionSnapshot(source),
  };
}

async function assessCandidateForReview(
  candidateId: string,
  duplicateFound: 'none' | 'possible' | 'exact' = 'none',
): Promise<'review' | 'duplicate' | 'expired' | 'rejected' | 'unchanged'> {
  const database = getDatabase();
  const [candidate] = await database
    .select()
    .from(opportunityDiscoveryCandidates)
    .where(eq(opportunityDiscoveryCandidates.id, candidateId))
    .limit(1);
  if (!candidate) throw new Error('Discovered candidate was not found.');

  const [source] = await database
    .select({
      id: opportunitySources.id,
      name: opportunitySources.name,
      publisherName: opportunitySources.publisherName,
      baseUrl: opportunitySources.baseUrl,
      sourceType: opportunitySources.sourceType,
      enabled: opportunitySources.enabled,
      paused: opportunitySources.paused,
      accessApproved: opportunitySources.accessApproved,
      termsUrl: opportunitySources.termsUrl,
      permissionExpiresAt: opportunitySources.permissionExpiresAt,
      permissionScope: opportunitySources.permissionScope,
      accessNotes: opportunitySources.accessNotes,
    })
    .from(opportunitySources)
    .where(eq(opportunitySources.id, candidate.sourceId))
    .limit(1);
  const automaticSource: AutomaticDiscoverySource | null = source
    ? source
    : null;
  const decision = await processAutomaticOpportunity(
    candidate,
    automaticSource,
    {
      async apply(decision: DiscoveryDecision) {
        if (decision.outcome === 'publish') {
          throw new Error('Discovery candidates must be approved by an administrator before publication.');
        }
        if (
          ((candidate.status === 'approved' &&
            candidate.verificationStatus === 'verified') ||
            candidate.status === 'rejected') &&
          decision.outcome === 'hold' &&
          decision.reasonCodes.length === 1 &&
          decision.reasonCodes[0] === 'ADMIN_REVIEW_REQUIRED'
        ) {
          return 'applied';
        }

        const expired = decision.reasonCodes.includes('CLOSING_DATE_FUTURE');
        const duplicate = decision.reasonCodes.includes('DUPLICATE_CHECK');
        const candidateChanged = candidate.decisionReasonCodes.includes('CANDIDATE_CHANGED') ||
          candidate.reviewNotes?.includes('Rediscovered advert content changed') === true;
        const decisionReasonCodes = candidateChanged
          ? [...new Set([...decision.reasonCodes, 'CANDIDATE_CHANGED'])]
          : decision.reasonCodes;
        await database.transaction(async (transaction) => {
          await transaction
            .update(opportunityDiscoveryCandidates)
            .set({
              status: expired
                ? 'expired'
                : duplicate
                  ? 'duplicate'
                  : decision.outcome === 'reject'
                    ? 'rejected'
                    : 'pending_review',
              decisionOutcome: decision.outcome,
              decisionReasonCodes,
              decisionAt: decision.decidedAt,
              verificationStatus: 'unverified',
              reviewNotes: [
                candidateChanged
                  ? 'Rediscovered advert content changed and is being revalidated automatically.'
                  : null,
                decision.reasonCodes.length > 0
                  ? `Automatic decision: ${decision.reasonCodes.join(', ')}`
                  : null,
              ].filter((note): note is string => Boolean(note)).join(' ') || null,
              updatedAt: decision.decidedAt,
            })
            .where(eq(opportunityDiscoveryCandidates.id, candidate.id));
        });
        return duplicate ? 'duplicate' : 'applied';
      },
    },
    {
      duplicate: candidate.status === 'duplicate' ? 'exact' : duplicateFound,
    },
  );
  if (decision.reasonCodes.includes('DUPLICATE_CHECK')) {
    return 'duplicate';
  }
  if (decision.reasonCodes.includes('CLOSING_DATE_FUTURE')) return 'expired';
  if (decision.outcome === 'reject') return 'rejected';
  if (
    ((candidate.status === 'approved' &&
      candidate.verificationStatus === 'verified') ||
      candidate.status === 'rejected') &&
    decision.reasonCodes.includes('ADMIN_REVIEW_REQUIRED')
  ) return 'unchanged';
  return 'review';
}

async function runDiscoverySources(
  adminUserId: string | null,
  approvedOnly: boolean,
  deploymentSourceUrls?: string[],
): Promise<{ runs: (typeof opportunityDiscoveryRuns.$inferSelect)[] }> {
  const database = getDatabase();
  const sourceProjection = {
    id: opportunitySources.id,
    name: opportunitySources.name,
    sourceType: opportunitySources.sourceType,
    baseUrl: opportunitySources.baseUrl,
    publisherName: opportunitySources.publisherName,
    enabled: opportunitySources.enabled,
    paused: opportunitySources.paused,
    accessApproved: opportunitySources.accessApproved,
    termsUrl: opportunitySources.termsUrl,
    permissionExpiresAt: opportunitySources.permissionExpiresAt,
    permissionScope: opportunitySources.permissionScope,
    accessNotes: opportunitySources.accessNotes,
    pollIntervalMinutes: opportunitySources.pollIntervalMinutes,
    lastCheckedAt: opportunitySources.lastCheckedAt,
  };
  const sources = !approvedOnly
    ? await database
        .select(sourceProjection)
        .from(opportunitySources)
        .where(and(
          eq(opportunitySources.enabled, true),
          eq(opportunitySources.paused, false),
        ))
    : deploymentSourceUrls && deploymentSourceUrls.length > 0
      ? await database
          .select(sourceProjection)
          .from(opportunitySources)
          .where(and(
              eq(opportunitySources.enabled, true),
              eq(opportunitySources.paused, false),
              eq(opportunitySources.accessApproved, true),
              inArray(opportunitySources.baseUrl, deploymentSourceUrls),
          ))
      : [];

  const now = new Date();
  const dueSources = sources.filter((source) =>
    isDiscoverySourceDue(source.lastCheckedAt, source.pollIntervalMinutes, now),
  );
  const runs: (typeof opportunityDiscoveryRuns.$inferSelect)[] = [];

  if (dueSources.length === 0) {
    const [run] = await database
      .insert(opportunityDiscoveryRuns)
      .values({
        triggeredBy: adminUserId,
        status: 'skipped',
        errorSummary: approvedOnly
          ? 'No approved and enabled discovery sources are due for checking.'
          : 'No enabled discovery sources are registered.',
        startedAt: now,
        finishedAt: now,
      })
      .returning();
    if (!run) throw new Error('Unable to create the discovery run record.');
    return { runs: [run] };
  }

  if (approvedOnly) {
    const circuitWindowStart = new Date(now.getTime() - 30 * 60_000);
    const recentRuns = await database
      .select({ status: opportunityDiscoveryRuns.status })
      .from(opportunityDiscoveryRuns)
      .where(and(
        isNotNull(opportunityDiscoveryRuns.sourceId),
        inArray(opportunityDiscoveryRuns.status, ['completed', 'failed']),
        sql`${opportunityDiscoveryRuns.startedAt} >= ${circuitWindowStart}`,
      ))
      .orderBy(desc(opportunityDiscoveryRuns.startedAt))
      .limit(3);
    if (shouldOpenGlobalDiscoveryCircuit(recentRuns.map(({ status }) => status))) {
      const [run] = await database
        .insert(opportunityDiscoveryRuns)
        .values({
          status: 'skipped',
          errorSummary: 'Global discovery circuit breaker is open after consecutive source failures.',
          startedAt: now,
          finishedAt: now,
        })
        .returning();
      if (!run) throw new Error('Unable to record the circuit-breaker discovery run.');
      return { runs: [run] };
    }
  }

  await runIsolatedSourceJobs(dueSources, async (source) => {
    const htmlConfig = source.sourceType === 'html'
      ? getConfiguredHtmlSource(source.baseUrl)
      : undefined;
    const feedConfig = source.sourceType === 'api' || source.sourceType === 'rss'
      ? {
          name: source.name,
          baseUrl: source.baseUrl,
          sourceType: source.sourceType,
          organisation: source.publisherName,
        }
      : undefined;
    const permission = assessDiscoveryPermission(source, now);
    const runStatus = !permission.allowed
      ? 'skipped' as const
      : htmlConfig || feedConfig
          ? 'running' as const
          : 'skipped' as const;
    const skipReason = !permission.allowed
      ? permission.reason
      : !htmlConfig && !feedConfig
        ? 'No adapter is implemented for this source type.'
        : source.sourceType === 'html' && !htmlConfig
          ? 'Source URL is not in the HTML adapter allowlist.'
          : null;
    const [run] = await database
      .insert(opportunityDiscoveryRuns)
      .values({
        sourceId: source.id,
        triggeredBy: adminUserId,
        status: runStatus,
        errorSummary: skipReason,
        startedAt: new Date(),
        ...(runStatus === 'skipped' ? { finishedAt: new Date() } : {}),
      })
      .returning();
    if (!run) throw new Error('Unable to create the discovery run record.');
    if (runStatus === 'skipped' || (!htmlConfig && !feedConfig)) {
      await database
        .update(opportunitySources)
        .set({ lastCheckedAt: now, updatedAt: now })
        .where(eq(opportunitySources.id, source.id));
      runs.push(run);
      return;
    }

    const [currentSource] = await database
      .select(sourceProjection)
      .from(opportunitySources)
      .where(eq(opportunitySources.id, source.id))
      .limit(1);
    const currentPermission = currentSource
      ? assessDiscoveryPermission(currentSource)
      : null;
    if (
      !currentSource ||
      !matchesDiscoveryPermissionSnapshot(source, createDiscoveryPermissionSnapshot(currentSource)) ||
      !currentPermission?.allowed
    ) {
      const errorSummary = !currentSource
        ? 'Discovery source was removed before retrieval began.'
        : 'Discovery source permission or configuration changed before retrieval began.';
      const [skipped] = await database
        .update(opportunityDiscoveryRuns)
        .set({
          status: 'skipped',
          errorSummary,
          finishedAt: new Date(),
        })
        .where(eq(opportunityDiscoveryRuns.id, run.id))
        .returning();
      if (!skipped) throw new Error('Unable to record the skipped discovery run.');
      runs.push(skipped);
      return;
    }

    const permissionSnapshot = createDiscoveryPermissionSnapshot(currentSource);
    let discoveredCount = 0;
    let reviewCount = 0;
    let duplicateCount = 0;
    let expiredCount = 0;
    let rejectedCount = 0;
    let permissionBlockedCount = 0;
    let candidateFailureCount = 0;
    try {
      const discovery = htmlConfig
        ? await discoverHtmlSource(htmlConfig)
        : await discoverFeedSource({
            name: source.name,
            baseUrl: source.baseUrl,
            sourceType: source.sourceType as 'api' | 'rss',
          });
      await runIsolatedSourceJobs(discovery.candidates, async (input) => {
        if (!isContentWithinDiscoveryPermission(currentPermission, input.category)) {
          permissionBlockedCount += 1;
          return;
        }
        const recorded = await recordDiscoveryCandidate({
          sourceId: source.id,
          runId: run.id,
          ...input,
        }, permissionSnapshot);
        discoveredCount += 1;
        const outcome = await assessCandidateForReview(
          recorded.candidate.id,
          recorded.duplicate,
        );
        if (outcome === 'duplicate' || recorded.duplicate === 'exact') duplicateCount += 1;
        if (outcome === 'expired') expiredCount += 1;
        if (outcome === 'review') reviewCount += 1;
        if (outcome === 'rejected') rejectedCount += 1;
      }, (input, error) => {
        candidateFailureCount += 1;
        console.error('A discovered candidate could not be recorded for review.', {
          sourceId: source.id,
          runId: run.id,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        });
      });
      const partialOutcome = discovery.warnings.length > 0 ||
        permissionBlockedCount > 0 ||
        candidateFailureCount > 0;
      const [completed] = await database
        .update(opportunityDiscoveryRuns)
        .set({
          status: 'completed',
          discoveredCount,
          importedCount: 0,
          reviewCount,
          duplicateCount,
          errorSummary: partialOutcome
            ? 'Discovery completed with partial results; see run details for skipped or failed items.'
            : null,
          details: {
            processingOutcome: partialOutcome ? 'partial' : 'complete',
            candidateSavedCount: discoveredCount,
            expiredCount,
            rejectedCount,
            permissionBlockedCount,
            candidateFailureCount,
            warningCount: discovery.warnings.length,
            warnings: discovery.warnings,
          },
          finishedAt: new Date(),
        })
        .where(eq(opportunityDiscoveryRuns.id, run.id))
        .returning();
      await database
        .update(opportunitySources)
        .set({ lastCheckedAt: new Date(), updatedAt: new Date() })
        .where(eq(opportunitySources.id, source.id));
      if (!completed) throw new Error('Unable to complete the discovery run record.');
      runs.push(completed);
    } catch (error: unknown) {
      const safeMessage = error instanceof DiscoveryAdapterError
        ? error.statusCode
          ? `Source request failed with HTTP status ${error.statusCode}.`
          : `Source discovery stopped: ${error.code.toLowerCase().replaceAll('_', ' ')}.`
        : 'Source discovery failed; see server logs for safe diagnostics.';
      const [failed] = await database
        .update(opportunityDiscoveryRuns)
        .set({
          status: 'failed',
          discoveredCount,
          importedCount: 0,
          reviewCount,
          duplicateCount,
          details: {
            candidateSavedCount: discoveredCount,
            expiredCount,
            rejectedCount,
            permissionBlockedCount,
          },
          errorSummary: safeMessage,
          finishedAt: new Date(),
        })
        .where(eq(opportunityDiscoveryRuns.id, run.id))
        .returning();
      await database
        .update(opportunitySources)
        .set({ lastCheckedAt: new Date(), updatedAt: new Date() })
        .where(eq(opportunitySources.id, source.id));
      if (!failed) throw new Error('Unable to record the failed discovery run.');
      runs.push(failed);
    }
  }, (source, error) => {
    console.error('Discovery source run could not be recorded safely; continuing with remaining sources.', {
      sourceId: source.id,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
  });
  return { runs };
}

const discoveryLockNamespace = 0x41475249;
const discoveryLockKey = 0x44495343;

async function recordSkippedRun(
  triggeredBy: string | null,
  errorSummary: string,
): Promise<void> {
  const now = new Date();
  await getDatabase()
    .insert(opportunityDiscoveryRuns)
    .values({
      triggeredBy,
      status: 'skipped',
      errorSummary,
      startedAt: now,
      finishedAt: now,
    });
}

export async function startManualDiscoveryRun(adminUserId: string): Promise<{
  runs: (typeof opportunityDiscoveryRuns.$inferSelect)[];
}> {
  const result = await withAdvisoryLock(
    discoveryLockNamespace,
    discoveryLockKey,
    () => runDiscoverySources(adminUserId, false),
  );
  if (!result) {
    await recordSkippedRun(adminUserId, 'Another opportunity discovery run is already in progress.');
    throw new Error('Another opportunity discovery run is already in progress.');
  }
  return result;
}

export async function startScheduledDiscoveryRun(
  _schedulerIntervalMs: number,
  deploymentSourceUrls: string[],
): Promise<void> {
  const result = await withAdvisoryLock(
    discoveryLockNamespace,
    discoveryLockKey,
    () => runDiscoverySources(null, true, deploymentSourceUrls),
  );
  if (!result) {
    await recordSkippedRun(null, 'Another opportunity discovery run is already in progress.');
    console.info('Automatic opportunity discovery skipped because another run is active.');
  }
}
