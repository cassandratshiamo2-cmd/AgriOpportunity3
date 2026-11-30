import { and, desc, eq, ne, or, sql } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import { toPublicOpportunity } from '../services/opportunity-api-response.js';
import {
  opportunityDiscoveryCandidates,
  opportunityDiscoveryRuns,
  opportunitySources,
  opportunities,
} from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/require-role.js';
import {
  recordNewOpportunityNotifications,
  requestClosingReminderSync,
} from '../services/notification-service.js';
import {
  getHtmlDiscoverySource as getConfiguredHtmlSource,
  isAllowlistedAdvertUrl,
} from '../services/html-discovery-sources.js';
import {
  canonicalizeUrl,
  discoveryCandidateEditSchema,
  discoverySourceInputSchema,
  isExpiredIsoDate,
  isHttpsUrl,
  isValidIsoDate,
  validateCandidateForApproval,
} from '../services/discovery-validation.js';
import { startManualDiscoveryRun } from '../services/opportunity-discovery-service.js';
import {
  assessDiscoveryPermission,
  isContentWithinDiscoveryPermission,
} from '../services/discovery-permission.js';
import { getAuthenticatedUserId, parseInteger } from './route-utils.js';

const router = Router();
router.use(authenticate, requireRole('admin'));

function toDiscoverySourceResponse(source: typeof opportunitySources.$inferSelect) {
  const { deploymentManaged: _deploymentManaged, ...publicSource } = source;
  return publicSource;
}

router.get('/sources', async (_request, response) => {
  const items = await getDatabase()
    .select()
    .from(opportunitySources)
    .orderBy(desc(opportunitySources.createdAt));
  const withRunStatus = await Promise.all(items.map(async (source) => {
    const [latestRun] = await getDatabase()
      .select({
        status: opportunityDiscoveryRuns.status,
        errorSummary: opportunityDiscoveryRuns.errorSummary,
        startedAt: opportunityDiscoveryRuns.startedAt,
      })
      .from(opportunityDiscoveryRuns)
      .where(eq(opportunityDiscoveryRuns.sourceId, source.id))
      .orderBy(desc(opportunityDiscoveryRuns.startedAt))
      .limit(1);
    const [lastSuccess] = await getDatabase()
      .select({ discoveredAt: opportunityDiscoveryRuns.finishedAt })
      .from(opportunityDiscoveryRuns)
      .where(and(
        eq(opportunityDiscoveryRuns.sourceId, source.id),
        eq(opportunityDiscoveryRuns.status, 'completed'),
      ))
      .orderBy(desc(opportunityDiscoveryRuns.finishedAt))
      .limit(1);
    const [lastFailure] = await getDatabase()
      .select({ failedAt: opportunityDiscoveryRuns.startedAt })
      .from(opportunityDiscoveryRuns)
      .where(and(
        eq(opportunityDiscoveryRuns.sourceId, source.id),
        eq(opportunityDiscoveryRuns.status, 'failed'),
      ))
      .orderBy(desc(opportunityDiscoveryRuns.startedAt))
      .limit(1);
    return {
      ...toDiscoverySourceResponse(source),
      permissionAssessment: assessDiscoveryPermission(source),
      lastSuccessfulDiscoveryAt: lastSuccess?.discoveredAt ?? null,
      lastFailureAt: lastFailure?.failedAt ?? null,
      lastError: latestRun?.errorSummary ?? null,
      healthStatus: !source.enabled || source.paused
        ? 'paused'
        : latestRun?.status === 'failed'
          ? 'degraded'
          : latestRun?.status === 'completed'
            ? 'healthy'
            : 'unknown',
    };
  }));
  response.json({ items: withRunStatus });
});

