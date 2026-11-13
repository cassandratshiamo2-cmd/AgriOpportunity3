import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/services/admin-navigation.ts', import.meta.url),
  'utf8',
);
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022 },
}).outputText;
const { shouldRedirectAdminToDashboard, shouldRedirectUserFromAdminScreens } = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
);

test('verified administrators are routed away from user onboarding', () => {
  assert.equal(shouldRedirectAdminToDashboard(false, true, 'admin', ['profile-setup']), true);
  assert.equal(shouldRedirectAdminToDashboard(false, true, 'admin', ['(tabs)', 'home']), true);
});

test('unverified sessions and ordinary users keep their current route', () => {
  assert.equal(shouldRedirectAdminToDashboard(true, false, 'admin', ['profile-setup']), false);
  assert.equal(shouldRedirectAdminToDashboard(false, false, 'admin', ['profile-setup']), false);
  assert.equal(shouldRedirectAdminToDashboard(false, true, 'user', ['profile-setup']), false);
});

test('verified administrators can navigate between admin screens', () => {
  for (const route of ['admin-dashboard', 'admin-opportunities']) {
    assert.equal(shouldRedirectAdminToDashboard(false, true, 'admin', [route]), false);
  }
  assert.equal(shouldRedirectAdminToDashboard(false, true, 'admin', ['admin-review-queue']), true);
});

test('verified users are redirected away from administrator screens', () => {
  for (const route of ['admin-dashboard', 'admin-opportunities']) {
    assert.equal(shouldRedirectUserFromAdminScreens(false, true, 'user', [route]), true);
  }
});

test('unverified sessions are not redirected based on an unverified role', () => {
  assert.equal(shouldRedirectUserFromAdminScreens(true, false, 'user', ['admin-dashboard']), false);
  assert.equal(shouldRedirectUserFromAdminScreens(false, false, 'user', ['admin-dashboard']), false);
  assert.equal(shouldRedirectUserFromAdminScreens(false, true, 'admin', ['admin-dashboard']), false);
});

test('dashboard exposes only manual opportunity management actions', async () => {
  const dashboard = await readFile(
    new URL('../src/app/admin-dashboard.tsx', import.meta.url),
    'utf8',
  );
  const actions = dashboard.match(/<DashboardAction\b/g) ?? [];

  assert.equal(actions.length, 2);
  assert.match(dashboard, /title="Manage Opportunities"/);
  assert.match(dashboard, /title="Add New Opportunity"/);
  assert.match(dashboard, /router\.push\('\/admin-opportunities'\)/);
  assert.match(dashboard, /pathname: '\/admin-opportunities', params: \{ create: '1' \}/);
  assert.doesNotMatch(dashboard, /DISCOVERY REVIEW|Review Queue|admin\/discovery|reviewQueue/);
});
