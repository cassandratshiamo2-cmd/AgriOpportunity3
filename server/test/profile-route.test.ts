import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RequestHandler } from 'express';
import express from 'express';
import test from 'node:test';

import type { profiles } from '../src/db/schema/index.js';
import {
  createProfileRouter,
  profilePatchSchema,
  type ProfileStore,
} from '../src/routes/profile.js';

type Profile = typeof profiles.$inferSelect;

const userId = '00000000-0000-4000-8000-000000000001';

const initialProfile: Profile = {
  id: '00000000-0000-4000-8000-000000000002',
  userId,
  fullName: 'Test Learner',
  educationLevel: 'Diploma',
  qualification: 'Diploma in Agriculture',
  institution: 'Agricultural College',
  fieldOfStudy: 'Crop Science',
  studyStatus: 'Currently studying',
  yearOfStudy: 2,
  expectedGraduationYear: 2028,
  interests: ['Crop production'],
  opportunityCategories: ['Bursary', 'Internship'],
  skills: ['Data capture'],
  location: 'Gauteng',
  preferredProvinces: ['Gauteng', 'Limpopo'],
  careerGoals: 'Support sustainable crop production.',
  deadlineAlertsEnabled: true,
  matchNotificationsEnabled: false,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

async function startProfileServer(
  store: ProfileStore,
  context: test.TestContext,
) {
  const app = express();
  app.use(express.json());
  const authenticate: RequestHandler = (request, _response, next) => {
    request.authenticatedUser = {
      id: userId,
      email: 'learner@example.invalid',
      role: 'user',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    next();
  };
  app.use('/profile', createProfileRouter(store, authenticate));

  const server = createServer(app);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  context.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await listening;
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}/profile`;
}

function createMemoryStore(): { store: ProfileStore; read: () => Profile } {
  let profile = { ...initialProfile };
  return {
    store: {
      async find(requestedUserId) {
        return requestedUserId === userId ? profile : undefined;
      },
      async update(requestedUserId, patch) {
        if (requestedUserId !== userId) return undefined;
        profile = { ...profile, ...patch, updatedAt: new Date() };
        return profile;
      },
    },
    read: () => profile,
  };
}

test('profile GET returns saved fields and PATCH preserves omitted sections', async (context) => {
  const memory = createMemoryStore();
  const url = await startProfileServer(memory.store, context);

  const before = await fetch(url);
  assert.equal(before.status, 200);
  const beforeBody = await before.json() as { profile: Profile };
  assert.deepEqual(beforeBody.profile.opportunityCategories, ['Bursary', 'Internship']);
  assert.deepEqual(beforeBody.profile.preferredProvinces, ['Gauteng', 'Limpopo']);

  const updated = await fetch(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ skills: ['Soil sampling', 'Crop production'] }),
  });
  assert.equal(updated.status, 200);
  const updatedBody = await updated.json() as { profile: Profile };
  assert.deepEqual(updatedBody.profile.skills, ['Soil sampling', 'Crop production']);
  assert.equal(updatedBody.profile.fullName, initialProfile.fullName);
  assert.deepEqual(updatedBody.profile.opportunityCategories, initialProfile.opportunityCategories);
  assert.deepEqual(updatedBody.profile.preferredProvinces, initialProfile.preferredProvinces);
  assert.equal(updatedBody.profile.matchNotificationsEnabled, false);
  assert.equal(memory.read().careerGoals, initialProfile.careerGoals);
});

test('profile PATCH validates new choices and rejects identity fields', () => {
  assert.equal(profilePatchSchema.safeParse({
    opportunityCategories: ['Bursary', 'Job'],
    preferredProvinces: ['Gauteng', 'Limpopo'],
    yearOfStudy: 2,
    expectedGraduationYear: 2028,
    deadlineAlertsEnabled: false,
  }).success, true);
  assert.equal(profilePatchSchema.safeParse({ yearOfStudy: 0 }).success, false);
  assert.equal(profilePatchSchema.safeParse({ opportunityCategories: ['Unlisted'] }).success, false);
  assert.equal(profilePatchSchema.safeParse({ email: 'new@example.invalid' }).success, false);
});
