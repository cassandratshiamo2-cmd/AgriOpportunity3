import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getEnabledDeploymentSourceUrls,
  parseDeploymentDiscoveryConfig,
} from '../src/services/discovery-source-config.js';
import {
  applyDeploymentDiscoverySourceConfigTransaction,
  applyDeploymentDiscoverySourceConfig,
  synchronizeDeploymentDiscoverySourcesSafely,
  type DeploymentDiscoverySourceStore,
} from '../src/services/discovery-source-bootstrap.js';
import { opportunitySources } from '../src/db/schema/opportunity-discovery.js';

const now = new Date('2026-11-09T12:00:00.000Z');
const validPermission = {
  basis: 'written_permission',
  scope: ['access', 'extraction', 'storage', 'republication', 'attribution', 'polling'],
  permittedContent: ['Bursary', 'Internship'],
  evidenceUrl: 'https://example.org/permission',
  reviewedBy: 'Source owner',
  reviewedAt: '2026-11-08T12:00:00.000Z',
  validFrom: '2026-11-08T12:00:00.000Z',
  expiresAt: '2027-11-08T12:00:00.000Z',
} as const;

test('missing deployment ownership column skips optional startup bootstrap and leaves discovery unconfigured', async () => {
  const warnings: string[] = [];
  let schedulerSourceUrls: string[] | undefined;
  const result = await synchronizeDeploymentDiscoverySourcesSafely(
    async () => {
      const error = new Error(
        'column opportunity_sources.deployment_managed does not exist',
      ) as Error & { code: string };
      error.code = '42703';
      throw error;
    },
    (message) => warnings.push(message),
  );
  schedulerSourceUrls = result.sourceUrls;

  assert.deepEqual(result, {
    sourceUrls: [],
    ownershipColumnAvailable: false,
  });
  assert.deepEqual(schedulerSourceUrls, []);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /migration 0006/);
});

test('startup bootstrap does not suppress errors unrelated to the ownership column', async () => {
  await assert.rejects(
    synchronizeDeploymentDiscoverySourcesSafely(
      async () => {
        const error = new Error('database connection refused') as Error & { code: string };
        error.code = 'ECONNREFUSED';
        throw error;
      },
      () => assert.fail('Unexpected warning for unrelated bootstrap error.'),
    ),
    /database connection refused/,
  );
});

test('empty deployment config leaves all discovery sources unconfigured', () => {
  assert.deepEqual(parseDeploymentDiscoveryConfig({ version: 1, sources: [] }, now), []);
});

test('known sources default to disabled and resolve identity from the code allowlist', () => {
  const [source] = parseDeploymentDiscoveryConfig({
    version: 1,
    sources: [{ key: 'doa-vacancies' }],
  }, now);

  assert.equal(source?.enabled, false);
  assert.equal(source?.source.baseUrl, 'https://www.nda.gov.za/index.php/vacancies');
  assert.equal(source?.source.organisation, 'Department of Agriculture');
  assert.equal(source?.permission, undefined);
});

test('enabling a source requires documented access and reuse permission', () => {
  assert.throws(
    () => parseDeploymentDiscoveryConfig({
      version: 1,
      sources: [{ key: 'doa-vacancies', enabled: true }],
    }, now),
    /configuration is invalid/,
  );
});

test('enabled deployment sources require an explicit in-date permission attestation', () => {
  const [source] = parseDeploymentDiscoveryConfig({
    version: 1,
    sources: [{
      key: 'doa-vacancies',
      enabled: true,
      pollIntervalMinutes: 720,
      permission: validPermission,
    }],
  }, now);

  assert.equal(source?.enabled, true);
  assert.equal(source?.permission?.basis, 'written_permission');
  assert.equal(source?.pollIntervalMinutes, 720);
});

test('permissioned RSS and JSON API sources can be configured without enabling them by default', () => {
  const parsed = parseDeploymentDiscoveryConfig({
    version: 1,
    sources: [],
    feedSources: [
      {
        key: 'agency-rss',
        sourceType: 'rss',
        name: 'Agency RSS',
        baseUrl: 'https://agency.example.org/opportunities.xml',
        organisation: 'Agency',
      },
      {
        key: 'agency-api',
        sourceType: 'api',
        name: 'Agency API',
        baseUrl: 'https://api.example.org/opportunities',
        organisation: 'Agency',
        enabled: true,
        permission: validPermission,
      },
    ],
  }, now);

  assert.equal(parsed[0]?.source.sourceType, 'rss');
  assert.equal(parsed[0]?.enabled, false);
  assert.equal(parsed[1]?.source.sourceType, 'api');
  assert.equal(parsed[1]?.enabled, true);
  assert.deepEqual(getEnabledDeploymentSourceUrls(parsed), [
    'https://api.example.org/opportunities',
  ]);
});

