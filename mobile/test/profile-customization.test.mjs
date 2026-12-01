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

test('mixed profile selections do not create an unselected preferred province', () => {
  const selections = customization.splitProfileSelections(
    ['Food security', 'Internship', 'Bursary', 'Food security'],
    [],
    [],
  );

  assert.deepEqual(selections, {
    interests: ['Food security'],
    opportunityCategories: ['Internship', 'Bursary'],
    preferredProvinces: [],
  });
});

test('selection normalization preserves explicitly selected preferred provinces', () => {
  const selections = customization.splitProfileSelections(
    [],
    [],
    ['Western Cape', 'Gauteng'],
  );

  assert.deepEqual(selections.preferredProvinces, ['Western Cape', 'Gauteng']);
});

test('custom interests and multiple categories and provinces remain separate', () => {
  const selections = customization.splitProfileSelections(
    ['Soil health', 'Bursary'],
    ['Job', 'Internship'],
    ['Limpopo', 'Gauteng'],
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

test('year-of-study dropdown options preserve selections through stored values', () => {
  const expectedValues = [1, 2, 3, 4, 5, 6, 0, null];
  assert.deepEqual(
    customization.yearOfStudyOptions.map((option) => {
      const parsed = customization.parseYearOfStudyOption(option);
      assert.equal(parsed.valid, true);
      return parsed.value;
    }),
    expectedValues,
  );
  assert.deepEqual(
    expectedValues.map((value) => customization.getYearOfStudyOption(value)),
    customization.yearOfStudyOptions,
  );
  assert.deepEqual(customization.parseYearOfStudyOption('Other'), { valid: false });
  assert.equal(customization.getYearOfStudyOption(12), '6th year or higher');
  assert.deepEqual(customization.parseYearOfStudyOption('6th year or higher', 12), {
    valid: true,
    value: 12,
  });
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
  assert.equal(savedPayload.location, 'Polokwane');
  assert.deepEqual(savedPayload.interests, ['Animal production']);
  assert.equal(savedPayload.deadlineAlertsEnabled, false);
  assert.equal(savedPayload.matchNotificationsEnabled, true);
  assert.equal(savedResult.completion, 100);
});
