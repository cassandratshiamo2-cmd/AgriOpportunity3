import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/services/profile-setup-submission.ts', import.meta.url),
  'utf8',
);
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022 },
}).outputText;
const { navigateAfterAuthentication } = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
);

test('ordinary login still sends an incomplete profile to profile setup', async () => {
  let destination;
  await navigateAfterAuthentication(
    'login',
    async () => ({
      profile: {
        educationLevel: null,
        institution: null,
        fieldOfStudy: '',
        skills: [],
        interests: [],
        location: null,
      },
    }),
    (route) => { destination = route; },
  );
  assert.equal(destination, '/profile-setup');
});

test('registration still opens profile setup without fetching a profile', async () => {
  let destination;
  await navigateAfterAuthentication(
    'register',
    undefined,
    (route) => { destination = route; },
  );
  assert.equal(destination, '/profile-setup');
});