router.post('/sources', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const input = discoverySourceInputSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: 'Discovery source details are invalid.' });
    return;
  }
  if (input.data.enabled && !input.data.accessApproved) {
    response.status(400).json({ error: 'Confirm permitted source access before enabling it.' });
    return;
  }
  if (input.data.accessApproved) {
    const permission = assessDiscoveryPermission({
      baseUrl: canonicalizeUrl(input.data.baseUrl),
      enabled: input.data.enabled ?? false,
      paused: input.data.paused ?? false,
      accessApproved: input.data.accessApproved,
      termsUrl: input.data.termsUrl ?? null,
      permissionExpiresAt: input.data.permissionExpiresAt ?? null,
      permissionScope: input.data.permissionScope ?? [],
      accessNotes: input.data.accessNotes ?? null,
    }, new Date(), { requireEnabled: false });
    if (!permission.allowed) {
      response.status(400).json({ error: permission.reason });
      return;
    }
  }
  const [source] = await getDatabase()
    .insert(opportunitySources)
    .values({
      ...input.data,
      baseUrl: canonicalizeUrl(input.data.baseUrl),
      createdBy: userId,
    })
    .returning();
  response.status(201).json({
    source: source ? toDiscoverySourceResponse(source) : undefined,
  });
});

router.patch('/sources/:id', async (request, response) => {
  const id = z.string().uuid().safeParse(request.params.id);
  const input = discoverySourceInputSchema.partial().safeParse(request.body);
  if (!id.success || !input.success || Object.keys(input.data).length === 0) {
    response.status(400).json({ error: 'Source ID or source details are invalid.' });
    return;
  }
  const database = getDatabase();
  const [existing] = await database
    .select()
    .from(opportunitySources)
    .where(eq(opportunitySources.id, id.data))
    .limit(1);
  if (!existing) {
    response.status(404).json({ error: 'Discovery source not found.' });
    return;
  }
  const normalizedBaseUrl = input.data.baseUrl
    ? canonicalizeUrl(input.data.baseUrl)
    : existing.baseUrl;
  const baseUrlChanged = normalizedBaseUrl !== existing.baseUrl;
  const accessApproved = baseUrlChanged
    ? input.data.accessApproved === true
    : input.data.accessApproved ?? existing.accessApproved;
  const enabled = baseUrlChanged
    ? input.data.enabled === true && accessApproved
    : input.data.enabled ?? (input.data.accessApproved === false ? false : existing.enabled);
  if (baseUrlChanged && accessApproved &&
      (!input.data.termsUrl || !input.data.accessNotes || !input.data.permissionScope)) {
    response.status(400).json({
      error: 'Changing a source URL requires new permission evidence and scope details.',
    });
    return;
  }
  if (enabled && !accessApproved) {
    response.status(400).json({ error: 'Confirm permitted source access before enabling it.' });
    return;
  }
  const mergedPermission = {
    ...existing,
    ...input.data,
    baseUrl: normalizedBaseUrl,
    accessApproved,
    enabled,
  };
  if (accessApproved) {
    const permission = assessDiscoveryPermission(mergedPermission, new Date(), {
      requireEnabled: false,
    });
    if (!permission.allowed) {
      response.status(400).json({ error: permission.reason });
      return;
    }
  }
  const [source] = await database
    .update(opportunitySources)
    .set({
      ...input.data,
      baseUrl: normalizedBaseUrl,
      accessApproved,
      enabled,
      updatedAt: new Date(),
    })
    .where(eq(opportunitySources.id, id.data))
    .returning();
  if (!source) {
    response.status(404).json({ error: 'Discovery source not found.' });
    return;
  }
  response.json({ source: toDiscoverySourceResponse(source) });
});

