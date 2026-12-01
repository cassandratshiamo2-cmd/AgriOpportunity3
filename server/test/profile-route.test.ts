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
  requestDeadlineReminderSync: () => void = () => {},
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
  app.use('/profile', createProfileRouter(store, authenticate, requestDeadlineReminderSync));
  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    response.status(500).json({ error: 'Profile update failed.' });
  });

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

function createMemoryStore(
  initial: Profile = initialProfile,
): { store: ProfileStore; read: () => Profile } {
  let profile = { ...initial };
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

test('enabling deadline alerts requests an immediate reminder sync, unrelated profile edits do not', async (context) => {
  const memory = createMemoryStore({ ...initialProfile, deadlineAlertsEnabled: false });
  let syncRequests = 0;
  const url = await startProfileServer(memory.store, context, () => { syncRequests += 1; });

  const ordinaryEdit = await fetch(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fullName: 'Updated Learner' }),
  });
  assert.equal(ordinaryEdit.status, 200);
  assert.equal(syncRequests, 0);

  const enableAlerts = await fetch(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deadlineAlertsEnabled: true }),
  });
  assert.equal(enableAlerts.status, 200);
  assert.equal(syncRequests, 1);
});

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

test('ordinary personal details save and reload through the authenticated profile route', async (context) => {
  const memory = createMemoryStore();
  const url = await startProfileServer(memory.store, context);

  const updated = await fetch(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fullName: 'Updated Learner', location: 'Limpopo' }),
  });
  assert.equal(updated.status, 200);
  const updatedBody = await updated.json() as { profile: Profile };
  assert.equal(updatedBody.profile.fullName, 'Updated Learner');
  assert.equal(updatedBody.profile.location, 'Limpopo');
  assert.deepEqual(updatedBody.profile.preferredProvinces, initialProfile.preferredProvinces);

  const reloaded = await fetch(url);
  assert.equal(reloaded.status, 200);
  const reloadedBody = await reloaded.json() as { profile: Profile };
  assert.equal(reloadedBody.profile.fullName, 'Updated Learner');
  assert.equal(reloadedBody.profile.location, 'Limpopo');
  assert.deepEqual(reloadedBody.profile.preferredProvinces, initialProfile.preferredProvinces);
});

test('preferred province updates preserve personal location through reload', async (context) => {
  const memory = createMemoryStore();
  const url = await startProfileServer(memory.store, context);

  const updated = await fetch(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ preferredProvinces: ['Western Cape'] }),
  });
  assert.equal(updated.status, 200);
  const updatedBody = await updated.json() as { profile: Profile };
  assert.equal(updatedBody.profile.location, initialProfile.location);
  assert.deepEqual(updatedBody.profile.preferredProvinces, ['Western Cape']);

  const reloaded = await fetch(url);
  assert.equal(reloaded.status, 200);
  const reloadedBody = await reloaded.json() as { profile: Profile };
  assert.equal(reloadedBody.profile.location, initialProfile.location);
  assert.deepEqual(reloadedBody.profile.preferredProvinces, ['Western Cape']);
});

test('profile PATCH validates new choices and rejects identity fields', () => {
  assert.equal(profilePatchSchema.safeParse({
    opportunityCategories: ['Bursary', 'Job'],
    preferredProvinces: ['Gauteng', 'Limpopo'],
    yearOfStudy: 2,
    expectedGraduationYear: 2028,
    deadlineAlertsEnabled: false,
  }).success, true);
  assert.equal(profilePatchSchema.safeParse({ yearOfStudy: 0 }).success, true);
  assert.equal(profilePatchSchema.safeParse({ yearOfStudy: -1 }).success, false);
  assert.equal(profilePatchSchema.safeParse({ opportunityCategories: ['Unlisted'] }).success, false);
  assert.equal(profilePatchSchema.safeParse({ email: 'new@example.invalid' }).success, false);
});

test('profile PATCH stores and reloads Postgraduate and Not applicable values', async (context) => {
  const memory = createMemoryStore();
  const url = await startProfileServer(memory.store, context);

  for (const yearOfStudy of [0, null]) {
    const updated = await fetch(url, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ yearOfStudy }),
    });
    assert.equal(updated.status, 200);
    const updatedBody = await updated.json() as { profile: Profile };
    assert.equal(updatedBody.profile.yearOfStudy, yearOfStudy);

    const reloaded = await fetch(url);
    assert.equal(reloaded.status, 200);
    const reloadedBody = await reloaded.json() as { profile: Profile };
    assert.equal(reloadedBody.profile.yearOfStudy, yearOfStudy);
  }
});

test('profile PATCH returns the ordinary database failure when the legacy update fails', async (context) => {
  const store: ProfileStore = {
    async find() {
      return initialProfile;
    },
    async update() {
      throw new Error('ordinary profile update failed');
    },
  };
  const url = await startProfileServer(store, context);

  const response = await fetch(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fullName: 'Updated Learner' }),
  });
  const body = await response.json() as { error: string; code?: string };

  assert.equal(response.status, 500);
  assert.equal(body.code, undefined);
  assert.equal(body.error, 'Profile update failed.');
});
