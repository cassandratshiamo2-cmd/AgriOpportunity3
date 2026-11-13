import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assessDiscoveryPermission,
  createDiscoveryPermissionSnapshot,
  isContentWithinDiscoveryPermission,
  serializeDiscoveryPermissionNotes,
  withLockedDiscoveryPermission,
} from '../src/services/discovery-permission.js';

const now = new Date('2026-11-13T12:00:00.000Z');
const permissionNotes = serializeDiscoveryPermissionNotes({
  basis: 'written_permission',
  validFrom: '2026-11-01T00:00:00.000Z',
  reviewedBy: 'Test source owner',
  reviewedAt: '2026-11-02T00:00:00.000Z',
  permittedContent: ['Bursary', 'Internship'],
});

const source = {
  baseUrl: 'https://agency.example.org/opportunities',
  sourceType: 'html',
  enabled: true,
  paused: false,
  accessApproved: true,
  termsUrl: 'https://agency.example.org/permission',
  permissionExpiresAt: new Date('2027-11-01T00:00:00.000Z'),
  permissionScope: ['access', 'extraction', 'storage', 'republication', 'attribution', 'polling'],
  accessNotes: permissionNotes,
};

function createSourceMutex(initialSource: typeof source) {
  let currentSource = initialSource;
  let queue = Promise.resolve();
  const withLock = async <T>(
    operation: (lockedSource: typeof source) => Promise<T>,
  ): Promise<T> => {
    const previous = queue;
    let release: () => void = () => undefined;
    queue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await operation(currentSource);
    } finally {
      release();
    }
  };
  return {
    withLock,
    revoke: () => withLock(async () => {
      currentSource = { ...currentSource, accessApproved: false };
    }),
    replace: (replacement: typeof source) => withLock(async () => {
      currentSource = replacement;
    }),
  };
}

test('permission requires every distinct action and an active current attestation', () => {
  assert.equal(assessDiscoveryPermission(source, now).allowed, true);
  for (const invalid of [
    { ...source, enabled: false },
    { ...source, paused: true },
    { ...source, accessApproved: false },
    { ...source, baseUrl: 'https://user:password@agency.example.org/opportunities' },
    { ...source, baseUrl: 'https://agency.example.org:8443/opportunities' },
    { ...source, termsUrl: 'http://agency.example.org/permission' },
    { ...source, permissionScope: source.permissionScope.filter((scope) => scope !== 'storage') },
    { ...source, accessNotes: 'unstructured administrator note' },
    { ...source, permissionExpiresAt: new Date('2026-11-13T11:59:59.999Z') },
  ]) {
    assert.equal(assessDiscoveryPermission(invalid, now).allowed, false);
  }
});

test('permission valid-from dates cannot be in the future', () => {
  const futureNotes = serializeDiscoveryPermissionNotes({
    basis: 'written_permission',
    validFrom: '2026-11-14T00:00:00.000Z',
    reviewedBy: 'Test source owner',
    reviewedAt: '2026-11-02T00:00:00.000Z',
    permittedContent: ['Internship'],
  });
  const assessment = assessDiscoveryPermission(
    { ...source, accessNotes: futureNotes },
    now,
  );

  assert.equal(assessment.allowed, false);
  assert.equal(assessment.reasonCode, 'SOURCE_PERMISSION_NOT_YET_VALID');
});

test('content permission limits which candidate categories may be retained or approved', () => {
  const assessment = assessDiscoveryPermission(source, now);

  assert.equal(isContentWithinDiscoveryPermission(assessment, 'Internship'), true);
  assert.equal(isContentWithinDiscoveryPermission(assessment, 'Job'), false);
  assert.equal(isContentWithinDiscoveryPermission(assessment, null), false);
});

test('permission revoked after fetch is rejected before the locked candidate write', async () => {
  let candidateWrites = 0;
  const snapshot = createDiscoveryPermissionSnapshot(source);
  const mutex = createSourceMutex(source);
  await mutex.revoke();

  await assert.rejects(
    withLockedDiscoveryPermission(
      (verify) => mutex.withLock(verify),
      'Internship',
      async () => {
        candidateWrites += 1;
      },
      now,
      snapshot,
    ),
    /permission changed|not approved or has been withdrawn/,
  );
  assert.equal(candidateWrites, 0);
});