test('feed source configuration rejects non-HTTPS endpoints and missing permission', () => {
  assert.throws(
    () => parseDeploymentDiscoveryConfig({
      version: 1,
      sources: [],
      feedSources: [{
        key: 'unsafe-api',
        sourceType: 'api',
        name: 'Unsafe API',
        baseUrl: 'http://localhost/private',
        enabled: true,
      }],
    }, now),
    /configuration is invalid/,
  );
  assert.throws(
    () => parseDeploymentDiscoveryConfig({
      version: 1,
      sources: [],
      feedSources: [{
        key: 'unapproved-api',
        sourceType: 'api',
        name: 'Unapproved API',
        baseUrl: 'https://api.example.org/opportunities',
        enabled: true,
      }],
    }, now),
    /configuration is invalid/,
  );
});

test('only enabled sources with permission evidence are selected for scheduled discovery', () => {
  const sources = parseDeploymentDiscoveryConfig({
    version: 1,
    sources: [
      {
        key: 'doa-vacancies',
        enabled: true,
        permission: validPermission,
      },
      {
        key: 'namc-vacancies',
        enabled: false,
      },
    ],
  }, now);

  assert.deepEqual(getEnabledDeploymentSourceUrls(sources), [
    'https://www.nda.gov.za/index.php/vacancies',
  ]);
});

test('deployment source synchronization is idempotent and disables removed managed sources', async () => {
  const configured = parseDeploymentDiscoveryConfig({
    version: 1,
    sources: [{
      key: 'doa-vacancies',
      enabled: true,
      permission: validPermission,
    }],
  }, now);
  type StoredSource = typeof opportunitySources.$inferInsert;
  const rows = new Map<string, StoredSource>();
  const store: DeploymentDiscoverySourceStore = {
    async upsert(source) {
      const existing = rows.get(source.baseUrl!);
      if (existing && existing.deploymentManaged !== true) {
        return false;
      }
      rows.set(source.baseUrl!, { ...source });
      return true;
    },
    async disableMissing(configuredUrls) {
      for (const [url, source] of rows) {
        if (source.deploymentManaged === true && !configuredUrls.includes(url)) {
          rows.set(url, { ...source, enabled: false, accessApproved: false });
        }
      }
    },
  };

  const firstResult = await applyDeploymentDiscoverySourceConfig(configured, store);
  const firstSnapshot = [...rows.entries()];
  const secondResult = await applyDeploymentDiscoverySourceConfig(configured, store);
  assert.deepEqual(secondResult, firstResult);
  assert.deepEqual([...rows.entries()], firstSnapshot);
  assert.equal(rows.size, 1);

  await applyDeploymentDiscoverySourceConfig([], store);
  const removed = rows.get('https://www.nda.gov.za/index.php/vacancies');
  assert.equal(removed?.enabled, false);
  assert.equal(removed?.accessApproved, false);
});

test('deployment bootstrap rejects a source URL owned by a non-deployment row', async () => {
  const configured = parseDeploymentDiscoveryConfig({
    version: 1,
    sources: [{
      key: 'doa-vacancies',
      enabled: false,
    }],
  }, now);
  type StoredSource = typeof opportunitySources.$inferInsert;
  const existing: StoredSource = {
    name: 'Existing manually registered source',
    baseUrl: 'https://www.nda.gov.za/index.php/vacancies',
    sourceType: 'html',
    enabled: false,
    accessApproved: false,
    deploymentManaged: false,
    accessNotes: 'deployment-discovery-config:v1\n{"permission":null}',
  };
  const rows = new Map([[existing.baseUrl!, existing]]);
  const store: DeploymentDiscoverySourceStore = {
    async upsert(source) {
      const current = rows.get(source.baseUrl!);
      if (current && current.deploymentManaged !== true) {
        return false;
      }
      rows.set(source.baseUrl!, { ...source });
      return true;
    },
    async disableMissing() {},
  };

  await assert.rejects(
    applyDeploymentDiscoverySourceConfig(configured, store),
    /conflicts with a source row not owned by deployment configuration/,
  );
  assert.deepEqual(rows.get(existing.baseUrl!), existing);
});

test('deployment bootstrap updates a source row already bearing its ownership marker', async () => {
  const initialConfig = parseDeploymentDiscoveryConfig({
    version: 1,
    sources: [{
      key: 'doa-vacancies',
      enabled: true,
      pollIntervalMinutes: 720,
      permission: validPermission,
    }],
  }, now);
  const updatedConfig = parseDeploymentDiscoveryConfig({
    version: 1,
    sources: [{
      key: 'doa-vacancies',
      enabled: false,
      pollIntervalMinutes: 1_440,
    }],
  }, now);
  type StoredSource = typeof opportunitySources.$inferInsert;
  const rows = new Map<string, StoredSource>();
  const store: DeploymentDiscoverySourceStore = {
    async upsert(source) {
      const existing = rows.get(source.baseUrl!);
      if (existing && existing.deploymentManaged !== true) {
        return false;
      }
      rows.set(source.baseUrl!, { ...source });
      return true;
    },
    async disableMissing(configuredUrls) {
      for (const [url, source] of rows) {
        if (source.deploymentManaged === true && !configuredUrls.includes(url)) {
          rows.set(url, { ...source, enabled: false, accessApproved: false });
        }
      }
    },
  };

  await applyDeploymentDiscoverySourceConfig(initialConfig, store);
  const updatedUrls = await applyDeploymentDiscoverySourceConfig(updatedConfig, store);
  const updated = rows.get('https://www.nda.gov.za/index.php/vacancies');

  assert.deepEqual(updatedUrls, []);
  assert.equal(updated?.enabled, false);
  assert.equal(updated?.accessApproved, false);
  assert.equal(updated?.deploymentManaged, true);
  assert.equal(updated?.pollIntervalMinutes, 1_440);
});

