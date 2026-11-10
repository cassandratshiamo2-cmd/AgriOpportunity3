import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createProfileSetupSubmitHandler,
  getProfileSetupInterests,
} from '../src/services/profile-setup-submission.ts';

test('profile setup saves topic interests and multiple opportunity types without duplicates', () => {
  assert.deepEqual(
    getProfileSetupInterests(['Agribusiness', 'Bursary'], ['Bursary', 'Internship']),
    ['Agribusiness', 'Bursary', 'Internship'],
  );
  assert.deepEqual(
    getProfileSetupInterests(['Agribusiness'], ['Bursary', 'Internship']),
    ['Agribusiness', 'Bursary', 'Internship'],
  );
  assert.deepEqual(
    getProfileSetupInterests(['Agribusiness'], ['All relevant opportunities']),
    ['Agribusiness'],
  );
});

test('one valid tap saves once and completes before navigating home', async () => {
  const events = [];
  const result = {
    profile: { educationLevel: 'Diploma', fieldOfStudy: 'Agriculture' },
    completion: 100,
  };

  const submit = createProfileSetupSubmitHandler({
    save: async (payload) => {
      events.push(['save', payload]);
      return result;
    },
    setSaving: (saving) => events.push(['saving', saving]),
    setMessage: (message) => events.push(['message', message]),
    onSaved: (savedResult) => {
      events.push(['profile-updated', savedResult]);
      events.push(['navigate-home']);
    },
  });
  await submit({
    educationLevel: 'Diploma',
    institution: ' University of Pretoria ',
    fieldOfStudy: ' Agriculture ',
    skills: ['Crop production'],
    interests: ['Sustainable farming'],
    location: ' Gauteng ',
  });

  assert.deepEqual(events, [
    ['saving', true],
    ['message', null],
    ['save', {
      educationLevel: 'Diploma',
      institution: 'University of Pretoria',
      fieldOfStudy: 'Agriculture',
      skills: ['Crop production'],
      interests: ['Sustainable farming'],
      location: 'Gauteng',
    }],
    ['profile-updated', result],
    ['navigate-home'],
    ['saving', false],
  ]);
});

test('concurrent taps save once and navigate only after the save completes', async () => {
  const events = [];
  let resolveSave;
  const submit = createProfileSetupSubmitHandler({
    save: () => {
      events.push('save');
      return new Promise((resolve) => {
        resolveSave = resolve;
      });
    },
    setSaving: () => {},
    setMessage: () => {},
    onSaved: () => events.push('navigate-home'),
  });
  const values = {
    educationLevel: 'Diploma',
    institution: '',
    fieldOfStudy: 'Agriculture',
    skills: [],
    interests: [],
    location: '',
  };

  const firstTap = submit(values);
  const secondTap = submit(values);
  assert.deepEqual(events, ['save']);
  resolveSave({ profile: {}, completion: 100 });
  await Promise.all([firstTap, secondTap]);

  assert.deepEqual(events, ['save', 'navigate-home']);
});

test('failed profile saving shows an error without updating completion or navigating', async () => {
  const events = [];
  const submit = createProfileSetupSubmitHandler({
    save: async () => {
      throw new Error('Profile save failed.');
    },
    setSaving: (saving) => events.push(['saving', saving]),
    setMessage: (message) => events.push(['message', message]),
    onSaved: () => events.push(['navigate-home']),
  });

  await submit({
    educationLevel: 'Diploma',
    institution: '',
    fieldOfStudy: 'Agriculture',
    skills: [],
    interests: [],
    location: '',
  });

  assert.deepEqual(events, [
    ['saving', true],
    ['message', null],
    ['message', 'Profile save failed.'],
    ['saving', false],
  ]);
});
