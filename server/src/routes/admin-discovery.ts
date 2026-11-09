import { and, desc, eq, or, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import {
  opportunityDiscoveryCandidates,
  opportunityDiscoveryRuns,
  opportunitySources,
  opportunities,
} from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/require-role.js';
import { recordNewOpportunityNotifications } from '../services/notification-service.js';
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
import { getAuthenticatedUserId, parseInteger } from './route-utils.js';

const router = Router();
router.use(authenticate, requireRole('admin'));

router.get('/sources', async (_request, response) => {
  const items = await getDatabase()
    .select()
    .from(opportunitySources)
    .orderBy(desc(opportunitySources.createdAt));
  response.json({ items });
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
  const [source] = await getDatabase()
    .insert(opportunitySources)
    .values({
      ...input.data,
      baseUrl: canonicalizeUrl(input.data.baseUrl),
      createdBy: userId,
    })
    .returning();
  response.status(201).json({ source });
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
    .select({
      baseUrl: opportunitySources.baseUrl,
      enabled: opportunitySources.enabled,
      accessApproved: opportunitySources.accessApproved,
    })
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
  if (enabled && !accessApproved) {
    response.status(400).json({ error: 'Confirm permitted source access before enabling it.' });
    return;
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
  response.json({ source });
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
      })
      .from(opportunityDiscoveryCandidates)
      .innerJoin(
        opportunitySources,
        eq(opportunityDiscoveryCandidates.sourceId, opportunitySources.id),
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
  response.json({ items, page, pageSize, total });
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

router.post('/candidates/:id/approve', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const id = z.string().uuid().safeParse(request.params.id);
  if (!id.success) {
    response.status(400).json({ error: 'Candidate ID is invalid.' });
    return;
  }

  const result = await getDatabase().transaction(async (transaction) => {
    const [candidate] = await transaction
      .select()
      .from(opportunityDiscoveryCandidates)
      .where(eq(opportunityDiscoveryCandidates.id, id.data))
      .for('update')
      .limit(1);
    if (!candidate || candidate.status !== 'pending_review') {
      return { kind: 'not-found' as const };
    }
    const validationErrors = validateCandidateForApproval(candidate);
    if (validationErrors.length > 0) {
      return { kind: 'invalid' as const, errors: validationErrors };
    }

    const canonicalUrl = canonicalizeUrl(candidate.sourceUrl);
    const duplicateConditions = [
      eq(opportunities.canonicalUrl, canonicalUrl),
      ...(candidate.externalIdentifier
        ? [
            and(
              eq(opportunities.sourceId, candidate.sourceId),
              eq(opportunities.sourceExternalId, candidate.externalIdentifier),
            )!,
          ]
        : []),
    ];
    const [duplicate] = await transaction
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(or(...duplicateConditions)!)
      .limit(1);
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
    const [source] = await transaction
      .select({
        name: opportunitySources.name,
        baseUrl: opportunitySources.baseUrl,
        accessApproved: opportunitySources.accessApproved,
      })
      .from(opportunitySources)
      .where(eq(opportunitySources.id, candidate.sourceId))
      .limit(1);
    if (!source) return { kind: 'not-found' as const };
    if (!source.accessApproved) {
      return {
        kind: 'source-unverified' as const,
        message: 'Source access must be reviewed and approved before publishing.',
      };
    }
    if (new URL(candidate.sourceUrl).hostname.toLowerCase() !==
        new URL(source.baseUrl).hostname.toLowerCase()) {
      return {
        kind: 'source-unverified' as const,
        message: 'Candidate source URL does not match the approved source domain.',
      };
    }

    const [opportunity] = await transaction
      .insert(opportunities)
      .values({
        title: candidate.title!,
        description: candidate.description!,
        category: candidate.category!,
        organisation: candidate.organisation!,
        requirements: candidate.requirements,
        educationRequirements: candidate.educationRequirements,
        eligibilityRequirements: candidate.eligibilityRequirements,
        skillsRequirements: candidate.skillsRequirements,
        location: candidate.location!,
        closingDate: candidate.closingDate!,
        officialApplicationUrl: candidate.officialApplicationUrl!,
        sourceName: source.name,
        sourceUrl: candidate.sourceUrl,
        sourceId: candidate.sourceId,
        sourceExternalId: candidate.externalIdentifier,
        canonicalUrl,
        verificationStatus: 'verified',
        lastCheckedAt: candidate.lastCheckedAt,
        status: 'published',
      })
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

  await recordNewOpportunityNotifications(result.opportunity);
  response.status(201).json({
    candidate: result.candidate,
    opportunity: result.opportunity,
  });
});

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
  const run = await startManualDiscoveryRun(userId);
  response.status(202).json({
    run,
    message: run.errorSummary,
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
