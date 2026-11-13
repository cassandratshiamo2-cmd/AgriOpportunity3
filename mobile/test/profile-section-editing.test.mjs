import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadTypeScriptModule(relativePath, replaceImports = []) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  let javascript = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022 },
  }).outputText;
  for (const [from, to] of replaceImports) {
    javascript = javascript.replace(from, to);
  }
  const url = `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`;
  return { module: await import(url), url };
}

const customizationModule = await loadTypeScriptModule(
  '../src/services/profile-customization.ts',
);
const editing = await loadTypeScriptModule(
  '../src/services/profile-section-editing.ts',
  [[
    "from './profile-customization';",
    `from '${customizationModule.url}';`,
  ]],
).then(({ module }) => module);

const profile = {
  fullName: 'Amina Learner',
  educationLevel: 'Diploma',
  qualification: 'Diploma in Agriculture',
  institution: 'Agricultural College',
  fieldOfStudy: 'Crop Science',
  studyStatus: 'Currently studying',
  yearOfStudy: 2,
  expectedGraduationYear: 2028,
  interests: ['Crop production', 'Bursary'],
  opportunityCategories: ['Internship'],
  skills: ['Data capture'],
  location: 'Polokwane',
  preferredProvinces: ['Limpopo'],
  careerGoals: 'Improve sustainable crop production.',
  deadlineAlertsEnabled: true,
  matchNotificationsEnabled: false,
};

test('each profile section has an individual screen path', () => {
  assert.deepEqual(
    editing.profileSectionKeys.map((section) => editing.getProfileSectionPath(section)),
    [
      '/profile-section/personal-details',
      '/profile-section/education',
      '/profile-section/skills-interests',
      '/profile-section/opportunity-preferences',
      '/profile-section/notifications',
    ],
  );
});

test('section draft loads saved fields while keeping email outside editable profile data', () => {
  const draft = editing.createProfileSectionDraft(profile);

  assert.equal(draft.fullName, profile.fullName);
  assert.equal(draft.qualification, profile.qualification);
  assert.equal(draft.yearOfStudy, '2');
  assert.deepEqual(draft.skills, ['Data capture']);
  assert.deepEqual(draft.interests, ['Crop production']);
  assert.deepEqual(draft.opportunityCategories, ['Internship', 'Bursary']);
  assert.deepEqual(draft.preferredProvinces, ['Limpopo']);
  assert.equal(draft.location, 'Polokwane');
  assert.equal(draft.careerGoals, profile.careerGoals);
  assert.equal('email' in draft, false);
});

test('section patches include only that section and retain legacy category interests', () => {
  const draft = editing.createProfileSectionDraft(profile);
  const expectedKeys = {
    'personal-details': ['fullName', 'location'],
    education: [
      'educationLevel',
      'expectedGraduationYear',
      'fieldOfStudy',
      'institution',
      'qualification',
      'studyStatus',
      'yearOfStudy',
    ],
    'skills-interests': ['interests', 'skills'],
    'opportunity-preferences': [
      'careerGoals',
      'interests',
      'opportunityCategories',
      'preferredProvinces',
    ],
    notifications: ['deadlineAlertsEnabled', 'matchNotificationsEnabled'],
  };

  for (const section of editing.profileSectionKeys) {
    const result = editing.buildProfileSectionPatch(section, draft, profile);
    assert.equal(result.valid, true);
    assert.deepEqual(Object.keys(result.patch).sort(), expectedKeys[section]);
  }

  const interestsPatch = editing.buildProfileSectionPatch(
    'skills-interests',
    { ...draft, interests: ['Animal production'] },
    profile,
  );
  assert.deepEqual(interestsPatch.patch.interests, ['Animal production', 'Bursary']);

  const preferencesPatch = editing.buildProfileSectionPatch(
    'opportunity-preferences',
    { ...draft, opportunityCategories: ['Bursary'] },
    profile,
  );
  assert.deepEqual(preferencesPatch.patch.interests, ['Crop production']);
  assert.deepEqual(preferencesPatch.patch.opportunityCategories, ['Bursary']);
});

test('saving one section preserves every omitted profile field', async () => {
  const draft = {
    ...editing.createProfileSectionDraft(profile),
    fullName: 'Amina M. Learner',
    location: 'Gauteng',
  };
  let savedProfile;
  let sentPatch;
  const result = await editing.saveProfileSection(
    'personal-details',
    draft,
    profile,
    async (patch) => {
      sentPatch = patch;
      savedProfile = { ...profile, ...patch };
      return { profile: savedProfile, completion: 88 };
    },
  );

  assert.equal(result.status, 'saved');
  assert.deepEqual(Object.keys(sentPatch).sort(), ['fullName', 'location']);
  assert.equal(savedProfile.fullName, 'Amina M. Learner');
  assert.equal(savedProfile.location, 'Gauteng');
  assert.equal(savedProfile.fieldOfStudy, profile.fieldOfStudy);
  assert.deepEqual(savedProfile.skills, profile.skills);
  assert.deepEqual(savedProfile.opportunityCategories, profile.opportunityCategories);
  assert.equal(savedProfile.matchNotificationsEnabled, profile.matchNotificationsEnabled);
});

