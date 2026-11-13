import { and, eq, notInArray } from 'drizzle-orm';

import { getDatabase } from '../db/client.js';
import { opportunitySources } from '../db/schema/index.js';
import {
  getEnabledDeploymentSourceUrls,
  loadDeploymentDiscoveryConfig,
  type DeploymentDiscoverySource,
} from './discovery-source-config.js';
import { serializeDiscoveryPermissionNotes } from './discovery-permission.js';

type SourceRow = typeof opportunitySources.$inferInsert;

export type DeploymentDiscoverySourceStore = {
  upsert(source: SourceRow): Promise<boolean>;
  disableMissing(configuredUrls: string[]): Promise<void>;
};

export type DeploymentDiscoverySourceTransaction = (
  operation: (store: DeploymentDiscoverySourceStore) => Promise<string[]>,
) => Promise<string[]>;

function getDeploymentOwnershipNotes(source: DeploymentDiscoverySource): string | null {
  if (!source.permission) return null;
  return serializeDiscoveryPermissionNotes({
    basis: source.permission.basis,
    validFrom: source.permission.validFrom,
    reviewedBy: source.permission.reviewedBy,
    reviewedAt: source.permission.reviewedAt,
    permittedContent: source.permission.permittedContent,
  });
}

export async function applyDeploymentDiscoverySourceConfig(
  configuredSources: DeploymentDiscoverySource[],
  store: DeploymentDiscoverySourceStore,
): Promise<string[]> {
  for (const configured of configuredSources) {
    const permission = configured.permission;
    const source = configured.source;
    const upserted = await store.upsert({
      name: source.name,
      baseUrl: source.baseUrl,
      sourceType: source.sourceType,
      publisherName: source.publisherName ?? source.name,
      permissionScope: permission?.scope ?? [],
      enabled: configured.enabled,
      accessApproved: Boolean(permission),
      deploymentManaged: true,
      termsUrl: permission?.evidenceUrl ?? null,
      permissionExpiresAt: permission?.expiresAt ? new Date(permission.expiresAt) : null,
      accessNotes: getDeploymentOwnershipNotes(configured),
      pollIntervalMinutes: configured.pollIntervalMinutes,
      createdBy: null,
    });
    if (!upserted) {
      throw new Error(
        `Configured discovery source "${source.key}" conflicts with a source row not owned by deployment configuration.`,
      );
    }
  }
  await store.disableMissing(configuredSources.map(({ source }) => source.baseUrl));
  return getEnabledDeploymentSourceUrls(configuredSources);
}

export function applyDeploymentDiscoverySourceConfigTransaction(
  configuredSources: DeploymentDiscoverySource[],
  transaction: DeploymentDiscoverySourceTransaction,
): Promise<string[]> {
  return transaction((store) =>
    applyDeploymentDiscoverySourceConfig(configuredSources, store),
  );
}

export async function synchronizeDeploymentDiscoverySources(
  suppliedSources?: DeploymentDiscoverySource[],
): Promise<string[]> {
  const database = getDatabase();
  let configuredSources: DeploymentDiscoverySource[];
  try {
    configuredSources = suppliedSources ?? loadDeploymentDiscoveryConfig();
  } catch (error) {
    await database
      .update(opportunitySources)
      .set({ enabled: false, accessApproved: false, updatedAt: new Date() })
      .where(eq(opportunitySources.deploymentManaged, true));
    throw error;
  }

  return applyDeploymentDiscoverySourceConfigTransaction(
    configuredSources,
    (operation) => database.transaction((transaction) =>
      operation({
        upsert: (source) =>
          transaction
            .insert(opportunitySources)
            .values(source)
            .onConflictDoUpdate({
              target: opportunitySources.baseUrl,
              setWhere: eq(opportunitySources.deploymentManaged, true),
              set: {
                name: source.name,
                sourceType: source.sourceType,
                publisherName: source.publisherName ?? source.name,
                permissionScope: source.permissionScope ?? [],
                enabled: source.enabled,
                accessApproved: source.accessApproved,
                deploymentManaged: true,
                termsUrl: source.termsUrl,
                permissionExpiresAt: source.permissionExpiresAt,
                accessNotes: source.accessNotes,
                pollIntervalMinutes: source.pollIntervalMinutes,
                updatedAt: new Date(),
              },
            })
            .returning({ id: opportunitySources.id })
            .then((rows) => rows.length > 0),
        disableMissing: async (configuredUrls) => {
          await transaction
            .update(opportunitySources)
            .set({ enabled: false, accessApproved: false, updatedAt: new Date() })
            .where(and(
              eq(opportunitySources.deploymentManaged, true),
              ...(configuredUrls.length > 0
                ? [notInArray(opportunitySources.baseUrl, configuredUrls)]
                : []),
            ));
        },
      }),
    ),
  );
}

function isMissingDeploymentManagedColumn(error: unknown): boolean {
  const visited = new Set<object>();
  let current: unknown = error;
  while (typeof current === 'object' && current !== null && !visited.has(current)) {
    visited.add(current);
    const candidate = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (
      candidate.code === '42703' &&
      typeof candidate.message === 'string' &&
      /opportunity_sources\.deployment_managed/i.test(candidate.message) &&
      /does not exist/i.test(candidate.message)
    ) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}

export async function synchronizeDeploymentDiscoverySourcesSafely(
  synchronize: () => Promise<string[]> = () => synchronizeDeploymentDiscoverySources(),
  warn: (message: string) => void = (message) => console.warn(message),
): Promise<{ sourceUrls: string[]; ownershipColumnAvailable: boolean }> {
  try {
    return {
      sourceUrls: await synchronize(),
      ownershipColumnAvailable: true,
    };
  } catch (error) {
    if (!isMissingDeploymentManagedColumn(error)) throw error;
    warn(
      'Deployment discovery-source bootstrap skipped: opportunity_sources.deployment_managed is missing. Apply migration 0006 separately before enabling deployment-managed discovery sources.',
    );
    return { sourceUrls: [], ownershipColumnAvailable: false };
  }
}