test('unchanged permission snapshot permits the locked candidate write', async () => {
  let writtenSourceUrl: string | undefined;
  const mutex = createSourceMutex(source);

  await withLockedDiscoveryPermission(
    (verify) => mutex.withLock(async (lockedSource) => {
      writtenSourceUrl = lockedSource.baseUrl;
      return verify(lockedSource);
    }),
    'Internship',
    async () => undefined,
    now,
    createDiscoveryPermissionSnapshot(source),
  );

  assert.equal(writtenSourceUrl, source.baseUrl);
});

test('disabled or paused source changes after fetch are rejected before writes', async () => {
  for (const changedSource of [
    { ...source, enabled: false },
    { ...source, paused: true },
  ]) {
    let candidateWrites = 0;
    const mutex = createSourceMutex(source);
    await mutex.replace(changedSource);

    await assert.rejects(
      withLockedDiscoveryPermission(
        (verify) => mutex.withLock(verify),
        'Internship',
        async () => { candidateWrites += 1; },
        now,
        createDiscoveryPermissionSnapshot(source),
      ),
      /permission changed/,
    );
    assert.equal(candidateWrites, 0);
  }
});

test('permission expiry between fetch and persistence prevents candidate writes', async () => {
  const expiringSource = {
    ...source,
    permissionExpiresAt: new Date('2026-11-13T12:00:00.000Z'),
  };
  const snapshot = createDiscoveryPermissionSnapshot(expiringSource);
  let candidateWrites = 0;

  await assert.rejects(
    withLockedDiscoveryPermission(
      async (verify) => verify(expiringSource),
      'Internship',
      async () => { candidateWrites += 1; },
      new Date('2026-11-13T12:00:00.000Z'),
      snapshot,
    ),
    /permission has expired/,
  );
  assert.equal(candidateWrites, 0);
});

test('changed permission scope or source URL after fetch prevents candidate writes', async () => {
  for (const changedSource of [
    { ...source, permissionScope: source.permissionScope.filter((scope) => scope !== 'storage') },
    {
      ...source,
      accessNotes: serializeDiscoveryPermissionNotes({
        basis: 'written_permission',
        validFrom: '2026-11-01T00:00:00.000Z',
        reviewedBy: 'Test source owner',
        reviewedAt: '2026-11-02T00:00:00.000Z',
        permittedContent: ['Job'],
      }),
    },
    { ...source, baseUrl: 'https://agency.example.org/other-opportunities' },
  ]) {
    let candidateWrites = 0;
    const mutex = createSourceMutex(source);
    await mutex.replace(changedSource);

    await assert.rejects(
      withLockedDiscoveryPermission(
        (verify) => mutex.withLock(verify),
        'Internship',
        async () => { candidateWrites += 1; },
        now,
        createDiscoveryPermissionSnapshot(source),
      ),
      /permission changed/,
    );
    assert.equal(candidateWrites, 0);
  }
});

test('candidate category outside the authorized content scope is rejected', async () => {
  let candidateWrites = 0;

  await assert.rejects(
    withLockedDiscoveryPermission(
      async (verify) => verify(source),
      'Job',
      async () => { candidateWrites += 1; },
      now,
      createDiscoveryPermissionSnapshot(source),
    ),
    /does not cover this opportunity content/,
  );
  assert.equal(candidateWrites, 0);
});

test('modeled mutex ordering allows a write before a concurrent revocation', async () => {
  const mutex = createSourceMutex(source);
  const snapshot = createDiscoveryPermissionSnapshot(source);
  let candidateWrites = 0;
  let sourceRevoked = false;
  let beginWrite: () => void = () => undefined;
  let finishWrite: () => void = () => undefined;
  const writeStarted = new Promise<void>((resolve) => { beginWrite = resolve; });
  const allowWriteToFinish = new Promise<void>((resolve) => { finishWrite = resolve; });

  const candidateWrite = withLockedDiscoveryPermission(
    (verify) => mutex.withLock(verify),
    'Internship',
    async () => {
      beginWrite();
      await allowWriteToFinish;
      candidateWrites += 1;
    },
    now,
    snapshot,
  );
  await writeStarted;
  const revocation = mutex.revoke().then(() => { sourceRevoked = true; });
  await Promise.resolve();
  assert.equal(sourceRevoked, false);

  finishWrite();
  await Promise.all([candidateWrite, revocation]);
  assert.equal(candidateWrites, 1);
  assert.equal(sourceRevoked, true);
});
