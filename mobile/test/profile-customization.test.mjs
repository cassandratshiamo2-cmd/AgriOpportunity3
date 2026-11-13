import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadTypeScriptModule(relativePath) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const javascript = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`);
}

const customization = await loadTypeScriptModule(
  '../src/services/profile-customization.ts',
);
const submission = await loadTypeScriptModule(
  '../src/services/profile-setup-submission.ts',
);

test('legacy mixed interests and single location load into distinct profile preferences', () => {
  const selections = customization.splitProfileSelections(
    ['Food security', 'Internship', 'Bursary', 'Food security'],
    [],
    [],
    'Gauteng',
  );

  assert.deepEqual(selections, {
    interests: ['Food security'],
    opportunityCategories: ['Internship', 'Bursary'],
    preferredProvinces: ['Gauteng'],
  });
});

test('legacy province locations match case-insensitively and use the canonical province name', () => {
  const selections = customization.splitProfileSelections(
    [],
    [],
    [],
    '  gAuTeNg  ',
  );

  assert.deepEqual(selections.preferredProvinces, ['Gauteng']);
});

test('legacy towns, cities, and arbitrary locations are not treated as provinces', () => {
  for (const location of ['Polokwane', 'Cape Town', 'Gauteng, South Africa']) {
    const selections = customization.splitProfileSelections([], [], [], location);
    assert.deepEqual(selections.preferredProvinces, []);
  }
});

test('empty legacy locations do not create preferred provinces', () => {
  for (const location of [null, '', '   ']) {
    const selections = customization.splitProfileSelections([], [], [], location);
    assert.deepEqual(selections.preferredProvinces, []);
  }
});

test('existing preferred provinces take precedence over a legacy location', () => {
  const selections = customization.splitProfileSelections(
    [],
    [],
    ['Western Cape', 'Gauteng'],
    'Polokwane',
  );

  assert.deepEqual(selections.preferredProvinces, ['Western Cape', 'Gauteng']);
});

test('custom interests and multiple categories and provinces remain separate', () => {
  const selections = customization.splitProfileSelections(
    ['Soil health', 'Bursary'],
    ['Job', 'Internship'],
    ['Limpopo', 'Gauteng'],
    null,
  );

  assert.deepEqual(selections, {
    interests: ['Soil health'],
    opportunityCategories: ['Job', 'Internship', 'Bursary'],
    preferredProvinces: ['Limpopo', 'Gauteng'],
  });
});

test('optional study years distinguish empty values from invalid years', () => {
  assert.deepEqual(customization.parseOptionalYear('', 1, 20), {
    valid: true,
    value: null,
  });
  assert.deepEqual(customization.parseOptionalYear('3', 1, 20), {
    valid: true,
    value: 3,
  });
  assert.deepEqual(customization.parseOptionalYear('3.5', 1, 20), { valid: false });
  assert.deepEqual(customization.parseOptionalYear('21', 1, 20), { valid: false });
});

test('profile setup saves categories, provinces and notification preferences as separate fields', async () => {
  let savedPayload;
  let savedResult;
  const submit = submission.createProfileSetupSubmitHandler({
    async save(payload) {
      savedPayload = payload;
      return { profile: payload, completion: 100 };
    },
    setSaving() {},
    setMessage() {},
    onSaved(result) { savedResult = result; },
  });

  await submit({
    educationLevel: 'Diploma',
    qualification: 'Diploma in Agriculture',
    institution: 'Agricultural College',
    fieldOfStudy: 'Animal Science',
    studyStatus: 'Currently studying',
    yearOfStudy: 2,
    expectedGraduationYear: 2028,
    skills: ['Animal care'],
    interests: ['Animal production'],
    opportunityCategories: ['Bursary', 'Internship'],
    preferredProvinces: ['Limpopo', 'Gauteng'],
    location: 'Polokwane',
    careerGoals: 'Work in livestock development.',
    deadlineAlertsEnabled: false,
    matchNotificationsEnabled: true,
  });

  assert.deepEqual(savedPayload.opportunityCategories, ['Bursary', 'Internship']);
  assert.deepEqual(savedPayload.preferredProvinces, ['Limpopo', 'Gauteng']);
  assert.deepEqual(savedPayload.interests, ['Animal production']);
  assert.equal(savedPayload.deadlineAlertsEnabled, false);
  assert.equal(savedPayload.matchNotificationsEnabled, true);
  assert.equal(savedResult.completion, 100);
});
