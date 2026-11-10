import assert from 'node:assert/strict';
import test from 'node:test';

import { navigateAfterAuthentication } from '../src/services/profile-setup-submission.ts';

const completeProfile = {
  educationLevel: 'Diploma',
  fieldOfStudy: 'Agriculture',
  skills: ['Crop production'],
  interests: ['Sustainable farming'],
  location: 'Gauteng',
};

test('returning user with a complete saved profile is fetched before navigating home', async () => {
  const events = [];
  await navigateAfterAuthentication(
    'login',
    async () => {
      events.push('fetch-profile');
      return { profile: completeProfile };
    },
    (destination) => events.push(destination),
  );

  assert.deepEqual(events, ['fetch-profile', '/(tabs)/home']);
});

test('incomplete saved profile routes to Profile Setup', async () => {
  const destinations = [];
  await navigateAfterAuthentication(
    'login',
    async () => ({
      profile: { ...completeProfile, fieldOfStudy: '  ' },
    }),
    (destination) => destinations.push(destination),
  );

  assert.deepEqual(destinations, ['/profile-setup']);
});

test('missing saved profile routes to Profile Setup', async () => {
  const destinations = [];
  await navigateAfterAuthentication(
    'login',
    async () => {
      throw Object.assign(new Error('Profile not found.'), { status: 404 });
    },
    (destination) => destinations.push(destination),
  );

  assert.deepEqual(destinations, ['/profile-setup']);
});

test('new registration routes to Profile Setup without fetching an existing profile', async () => {
  const destinations = [];
  await navigateAfterAuthentication(
    'register',
    undefined,
    (destination) => destinations.push(destination),
  );

  assert.deepEqual(destinations, ['/profile-setup']);
});

test('profile fetch failure remains retryable and does not clear the authenticated session', async () => {
  const session = { accessToken: 'authenticated', savedOpportunityIds: ['saved-1'] };
  const destinations = [];
  let attempts = 0;
  const fetchProfile = async () => {
    attempts += 1;
    assert.equal(session.accessToken, 'authenticated');
    if (attempts === 1) {
      throw Object.assign(new Error('Service unavailable.'), { status: 503 });
    }
    return { profile: completeProfile };
  };

  await assert.rejects(
    navigateAfterAuthentication('login', fetchProfile, (destination) => destinations.push(destination)),
    /Service unavailable/,
  );
  assert.deepEqual(destinations, []);

  await navigateAfterAuthentication(
    'login',
    fetchProfile,
    (destination) => destinations.push(destination),
  );

  assert.equal(attempts, 2);
  assert.deepEqual(destinations, ['/(tabs)/home']);
  assert.deepEqual(session.savedOpportunityIds, ['saved-1']);
});
