import { eq } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { getDatabase } from '../db/client.js';
import { profiles } from '../db/schema/index.js';
import { authenticate } from '../middleware/authenticate.js';
import { requestClosingReminderSync } from '../services/notification-service.js';
import { getAuthenticatedUserId } from './route-utils.js';

const opportunityCategorySchema = z.enum([
  'Bursary',
  'Internship',
  'Learnership',
  'Graduate placement',
  'Programme',
  'Job',
]);
const stringList = (maxItems: number, maxLength: number) =>
  z.array(z.string().trim().min(1).max(maxLength))
    .max(maxItems)
    .transform((values) => [...new Set(values)]);

export const profilePatchSchema = z.object({
  fullName: z.string().trim().min(2).max(200).optional(),
  educationLevel: z.string().trim().max(100).nullable().optional(),
  qualification: z.string().trim().max(200).nullable().optional(),
  institution: z.string().trim().max(200).nullable().optional(),
  fieldOfStudy: z.string().trim().max(200).nullable().optional(),
  studyStatus: z.string().trim().max(100).nullable().optional(),
  yearOfStudy: z.number().int().min(1).max(20).nullable().optional(),
  expectedGraduationYear: z.number().int().min(1900).max(2200).nullable().optional(),
  interests: stringList(50, 100).optional(),
  opportunityCategories: z.array(opportunityCategorySchema).max(6).optional(),
  skills: stringList(100, 100).optional(),
  location: z.string().trim().max(200).nullable().optional(),
  preferredProvinces: stringList(20, 100).optional(),
  careerGoals: z.string().trim().max(2_000).nullable().optional(),
  deadlineAlertsEnabled: z.boolean().optional(),
  matchNotificationsEnabled: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

type Profile = typeof profiles.$inferSelect;
type ProfilePatch = z.infer<typeof profilePatchSchema>;

export interface ProfileStore {
  find(userId: string): Promise<Profile | undefined>;
  update(userId: string, patch: ProfilePatch): Promise<Profile | undefined>;
}

const databaseProfileStore: ProfileStore = {
  async find(userId) {
    const [profile] = await getDatabase()
      .select()
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1);
    return profile;
  },
  async update(userId, patch) {
    const [profile] = await getDatabase()
      .update(profiles)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(profiles.userId, userId))
      .returning();
    return profile;
  },
};

export function getProfileCompletion(profile: Profile): number {
  const fields = [
    profile.fullName,
    profile.educationLevel || profile.qualification,
    profile.institution,
    profile.fieldOfStudy,
    profile.interests.length > 0 || profile.opportunityCategories.length > 0,
    profile.skills.length > 0,
    profile.preferredProvinces.length > 0 || profile.location,
    profile.opportunityCategories.length > 0,
  ];
  return Math.round((fields.filter(Boolean).length / fields.length) * 100);
}

export function createProfileRouter(
  store: ProfileStore = databaseProfileStore,
  authenticateUser: RequestHandler = authenticate,
  requestDeadlineReminderSync: () => void = requestClosingReminderSync,
) {
  const router = Router();
  router.use(authenticateUser);

  router.get('/', async (request, response) => {
    const userId = getAuthenticatedUserId(request, response);
    if (!userId) return;
    const profile = await store.find(userId);
    if (!profile) {
      response.status(404).json({ error: 'Profile not found.' });
      return;
    }
    response.json({ profile, completion: getProfileCompletion(profile) });
  });

  router.patch('/', async (request, response) => {
    const userId = getAuthenticatedUserId(request, response);
    if (!userId) return;
    const input = profilePatchSchema.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: 'Profile details are invalid.' });
      return;
    }
    const profile = await store.update(userId, input.data);
    if (!profile) {
      response.status(404).json({ error: 'Profile not found.' });
      return;
    }
    if (input.data.deadlineAlertsEnabled === true) {
      requestDeadlineReminderSync();
    }
    response.json({ profile, completion: getProfileCompletion(profile) });
  });

  return router;
}

export default createProfileRouter();
