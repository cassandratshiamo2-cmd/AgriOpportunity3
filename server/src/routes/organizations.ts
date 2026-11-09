import { and, eq, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import {
  organizationMemberships,
  organizations,
  users,
} from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/require-role.js';
import { getAuthenticatedUserId } from './route-utils.js';

const router = Router();
router.use(authenticate);

router.get('/', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const items = await getDatabase()
    .select({ organization: organizations, membership: organizationMemberships })
    .from(organizationMemberships)
    .innerJoin(
      organizations,
      eq(organizationMemberships.organizationId, organizations.id),
    )
    .where(eq(organizationMemberships.userId, userId));
  response.json({ items });
});

router.post('/', requireRole('admin'), async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const input = z.object({ name: z.string().trim().min(2).max(200) }).safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: 'Organization name is invalid.' });
    return;
  }
  const result = await getDatabase().transaction(async (transaction) => {
    const [organization] = await transaction
      .insert(organizations)
      .values({ name: input.data.name, createdBy: userId })
      .returning();
    if (!organization) throw new Error('Organization creation did not return a record.');
    await transaction.insert(organizationMemberships).values({
      organizationId: organization.id,
      userId,
      role: 'owner',
    });
    return organization;
  });
  response.status(201).json({ organization: result });
});

router.post('/:id/members', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const id = z.string().uuid().safeParse(request.params.id);
  const input = z.object({
    email: z.string().trim().email().max(320),
    role: z.enum(['owner', 'manager']).default('manager'),
  }).safeParse(request.body);
  if (!id.success || !input.success) {
    response.status(400).json({ error: 'Organization or member details are invalid.' });
    return;
  }
  const [membership] = await getDatabase()
    .select({ role: organizationMemberships.role })
    .from(organizationMemberships)
    .where(and(
      eq(organizationMemberships.organizationId, id.data),
      eq(organizationMemberships.userId, userId),
    ))
    .limit(1);
  if (request.authenticatedUser?.role !== 'admin' && membership?.role !== 'owner') {
    response.status(403).json({ error: 'Only an administrator or organization owner can manage members.' });
    return;
  }
  const [member] = await getDatabase()
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${input.data.email.toLowerCase()}`)
    .limit(1);
  if (!member) {
    response.status(404).json({ error: 'Account not found.' });
    return;
  }
  const [added] = await getDatabase()
    .insert(organizationMemberships)
    .values({
      organizationId: id.data,
      userId: member.id,
      role: input.data.role,
    })
    .onConflictDoNothing()
    .returning({ id: organizationMemberships.id });
  response.status(added ? 201 : 200).json({ added: Boolean(added) });
});

export default router;
