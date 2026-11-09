import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import {
  opportunities,
  organizationMemberships,
  profiles,
} from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { recordNewOpportunityNotifications } from '../services/notification-service.js';
import { escapeLikePattern, getAuthenticatedUserId, parseInteger } from './route-utils.js';

const categorySchema = z.enum([
  'Bursary',
  'Internship',
  'Learnership',
  'Graduate placement',
  'Programme',
  'Job',
]);

const opportunityInputSchema = z.object({
  title: z.string().trim().min(3).max(250),
  description: z.string().trim().min(10),
  category: categorySchema,
  organisation: z.string().trim().min(2).max(200),
  organizationId: z.string().uuid().nullable().optional(),
  requirements: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  educationRequirements: z.array(z.string().trim().min(1).max(250)).max(30).default([]),
  eligibilityRequirements: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  skillsRequirements: z.array(z.string().trim().min(1).max(150)).max(50).default([]),
  location: z.string().trim().min(2).max(200),
  closingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  officialApplicationUrl: z.string().url().refine((value) => new URL(value).protocol === 'https:'),
  sourceName: z.string().trim().max(200).nullable().optional(),
  sourceUrl: z.string().url().refine((value) => new URL(value).protocol === 'https:').nullable().optional(),
  status: z.enum(['draft', 'published', 'closed']).optional(),
});

const opportunityPatchSchema = opportunityInputSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'At least one field is required.',
);

function isValidDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function mayManageOpportunity(
  userId: string,
  role: 'user' | 'admin',
  organizationId: string | null,
): Promise<boolean> {
  if (role === 'admin') return true;
  if (!organizationId) return false;
  const [membership] = await getDatabase()
    .select({ id: organizationMemberships.id })
    .from(organizationMemberships)
    .where(and(
      eq(organizationMemberships.organizationId, organizationId),
      eq(organizationMemberships.userId, userId),
    ))
    .limit(1);
  return Boolean(membership);
}

function buildMatchReasons(
  opportunity: typeof opportunities.$inferSelect,
  profile: typeof profiles.$inferSelect,
): string[] {
  const reasons: string[] = [];
  const text = [
    opportunity.category,
    opportunity.title,
    opportunity.description,
    ...opportunity.requirements,
    ...opportunity.educationRequirements,
    ...opportunity.skillsRequirements,
  ].join(' ').toLowerCase();

  if (profile.fieldOfStudy && text.includes(profile.fieldOfStudy.toLowerCase())) {
    reasons.push(`Related to your field of study: ${profile.fieldOfStudy}`);
  }
  if (profile.institution && text.includes(profile.institution.toLowerCase())) {
    reasons.push(`Mentions your institution: ${profile.institution}`);
  }
  if (
    profile.educationLevel &&
    text.includes(profile.educationLevel.toLowerCase())
  ) {
    reasons.push(`Mentions your education level: ${profile.educationLevel}`);
  }
  const matchedInterests = profile.interests.filter((interest) =>
    text.includes(interest.toLowerCase()),
  );
  if (matchedInterests.length > 0) {
    reasons.push(`Matches your interests: ${matchedInterests.slice(0, 3).join(', ')}`);
  }
  const matchedSkills = profile.skills.filter((skill) =>
    text.includes(skill.toLowerCase()),
  );
  if (matchedSkills.length > 0) {
    reasons.push(`Mentions your skills: ${matchedSkills.slice(0, 3).join(', ')}`);
  }
  if (
    profile.location &&
    opportunity.location.toLowerCase().includes(profile.location.toLowerCase())
  ) {
    reasons.push(`Located in your preferred area: ${opportunity.location}`);
  }
  return reasons;
}

const router = Router();

router.get('/recommended', authenticate, async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;

  const [profile] = await getDatabase()
    .select()
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);
  if (!profile) {
    response.status(404).json({ error: 'Profile not found.' });
    return;
  }

  const listings = await getDatabase()
    .select()
    .from(opportunities)
    .where(and(
      eq(opportunities.status, 'published'),
      sql`${opportunities.closingDate} >= CURRENT_DATE`,
    ));

  const results = listings
    .map((opportunity) => ({
      opportunity,
      matchReasons: buildMatchReasons(opportunity, profile),
    }))
    .filter((item) => item.matchReasons.length > 0)
    .sort((left, right) => right.matchReasons.length - left.matchReasons.length)
    .slice(0, 20);

  response.json({
    items: results,
    note: 'Matching signals are not an eligibility determination. Review each listing requirements.',
  });
});

