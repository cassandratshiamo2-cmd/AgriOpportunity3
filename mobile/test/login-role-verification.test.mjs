import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/services/login-role-verification.ts', import.meta.url),
  'utf8',
);
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022 },
}).outputText;
const { getLoginRoleVerificationError } = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
);

const user = {
  id: 'c0a80101-0000-4000-8000-000000000001',
  role: 'user',
};
const admin = {
  id: 'c0a80101-0000-4000-8000-000000000002',
  role: 'admin',
};

test('ordinary accounts are rejected when administrator login is selected', () => {
  assert.match(
    getLoginRoleVerificationError('admin', user, user),
    /does not have administrator access/,
  );
});

test('administrator login requires the same backend-verified admin account', () => {
  assert.equal(getLoginRoleVerificationError('admin', admin, admin), null);
  assert.match(
    getLoginRoleVerificationError('admin', user, user),
    /does not have administrator access/,
  );
  assert.match(
    getLoginRoleVerificationError('admin', admin, user),
    /could not be verified/,
  );
});

test('user login does not elevate or incorrectly reject the authenticated role', () => {
  assert.equal(getLoginRoleVerificationError('user', user, user), null);
  assert.equal(getLoginRoleVerificationError('user', admin, admin), null);
});

test('role verification rejects a changed identity or role returned by the backend', () => {
  assert.match(
    getLoginRoleVerificationError('user', user, { ...user, id: admin.id }),
    /could not be verified/,
  );
  assert.match(
    getLoginRoleVerificationError('user', user, { ...admin, id: user.id }),
    /role changed during verification/,
  );
});