test('cancel restores the saved draft without sharing mutable selection arrays', () => {
  const savedDraft = editing.createProfileSectionDraft(profile);
  const changedDraft = {
    ...savedDraft,
    skills: [...savedDraft.skills, 'Livestock care'],
    interests: [...savedDraft.interests, 'Animal production'],
  };
  const cancelledDraft = editing.resetProfileSectionDraft(savedDraft);

  assert.deepEqual(cancelledDraft, savedDraft);
  assert.notEqual(cancelledDraft.skills, savedDraft.skills);
  assert.notEqual(cancelledDraft.interests, savedDraft.interests);
  assert.notDeepEqual(cancelledDraft, changedDraft);
});

test('section validation blocks invalid values before issuing a save', async () => {
  const draft = {
    ...editing.createProfileSectionDraft(profile),
    fullName: 'A',
  };
  let saveCalled = false;
  const result = await editing.saveProfileSection(
    'personal-details',
    draft,
    profile,
    async () => {
      saveCalled = true;
      return { profile, completion: 50 };
    },
  );

  assert.deepEqual(result, {
    status: 'invalid',
    error: 'Enter your full name (at least 2 characters).',
  });
  assert.equal(saveCalled, false);
});

test('API save failures are propagated to the screen for an error message', async () => {
  const draft = editing.createProfileSectionDraft(profile);
  const apiError = new Error('Profile update failed (PATCH /profile, HTTP 500).');

  await assert.rejects(
    editing.saveProfileSection('notifications', draft, profile, async () => {
      throw apiError;
    }),
    (error) => error === apiError,
  );
});

test('main profile retains full-edit mode and refreshes profile and recommendations after updates', async () => {
  const screen = await readFile(
    new URL('../src/app/(tabs)/profile.tsx', import.meta.url),
    'utf8',
  );
  for (const section of editing.profileSectionKeys) {
    assert.ok(screen.includes(`getProfileSectionPath('${section}')`));
  }
  assert.match(screen, /setIsEditing\(true\)/);
  assert.match(screen, /'Save changes'/);
  assert.match(screen, /void saveProfile\(\)/);
  assert.match(screen, /}, \[isAuthLoading, profileRevision, reloadKey, user\]\)/);
  assert.match(screen, /\/opportunities\/recommended/);
});

test('profile section screen keeps sign-in email read-only', async () => {
  const screen = await readFile(
    new URL('../src/app/profile-section/[section].tsx', import.meta.url),
    'utf8',
  );
  assert.match(screen, /label="Email address \(read-only\)"/);
  assert.match(screen, /value=\{user\.email\}[\s\S]*?editable=\{false\}/);
  assert.doesNotMatch(screen, /email:\s*draft/);
});

test('successful section saves return to the refreshed main profile, while failures stay put', async () => {
  const sectionScreen = await readFile(
    new URL('../src/app/profile-section/[section].tsx', import.meta.url),
    'utf8',
  );
  const profileScreen = await readFile(
    new URL('../src/app/(tabs)/profile.tsx', import.meta.url),
    'utf8',
  );
  const saveChangesStart = sectionScreen.indexOf('async function saveChanges() {');
  const saveChangesEnd = sectionScreen.indexOf(
    'function discardChangesAndLeave()',
    saveChangesStart,
  );
  const saveChanges = saveChangesStart >= 0 && saveChangesEnd > saveChangesStart
    ? sectionScreen.slice(saveChangesStart, saveChangesEnd)
    : null;
  const catchBlock = saveChanges?.match(
    /catch \(error\) \{([\s\S]*?)\} finally/,
  )?.[1];

  assert.ok(saveChanges);
  assert.ok(catchBlock);
  assert.ok(saveChanges.indexOf("result.status === 'invalid'") <
    saveChanges.indexOf('navigateToProfileAfterSave.current = true;'));
  assert.match(catchBlock, /setSaveError\(getErrorMessage\(error\)\)/);
  assert.doesNotMatch(catchBlock, /navigateToProfileAfterSave|router\.replace/);
  assert.match(
    sectionScreen,
    /if \(!navigateToProfileAfterSave\.current \|\| isSaving \|\| isDirty\) return;[\s\S]*?router\.replace\('\/\(tabs\)\/profile'\)/,
  );
  assert.match(sectionScreen, /profileUpdated\(\)/);
  assert.match(profileScreen, /}, \[isAuthLoading, profileRevision, reloadKey, user\]\)/);
  assert.match(profileScreen, /\/opportunities\/recommended/);
});
