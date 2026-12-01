import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/services/registration-validation.ts', import.meta.url),
  'utf8',
);
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022 },
}).outputText;
const validation = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`,
);

test('registration password validation rejects shorter passwords and accepts 8 or more characters', () => {
  assert.equal(validation.getRegistrationPasswordError('1234567'),
    'Password must be at least 8 characters.');
  assert.equal(validation.getRegistrationPasswordError('12345678'), null);
  assert.equal(validation.getRegistrationPasswordError('longer-password'), null);
});
