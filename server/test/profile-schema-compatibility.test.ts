import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertProfileSchemaCompatibility,
  ProfileSchemaCompatibilityError,
  requiredProfileColumns,
} from '../src/services/profile-schema-compatibility.js';

test('accepts a schema containing every migration 0009 profile column', async () => {
  await assertProfileSchemaCompatibility(async () => requiredProfileColumns);
});

test('fails with an actionable error when migration 0009 columns are missing', async () => {
  const available = requiredProfileColumns.filter(
    (columnName) => columnName !== 'preferred_provinces' &&
      columnName !== 'match_notifications_enabled',
  );

  await assert.rejects(
    assertProfileSchemaCompatibility(async () => available),
    (error: unknown) => {
      assert.ok(error instanceof ProfileSchemaCompatibilityError);
      assert.deepEqual(error.missingColumns, [
        'preferred_provinces',
        'match_notifications_enabled',
      ]);
      assert.match(error.message, /Apply migration 0009 before starting the API/);
      return true;
    },
  );
});

test('does not hide schema catalog query failures', async () => {
  const queryError = new Error('schema catalog unavailable');
  await assert.rejects(
    assertProfileSchemaCompatibility(async () => {
      throw queryError;
    }),
    (error: unknown) => error === queryError,
  );
});