test('a later unmanaged conflict rolls back earlier managed-row updates', async () => {
  const configured = parseDeploymentDiscoveryConfig({
    version: 1,
    sources: [
      {
        key: 'doa-vacancies',
        enabled: false,
      },
      {
        key: 'namc-vacancies',
        enabled: false,
      },
    ],
  }, now);
  type StoredSource = typeof opportunitySources.$inferInsert;
  const managedUrl = 'https://www.nda.gov.za/index.php/vacancies';
  const unmanagedUrl = 'https://www.namc.co.za/careers/advertised-vacancies/';
  const originalManaged: StoredSource = {
    name: 'Old deployment-managed name',
    baseUrl: managedUrl,
    sourceType: 'html',
    enabled: true,
    accessApproved: true,
    deploymentManaged: true,
    accessNotes: null,
    pollIntervalMinutes: 720,
  };
  const originalUnmanaged: StoredSource = {
    name: 'Pre-existing unmanaged source',
    baseUrl: unmanagedUrl,
    sourceType: 'html',
    enabled: false,
    accessApproved: false,
    deploymentManaged: false,
    accessNotes: 'deployment-discovery-config:v1\n{"permission":null}',
  };
  const rows = new Map([
    [managedUrl, originalManaged],
    [unmanagedUrl, originalUnmanaged],
  ]);
  let transactionRolledBack = false;

  await assert.rejects(
    applyDeploymentDiscoverySourceConfigTransaction(configured, async (operation) => {
      const transactionRows = new Map(rows);
      const store: DeploymentDiscoverySourceStore = {
        async upsert(source) {
          const current = transactionRows.get(source.baseUrl!);
          if (current && current.deploymentManaged !== true) return false;
          transactionRows.set(source.baseUrl!, { ...source });
          return true;
        },
        async disableMissing(configuredUrls) {
          for (const [url, source] of transactionRows) {
            if (source.deploymentManaged && !configuredUrls.includes(url)) {
              transactionRows.set(url, {
                ...source,
                enabled: false,
                accessApproved: false,
              });
            }
          }
        },
      };
      try {
        const result = await operation(store);
        rows.clear();
        for (const [url, source] of transactionRows) rows.set(url, source);
        return result;
      } catch (error) {
        transactionRolledBack = true;
        throw error;
      }
    }),
    /conflicts with a source row not owned by deployment configuration/,
  );

  assert.equal(transactionRolledBack, true);
  assert.deepEqual(rows.get(managedUrl), originalManaged);
  assert.deepEqual(rows.get(unmanagedUrl), originalUnmanaged);
});

test('expired or future-dated permission reviews are rejected', () => {
  assert.throws(
    () => parseDeploymentDiscoveryConfig({
      version: 1,
      sources: [{
        key: 'doa-vacancies',
        enabled: true,
        permission: { ...validPermission, expiresAt: '2026-11-09T11:59:59.000Z' },
      }],
    }, now),
    /configuration is invalid/,
  );
  assert.throws(
    () => parseDeploymentDiscoveryConfig({
      version: 1,
      sources: [{
        key: 'doa-vacancies',
        enabled: true,
        permission: { ...validPermission, reviewedAt: '2026-11-09T12:00:01.000Z' },
      }],
    }, now),
    /configuration is invalid/,
  );
});

test('unknown sources, duplicate keys, and deployment-supplied URLs are rejected', () => {
  assert.throws(
    () => parseDeploymentDiscoveryConfig({
      version: 1,
      sources: [{ key: 'unreviewed-source' }],
    }, now),
    /configuration is invalid/,
  );
  assert.throws(
    () => parseDeploymentDiscoveryConfig({
      version: 1,
      sources: [{ key: 'doa-vacancies' }, { key: 'doa-vacancies' }],
    }, now),
    /configuration is invalid/,
  );
  assert.throws(
    () => parseDeploymentDiscoveryConfig({
      version: 1,
      sources: [{ key: 'doa-vacancies', baseUrl: 'https://example.org' }],
    }, now),
    /configuration is invalid/,
  );
});

test('poll intervals outside the supported bounds are rejected', () => {
  assert.throws(
    () => parseDeploymentDiscoveryConfig({
      version: 1,
      sources: [{ key: 'doa-vacancies', pollIntervalMinutes: 30 }],
    }, now),
    /configuration is invalid/,
  );
});
