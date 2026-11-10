import assert from 'node:assert/strict';
import test from 'node:test';

import { navigateBackOrFallback } from '../src/services/navigation-history.ts';

test('Back uses the previous route when navigation history exists', () => {
  const actions = [];
  navigateBackOrFallback(
    true,
    () => actions.push('back'),
    () => actions.push('home'),
  );

  assert.deepEqual(actions, ['back']);
});

test('Back uses the fallback route when no navigation history exists', () => {
  const actions = [];
  navigateBackOrFallback(
    false,
    () => actions.push('back'),
    () => actions.push('home'),
  );

  assert.deepEqual(actions, ['home']);
});
