import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';

import { env } from '../config/env.js';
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
import { discoverFeedSource } from './feed-opportunity-discovery-adapter.js';
import { isAllowlistedAdvertUrl } from './html-discovery-sources.js';
import { closeExpiredOpportunitiesIfConfiguredSources } from './discovery-expiry.js';
import {
  processAutomaticOpportunity,
  shouldCloseExistingOpportunity,
} from './automatic-opportunity-publisher.js';
import { shouldOpenGlobalDiscoveryCircuit } from './discovery-circuit-breaker.js';
import { runIsolatedSourceJobs } from './isolated-source-jobs.js';
import type {
  AutomaticDiscoverySource,
  DiscoveryDecision,
} from './discovery-decision.js';
import { recordNewOpportunityNotifications } from './notification-service.js';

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
};

export function isAutomaticDiscoveryPublicationEnabled(): boolean {
  return env.automaticOpportunityPublishingEnabled;
}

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

export async function recordDiscoveryCandidate(
  input: CandidateDiscoveryInput,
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
    .select({
      enabled: opportunitySources.enabled,
      paused: opportunitySources.paused,
      accessApproved: opportunitySources.accessApproved,
      baseUrl: opportunitySources.baseUrl,
      sourceType: opportunitySources.sourceType,
    })
    .from(opportunitySources)
    .where(eq(opportunitySources.id, input.sourceId))
    .limit(1);
  if (!source || !source.enabled || source.paused || !source.accessApproved) {
    throw new Error('Discovery source must be enabled and access-approved before importing.');
  }
  if (new URL(input.sourceUrl).hostname.toLowerCase() !==
      new URL(source.baseUrl).hostname.toLowerCase()) {
    throw new Error('Candidate source URL does not match the approved source domain.');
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
  if (existingOpportunity[0]) {
    await database
      .update(opportunities)
      .set({ lastCheckedAt: new Date(), updatedAt: new Date() })
      .where(eq(opportunities.id, existingOpportunity[0].id));
  }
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
  const exactDuplicate =
    existingOpportunity.some(({ id }) => id !== existingCandidate[0]?.opportunityId) ||
    Boolean(candidateDuplicate);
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

  if (existingCandidate[0]) {
    const existing = existingCandidate[0];
    const changed = hasMeaningfulChanges(existing, input);
    const [updated] = await database
      .update(opportunityDiscoveryCandidates)
      .set({
        ...input,
        externalIdentifier,
        canonicalUrl,
        status: exactDuplicate
          ? 'duplicate'
          : input.closingDate && isExpiredIsoDate(input.closingDate)
            ? 'expired'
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

  const [candidate] = await database
    .insert(opportunityDiscoveryCandidates)
    .values({
      ...input,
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

  const [existingAfterConflict] = await database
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
  const [updatedAfterConflict] = await database
    .update(opportunityDiscoveryCandidates)
    .set({
      ...input,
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
}

async function publishOrRefreshCandidate(
  candidateId: string,
  duplicateFound: 'none' | 'possible' | 'exact' = 'none',
): Promise<'published' | 'refreshed' | 'review' | 'duplicate' | 'expired' | 'rejected'> {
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
    })
    .from(opportunitySources)
    .where(eq(opportunitySources.id, candidate.sourceId))
    .limit(1);
  const automaticSource: AutomaticDiscoverySource | null = source
    ? source
    : null;
  const [existingOpportunity] = candidate.opportunityId
    ? await database
      .select({ status: opportunities.status })
      .from(opportunities)
      .where(eq(opportunities.id, candidate.opportunityId))
      .limit(1)
    : [];
  const wasPublic = existingOpportunity?.status === 'published';
  let publishedOpportunity: typeof opportunities.$inferSelect | undefined;
  const decision = await processAutomaticOpportunity(
    candidate,
    automaticSource,
    {
      async apply(decision: DiscoveryDecision) {
        if (decision.outcome !== 'publish') {
          const expired = decision.reasonCodes.includes('CLOSING_DATE_FUTURE');
          const duplicate = decision.reasonCodes.includes('DUPLICATE_CHECK');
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
                decisionReasonCodes: decision.reasonCodes,
                decisionAt: decision.decidedAt,
                verificationStatus: 'unverified',
                reviewNotes: decision.reasonCodes.length > 0
                  ? `Automatic decision: ${decision.reasonCodes.join(', ')}`
                  : null,
                updatedAt: decision.decidedAt,
              })
              .where(eq(opportunityDiscoveryCandidates.id, candidate.id));
            if (
              candidate.opportunityId &&
              shouldCloseExistingOpportunity(decision)
            ) {
              await transaction
                .update(opportunities)
                .set({ status: 'closed', lastCheckedAt: decision.decidedAt, updatedAt: decision.decidedAt })
                .where(eq(opportunities.id, candidate.opportunityId));
            }
          });
          return duplicate ? 'duplicate' : 'applied';
        }

        const canonicalUrl = canonicalizeUrl(candidate.advertUrl ?? candidate.sourceUrl);
        const duplicateConditions = [
          eq(opportunities.canonicalUrl, canonicalUrl),
          ...(candidate.officialApplicationUrl
            ? [eq(
                opportunities.officialApplicationUrl,
                canonicalizeUrl(candidate.officialApplicationUrl),
              )]
            : []),
          ...(candidate.title && candidate.organisation && candidate.closingDate
            ? [and(
                sql`lower(regexp_replace(${opportunities.title}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizeDuplicateText(candidate.title)}`,
                sql`lower(regexp_replace(${opportunities.organisation}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizeDuplicateText(candidate.organisation)}`,
                eq(opportunities.closingDate, candidate.closingDate),
              )!]
            : []),
        ];
        let duplicate = false;
        await database.transaction(async (transaction) => {
          const matches = await transaction
            .select({ id: opportunities.id })
            .from(opportunities)
            .where(and(
              or(...duplicateConditions)!,
              ...(candidate.opportunityId
                ? [sql`${opportunities.id} <> ${candidate.opportunityId}`]
                : []),
            )!)
            .limit(1);
          if (matches.length > 0) {
            duplicate = true;
            return;
          }

          const opportunityValues = {
            title: candidate.title!,
            description: candidate.description!,
            category: candidate.category!,
            organisation: candidate.organisation!,
            requirements: candidate.requirements,
            educationRequirements: candidate.educationRequirements,
            eligibilityRequirements: candidate.eligibilityRequirements,
            skillsRequirements: candidate.skillsRequirements,
            location: candidate.location!,
            openingDate: candidate.openingDate,
            closingDate: candidate.closingDate!,
            fundingBenefits: candidate.fundingBenefits,
            applicationInstructions: candidate.applicationInstructions,
            officialApplicationUrl: candidate.officialApplicationUrl!,
            sourceName: source?.name ?? null,
            sourceUrl: candidate.sourceUrl,
            advertUrl: candidate.advertUrl,
            sourceId: candidate.sourceId,
            sourceExternalId: candidate.externalIdentifier,
            canonicalUrl,
            verificationStatus: 'unverified',
            lastCheckedAt: decision.decidedAt,
            status: 'published',
          } as const;
          const [opportunity] = candidate.opportunityId
            ? await transaction
              .update(opportunities)
              .set({ ...opportunityValues, updatedAt: decision.decidedAt })
              .where(eq(opportunities.id, candidate.opportunityId))
              .returning()
            : await transaction
              .insert(opportunities)
              .values(opportunityValues)
              .returning();
          if (!opportunity) throw new Error('Automatic publication did not create an opportunity.');
          publishedOpportunity = opportunity;
          await transaction
            .update(opportunityDiscoveryCandidates)
            .set({
              status: 'auto_published',
              decisionOutcome: 'publish',
              decisionReasonCodes: decision.reasonCodes,
              decisionAt: decision.decidedAt,
              verificationStatus: 'unverified',
              reviewNotes: null,
              opportunityId: opportunity.id,
              lastCheckedAt: decision.decidedAt,
              updatedAt: decision.decidedAt,
            })
            .where(eq(opportunityDiscoveryCandidates.id, candidate.id));
        });
        if (duplicate) return 'duplicate';
        return 'applied';
      },
    },
    {
      duplicate: candidate.status === 'duplicate' ? 'exact' : duplicateFound,
      publicationEnabled: isAutomaticDiscoveryPublicationEnabled(),
    },
  );
  if (decision.outcome === 'publish' && publishedOpportunity && !wasPublic) {
    await recordNewOpportunityNotifications(publishedOpportunity);
  }
  if (decision.reasonCodes.includes('DUPLICATE_CHECK')) {
    return 'duplicate';
  }
  if (decision.outcome === 'publish') return wasPublic ? 'refreshed' : 'published';
  if (decision.reasonCodes.includes('CLOSING_DATE_FUTURE')) return 'expired';
  if (decision.outcome === 'reject') return 'rejected';
  return 'review';
}

async function runDiscoverySources(
  adminUserId: string | null,
  approvedOnly: boolean,
  schedulerIntervalMs?: number,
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
  const dueSources = schedulerIntervalMs === undefined
    ? sources
    : sources.filter((source) => {
        const effectiveInterval = Math.min(
          source.pollIntervalMinutes * 60_000,
          schedulerIntervalMs,
        );
        return !source.lastCheckedAt ||
          now.getTime() - source.lastCheckedAt.getTime() >= effectiveInterval;
      });
  const runs: (typeof opportunityDiscoveryRuns.$inferSelect)[] = [];

  await closeExpiredOpportunitiesIfConfiguredSources(
    approvedOnly,
    deploymentSourceUrls,
    async () => database
      .update(opportunities)
      .set({ status: 'closed', updatedAt: now })
      .where(and(
        eq(opportunities.status, 'published'),
        sql`${opportunities.closingDate} < CURRENT_DATE`,
      )),
  );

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
    const runStatus = !source.accessApproved
      ? 'skipped' as const
      : htmlConfig || feedConfig
          ? 'running' as const
          : 'skipped' as const;
    const skipReason = !source.accessApproved
      ? 'Source access approval is required.'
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
      runs.push(run);
      return;
    }

    let discoveredCount = 0;
    let importedCount = 0;
    let reviewCount = 0;
    let duplicateCount = 0;
    let expiredCount = 0;
    let refreshedCount = 0;
    let rejectedCount = 0;
    try {
      const discovery = htmlConfig
        ? await discoverHtmlSource(htmlConfig)
        : await discoverFeedSource({
            name: source.name,
            baseUrl: source.baseUrl,
            sourceType: source.sourceType as 'api' | 'rss',
          });
      for (const input of discovery.candidates) {
        const recorded = await recordDiscoveryCandidate({
          sourceId: source.id,
          runId: run.id,
          ...input,
        });
        discoveredCount += 1;
        const outcome = await publishOrRefreshCandidate(recorded.candidate.id, recorded.duplicate);
        if (outcome === 'published') importedCount += 1;
        if (outcome === 'refreshed') refreshedCount += 1;
        if (outcome === 'duplicate' || recorded.duplicate === 'exact') duplicateCount += 1;
        if (outcome === 'expired') expiredCount += 1;
        if (outcome === 'review') reviewCount += 1;
        if (outcome === 'rejected') rejectedCount += 1;
      }
      const [completed] = await database
        .update(opportunityDiscoveryRuns)
        .set({
          status: 'completed',
          discoveredCount,
          importedCount,
          reviewCount,
          duplicateCount,
          errorSummary: discovery.warnings.length > 0
            ? 'Some advert documents could not be fully read; candidates were retained for review.'
            : null,
          details: {
            expiredCount,
            refreshedCount,
            rejectedCount,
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
          importedCount,
          reviewCount,
          duplicateCount,
          details: { expiredCount, refreshedCount, rejectedCount },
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
  schedulerIntervalMs: number,
  deploymentSourceUrls: string[],
): Promise<void> {
  const result = await withAdvisoryLock(
    discoveryLockNamespace,
    discoveryLockKey,
    () => runDiscoverySources(null, true, schedulerIntervalMs, deploymentSourceUrls),
  );
  if (!result) {
    await recordSkippedRun(null, 'Another opportunity discovery run is already in progress.');
    console.info('Automatic opportunity discovery skipped because another run is active.');
  }
}
