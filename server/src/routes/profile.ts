import { eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import { profiles } from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { getAuthenticatedUserId } from './route-utils.js';

const profilePatchSchema = z.object({
  fullName: z.string().trim().min(2).max(200).optional(),
  educationLevel: z.string().trim().max(100).nullable().optional(),
  institution: z.string().trim().max(200).nullable().optional(),
  fieldOfStudy: z.string().trim().max(200).nullable().optional(),
  interests: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  skills: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  location: z.string().trim().max(200).nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

function completion(profile: typeof profiles.$inferSelect): number {
  const fields = [
    profile.fullName,
    profile.educationLevel,
    profile.institution,
    profile.fieldOfStudy,
    profile.interests.length > 0,
    profile.skills.length > 0,
    profile.location,
  ];
  return Math.round((fields.filter(Boolean).length / fields.length) * 100);
}

const router = Router();
router.use(authenticate);

router.get('/', async (request, response) => {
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
  response.json({ profile, completion: completion(profile) });
});

router.patch('/', async (request, response) => {
  const userId = getAuthenticatedUserId(request, response);
  if (!userId) return;
  const input = profilePatchSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: 'Profile details are invalid.' });
    return;
  }
  const [profile] = await getDatabase()
    .update(profiles)
    .set({ ...input.data, updatedAt: new Date() })
    .where(eq(profiles.userId, userId))
    .returning();
  if (!profile) {
    response.status(404).json({ error: 'Profile not found.' });
    return;
  }
  response.json({ profile, completion: completion(profile) });
});

export default router;
