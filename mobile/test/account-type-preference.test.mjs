import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/services/account-type-preference.ts', import.meta.url),
  'utf8',
);
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022 },
}).outputText;
const { persistAccountType, restoreAccountType } = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
);

function createStorage(values = new Map()) {
  return {
    values,
    async getItem(key) {
      return values.get(key) ?? null;
    },
    async setItem(key, value) {
      values.set(key, value);
    },
  };
}

test('administrator account selection survives recreation of the preference reader', async () => {
  const firstSessionStorage = createStorage();
  await persistAccountType(firstSessionStorage, 'admin');

  const restartedAppStorage = createStorage(firstSessionStorage.values);
  assert.equal(await restoreAccountType(restartedAppStorage), 'admin');
});

test('account selection can be changed and invalid stored data fails to the non-privileged choice', async () => {
  const storage = createStorage();
  await persistAccountType(storage, 'admin');
  await persistAccountType(storage, 'user');
  assert.equal(await restoreAccountType(storage), 'user');

  storage.values.set('agrio.account-type', 'unexpected');
  assert.equal(await restoreAccountType(storage), 'user');
});