router.get('/candidates', async (request, response) => {
  const page = parseInteger(request.query.page, 1, 1, 1_000_000);
  const pageSize = parseInteger(request.query.pageSize, 25, 1, 100);
  if (!page || !pageSize) {
    response.status(400).json({ error: 'Page and pageSize must be valid positive integers.' });
    return;
  }
  const statusSchema = z.enum([
    'pending_review',
    'approved',
    'rejected',
    'duplicate',
    'expired',
    'auto_published',
  ]);
  const status = statusSchema.safeParse(request.query.status);
  if (request.query.status !== undefined && !status.success) {
    response.status(400).json({ error: 'Candidate status is not supported.' });
    return;
  }
  const filters = status.success && request.query.status !== undefined
    ? [eq(opportunityDiscoveryCandidates.status, status.data)]
    : [];
  const where = filters.length > 0 ? and(...filters) : undefined;
  const database = getDatabase();
  const [items, [{ total }]] = await Promise.all([
    database
      .select({
        candidate: opportunityDiscoveryCandidates,
        source: opportunitySources,
        linkedOpportunity: {
          id: opportunities.id,
          title: opportunities.title,
          status: opportunities.status,
        },
      })
      .from(opportunityDiscoveryCandidates)
      .innerJoin(
        opportunitySources,
        eq(opportunityDiscoveryCandidates.sourceId, opportunitySources.id),
      )
      .leftJoin(
        opportunities,
        eq(opportunityDiscoveryCandidates.opportunityId, opportunities.id),
      )
      .where(where)
      .orderBy(desc(opportunityDiscoveryCandidates.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    database
      .select({ total: sql<number>`count(*)::int` })
      .from(opportunityDiscoveryCandidates)
      .where(where),
  ]);
  response.json({
    items: items.map(({ candidate, source, linkedOpportunity }) => {
      const permissionAssessment = assessDiscoveryPermission(source);
      return {
        candidate,
        source: {
          ...toDiscoverySourceResponse(source),
          permissionAssessment: {
            ...permissionAssessment,
            contentAllowed: isContentWithinDiscoveryPermission(
              permissionAssessment,
              candidate.category,
            ),
          },
        },
        linkedOpportunity,
      };
    }),
    page,
    pageSize,
    total,
  });
});

router.patch('/candidates/:id', async (request, response) => {
  const id = z.string().uuid().safeParse(request.params.id);
  const input = discoveryCandidateEditSchema.safeParse(request.body);
  if (!id.success || !input.success) {
    response.status(400).json({ error: 'Candidate ID or candidate details are invalid.' });
    return;
  }
  if (input.data.closingDate !== undefined && input.data.closingDate !== null) {
    if (!isValidIsoDate(input.data.closingDate)) {
      response.status(400).json({ error: 'Closing date must be a valid YYYY-MM-DD date.' });
      return;
    }
    if (isExpiredIsoDate(input.data.closingDate)) {
      response.status(400).json({ error: 'Expired candidates cannot be edited for publication.' });
      return;
    }
  }
  if (
    input.data.officialApplicationUrl !== undefined &&
    input.data.officialApplicationUrl !== null &&
    !isHttpsUrl(input.data.officialApplicationUrl)
  ) {
    response.status(400).json({ error: 'Application URLs must use HTTPS.' });
    return;
  }
  const [candidate] = await getDatabase()
    .update(opportunityDiscoveryCandidates)
    .set({ ...input.data, updatedAt: new Date() })
    .where(and(
      eq(opportunityDiscoveryCandidates.id, id.data),
      eq(opportunityDiscoveryCandidates.status, 'pending_review'),
    ))
    .returning();
  if (!candidate) {
    response.status(404).json({ error: 'Pending discovery candidate not found.' });
    return;
  }
  response.json({ candidate });
});

router.post('/candidates/:id/request-changes', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const id = z.string().uuid().safeParse(request.params.id);
  const input = z.object({
    reason: z.string().trim().min(2).max(4000),
  }).strict().safeParse(request.body);
  if (!id.success || !input.success) {
    response.status(400).json({ error: 'Candidate ID or follow-up request is invalid.' });
    return;
  }
  const [candidate] = await getDatabase()
    .update(opportunityDiscoveryCandidates)
    .set({
      reviewNotes: `Further investigation requested: ${input.data.reason}`,
      reviewedBy: userId,
      reviewedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(
      eq(opportunityDiscoveryCandidates.id, id.data),
      eq(opportunityDiscoveryCandidates.status, 'pending_review'),
    ))
    .returning();
  if (!candidate) {
    response.status(404).json({ error: 'Pending discovery candidate not found.' });
    return;
  }
  response.json({ candidate });
});

type CandidateApprovalHandlerDependencies = {
  getDatabase?: typeof getDatabase;
  notifyPublished?: typeof recordNewOpportunityNotifications;
  requestDeadlineReminderSync?: typeof requestClosingReminderSync;
};

export async function handleCandidateApproval(
  request: Request,
  response: Response,
  dependencies: CandidateApprovalHandlerDependencies = {},
): Promise<void> {
  const database = dependencies.getDatabase ?? getDatabase;
  const notifyPublished = dependencies.notifyPublished ?? recordNewOpportunityNotifications;
  const requestDeadlineReminderSync =
    dependencies.requestDeadlineReminderSync ?? requestClosingReminderSync;

  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const id = z.string().uuid().safeParse(request.params.id);
  if (!id.success) {
    response.status(400).json({ error: 'Candidate ID is invalid.' });
    return;
  }

  const result = await database().transaction(async (transaction) => {
    const [candidate] = await transaction
      .select()
      .from(opportunityDiscoveryCandidates)
      .where(eq(opportunityDiscoveryCandidates.id, id.data))
      .for('update')
      .limit(1);
    if (!candidate || candidate.status !== 'pending_review') {
      return { kind: 'not-found' as const };
    }
    if (candidate.sourceWithdrawn) {
      return { kind: 'source-withdrawn' as const };
    }
    const [source] = await transaction
      .select()
      .from(opportunitySources)
      .where(eq(opportunitySources.id, candidate.sourceId))
      .for('update')
      .limit(1);
    if (!source) return { kind: 'not-found' as const };
    const permission = assessDiscoveryPermission(source);
    if (!permission.allowed) {
      return {
        kind: 'source-unverified' as const,
        message: permission.reason ?? 'Current source permission does not permit publication.',
      };
    }
    if (!isContentWithinDiscoveryPermission(permission, candidate.category)) {
      return {
        kind: 'source-unverified' as const,
        message: 'The current source permission does not cover this opportunity content.',
      };
    }
    if (
      new URL(candidate.sourceUrl).hostname.toLowerCase() !==
      new URL(source.baseUrl).hostname.toLowerCase()
    ) {
      return {
        kind: 'source-unverified' as const,
        message: 'Candidate source URL does not match the approved source domain.',
      };
    }
    if (source.sourceType === 'html' && (
      !candidate.advertUrl ||
      !getConfiguredHtmlSource(source.baseUrl) ||
      !isAllowlistedAdvertUrl(source.baseUrl, candidate.advertUrl)
    )) {
      return {
        kind: 'source-unverified' as const,
        message: 'Candidate advert URL is not an allowed official source document.',
      };
    }
    const validationErrors = validateCandidateForApproval(candidate);
    if (validationErrors.length > 0) {
      return { kind: 'invalid' as const, errors: validationErrors };
    }

    const canonicalUrl = canonicalizeUrl(candidate.advertUrl ?? candidate.sourceUrl);
    const duplicateConditions = [
      eq(opportunities.canonicalUrl, canonicalUrl),
      ...(candidate.officialApplicationUrl
        ? [eq(opportunities.officialApplicationUrl, canonicalizeUrl(candidate.officialApplicationUrl))]
        : []),
      ...(candidate.externalIdentifier
        ? [
            and(
              eq(opportunities.sourceId, candidate.sourceId),
              eq(opportunities.sourceExternalId, candidate.externalIdentifier),
            )!,
          ]
        : []),
      ...(candidate.title && candidate.organisation && candidate.closingDate
        ? [
            and(
              sql`lower(regexp_replace(${opportunities.title}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${candidate.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`,
              sql`lower(regexp_replace(${opportunities.organisation}, '[^a-zA-Z0-9]+', ' ', 'g')) = ${candidate.organisation.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`,
              eq(opportunities.closingDate, candidate.closingDate),
            )!,
          ]
        : []),
    ];
    const duplicateQuery = transaction
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(and(
        or(...duplicateConditions)!,
        ...(candidate.opportunityId ? [ne(opportunities.id, candidate.opportunityId)] : []),
      )!)
      .limit(1);
    const [duplicate] = await duplicateQuery;
    if (duplicate) {
      const [marked] = await transaction
        .update(opportunityDiscoveryCandidates)
        .set({
          status: 'duplicate',
          reviewNotes: 'Matches an existing opportunity listing.',
          reviewedBy: userId,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(opportunityDiscoveryCandidates.id, candidate.id))
        .returning();
      return { kind: 'duplicate' as const, candidate: marked };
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
        sourceName: source.name,
        sourceUrl: candidate.sourceUrl,
        advertUrl: candidate.advertUrl,
        sourceId: candidate.sourceId,
        sourceExternalId: candidate.externalIdentifier,
        canonicalUrl,
        verificationStatus: 'verified',
        lastCheckedAt: candidate.lastCheckedAt,
        status: 'published',
      } as const;
    const [opportunity] = candidate.opportunityId
      ? await transaction
        .update(opportunities)
        .set({ ...opportunityValues, updatedAt: new Date() })
        .where(eq(opportunities.id, candidate.opportunityId))
        .returning()
      : await transaction
        .insert(opportunities)
        .values(opportunityValues)
        .returning();
    if (!opportunity) throw new Error('Approved opportunity was not created.');
    const [approvedCandidate] = await transaction
      .update(opportunityDiscoveryCandidates)
      .set({
        status: 'approved',
        verificationStatus: 'verified',
        opportunityId: opportunity.id,
        reviewedBy: userId,
        reviewedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(opportunityDiscoveryCandidates.id, candidate.id))
      .returning();
    return { kind: 'approved' as const, opportunity, candidate: approvedCandidate };
  });

  if (result.kind === 'not-found') {
    response.status(404).json({ error: 'Pending discovery candidate not found.' });
    return;
  }
  if (result.kind === 'source-withdrawn') {
    response.status(409).json({
      error: 'A withdrawn source cannot be approved.',
    });
    return;
  }
  if (result.kind === 'invalid') {
    response.status(400).json({
      error: 'Candidate does not meet verification requirements.',
      details: result.errors,
    });
    return;
  }
  if (result.kind === 'source-unverified') {
    response.status(400).json({ error: result.message });
    return;
  }
  if (result.kind === 'duplicate') {
    response.status(409).json({
      error: 'Candidate matches an existing listing and was marked as a duplicate.',
      candidate: result.candidate,
    });
    return;
  }

  requestDeadlineReminderSync();
  await notifyPublished(result.opportunity);
  response.status(201).json({
    candidate: result.candidate,
    opportunity: toPublicOpportunity(result.opportunity),
  });
}

router.post('/candidates/:id/approve', (request, response) =>
  handleCandidateApproval(request, response));

router.post('/candidates/:id/reject', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const id = z.string().uuid().safeParse(request.params.id);
  const input = z.object({ reason: z.string().trim().min(2).max(4000) }).strict()
    .safeParse(request.body);
  if (!id.success || !input.success) {
    response.status(400).json({ error: 'Candidate ID or rejection reason is invalid.' });
    return;
  }
  const [candidate] = await getDatabase()
    .update(opportunityDiscoveryCandidates)
    .set({
      status: 'rejected',
      reviewNotes: input.data.reason,
      reviewedBy: userId,
      reviewedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(
      eq(opportunityDiscoveryCandidates.id, id.data),
      eq(opportunityDiscoveryCandidates.status, 'pending_review'),
    ))
    .returning();
  if (!candidate) {
    response.status(404).json({ error: 'Pending discovery candidate not found.' });
    return;
  }
  response.json({ candidate });
});

router.post('/runs', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const result = await startManualDiscoveryRun(userId);
  response.status(202).json({
    runs: result.runs,
    message: result.runs.length === 0
      ? 'No enabled discovery sources are registered.'
      : 'Discovery was attempted for each enabled source.',
  });
});

router.get('/runs', async (request, response) => {
  const page = parseInteger(request.query.page, 1, 1, 1_000_000);
  const pageSize = parseInteger(request.query.pageSize, 25, 1, 100);
  if (!page || !pageSize) {
    response.status(400).json({ error: 'Page and pageSize must be valid positive integers.' });
    return;
  }
  const database = getDatabase();
  const [items, [{ total }]] = await Promise.all([
    database
      .select()
      .from(opportunityDiscoveryRuns)
      .orderBy(desc(opportunityDiscoveryRuns.startedAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    database
      .select({ total: sql<number>`count(*)::int` })
      .from(opportunityDiscoveryRuns),
  ]);
  response.json({ items, page, pageSize, total });
});

export default router;