router.get('/', async (request, response) => {
  const page = parseInteger(request.query.page, 1, 1, 1_000_000);
  const pageSize = parseInteger(request.query.pageSize, 20, 1, 100);
  if (!page || !pageSize) {
    response.status(400).json({ error: 'Page and pageSize must be valid positive integers.' });
    return;
  }

  const filters = [
    eq(opportunities.status, 'published'),
    sql`${opportunities.closingDate} >= CURRENT_DATE`,
  ];
  const search = typeof request.query.search === 'string'
    ? request.query.search.trim().slice(0, 100)
    : '';
  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    filters.push(or(
      ilike(opportunities.title, pattern),
      ilike(opportunities.organisation, pattern),
    )!);
  }
  const category = categorySchema.safeParse(request.query.category);
  if (request.query.category !== undefined) {
    if (!category.success) {
      response.status(400).json({ error: 'Category is not supported.' });
      return;
    }
    filters.push(eq(opportunities.category, category.data));
  }
  const location = typeof request.query.location === 'string'
    ? request.query.location.trim().slice(0, 100)
    : '';
  if (location) filters.push(ilike(opportunities.location, `%${escapeLikePattern(location)}%`));

  const where = and(...filters);
  const offset = (page - 1) * pageSize;
  const direction = request.query.sort === 'closingDate' ? asc : desc;
  const [items, [{ total }]] = await Promise.all([
    getDatabase()
      .select()
      .from(opportunities)
      .where(where)
      .orderBy(direction(opportunities.closingDate), desc(opportunities.createdAt))
      .limit(pageSize)
      .offset(offset),
    getDatabase()
      .select({ total: sql<number>`count(*)::int` })
      .from(opportunities)
      .where(where),
  ]);
  response.json({ items, page, pageSize, total });
});

router.get('/:id', async (request, response) => {
  const id = z.string().uuid().safeParse(request.params.id);
  if (!id.success) {
    response.status(400).json({ error: 'Opportunity ID is invalid.' });
    return;
  }
  const [opportunity] = await getDatabase()
    .select()
    .from(opportunities)
    .where(and(eq(opportunities.id, id.data), eq(opportunities.status, 'published')))
    .limit(1);
  if (!opportunity) {
    response.status(404).json({ error: 'Opportunity not found.' });
    return;
  }
  response.json({ opportunity });
});

router.post('/', authenticate, async (request, response, next) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId || !request.authenticatedUser) return;
  const input = opportunityInputSchema.safeParse(request.body);
  if (!input.success || !isValidDate(input.data?.closingDate ?? '')) {
    response.status(400).json({ error: 'Opportunity details are invalid.' });
    return;
  }
  const organizationId = input.data.organizationId ?? null;
  if (!await mayManageOpportunity(userId, request.authenticatedUser.role, organizationId)) {
    response.status(403).json({ error: 'You cannot manage listings for this organization.' });
    return;
  }
  try {
    const [opportunity] = await getDatabase()
      .insert(opportunities)
      .values({
        ...input.data,
        organizationId,
        status: input.data.status ?? 'draft',
      })
      .returning();
    if (opportunity?.status === 'published') {
      await recordNewOpportunityNotifications(opportunity);
    }
    response.status(201).json({ opportunity });
  } catch (error) {
    next(error);
  }
});

router.patch('/:id', authenticate, async (request, response, next) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId || !request.authenticatedUser) return;
  const id = z.string().uuid().safeParse(request.params.id);
  const input = opportunityPatchSchema.safeParse(request.body);
  if (
    !id.success ||
    !input.success ||
    (input.data.closingDate !== undefined && !isValidDate(input.data.closingDate))
  ) {
    response.status(400).json({ error: 'Opportunity ID or details are invalid.' });
    return;
  }
  const [existing] = await getDatabase()
    .select()
    .from(opportunities)
    .where(eq(opportunities.id, id.data))
    .limit(1);
  if (!existing) {
    response.status(404).json({ error: 'Opportunity not found.' });
    return;
  }
  const organizationId = input.data.organizationId === undefined
    ? existing.organizationId
    : input.data.organizationId;
  if (!await mayManageOpportunity(userId, request.authenticatedUser.role, organizationId)) {
    response.status(403).json({ error: 'You cannot manage this opportunity.' });
    return;
  }
  try {
    const [updated] = await getDatabase()
      .update(opportunities)
      .set({ ...input.data, updatedAt: new Date() })
      .where(eq(opportunities.id, id.data))
      .returning();
    if (updated?.status === 'published' && existing.status !== 'published') {
      await recordNewOpportunityNotifications(updated);
    }
    response.json({ opportunity: updated });
  } catch (error) {
    next(error);
  }
});

export default router;
