import { readFileSync } from 'node:fs';
import { z } from 'zod';

import { env } from '../config/env.js';
import {
  htmlDiscoverySources,
  type HtmlDiscoverySourceConfig,
  type HtmlDiscoverySourceKey,
} from './html-discovery-sources.js';
import { discoveryCategories } from './discovery-validation.js';
import { requiredDiscoveryPermissionScope } from './discovery-permission.js';

const sourceKeySchema = z.string().refine(
  (value): value is HtmlDiscoverySourceKey =>
    htmlDiscoverySources.some((source) => source.key === value),
);
const permissionSchema = z.object({
  basis: z.enum(['written_permission', 'open_license']),
  scope: z.array(z.enum(requiredDiscoveryPermissionScope))
    .length(requiredDiscoveryPermissionScope.length),
  permittedContent: z.array(z.enum(discoveryCategories))
    .min(1)
    .max(discoveryCategories.length),
  evidenceUrl: z.string().url().refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch {
      return false;
    }
  }),
  reviewedBy: z.string().trim().min(2).max(200),
  reviewedAt: z.string().datetime({ offset: true }),
  validFrom: z.string().datetime({ offset: true }),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
}).strict().superRefine((permission, context) => {
  if (new Set(permission.scope).size !== requiredDiscoveryPermissionScope.length) {
    context.addIssue({
      code: 'custom',
      path: ['scope'],
      message: 'Permission must separately include access, extraction, storage, republication, attribution, and polling.',
    });
  }
});

const sourceSchema = z.object({
  key: sourceKeySchema,
  enabled: z.boolean().default(false),
  pollIntervalMinutes: z.number().int().min(60).max(10_080).default(720),
  permission: permissionSchema.optional(),
}).strict().superRefine((source, context) => {
  if (source.enabled && !source.permission) {
    context.addIssue({
      code: 'custom',
      path: ['permission'],
      message: 'An enabled source requires documented access and reuse permission.',
    });
  }
});

const feedSourceSchema = z.object({
  key: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,79}$/),
  sourceType: z.enum(['api', 'rss']),
  name: z.string().trim().min(2).max(200),
  baseUrl: z.string().url().refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password &&
        (!url.port || url.port === '443');
    } catch {
      return false;
    }
  }),
  organisation: z.string().trim().min(2).max(200).optional(),
  enabled: z.boolean().default(false),
  pollIntervalMinutes: z.number().int().min(60).max(10_080).default(720),
  permission: permissionSchema.optional(),
}).strict().superRefine((source, context) => {
  if (source.enabled && !source.permission) {
    context.addIssue({
      code: 'custom',
      path: ['permission'],
      message: 'An enabled source requires documented access and reuse permission.',
    });
  }
  if (source.enabled && !source.organisation) {
    context.addIssue({
      code: 'custom',
      path: ['organisation'],
      message: 'An enabled feed source must identify its publisher.',
    });
  }
});

const deploymentConfigSchema = z.object({
  version: z.literal(1),
  sources: z.array(sourceSchema).max(htmlDiscoverySources.length),
  feedSources: z.array(feedSourceSchema).max(100).default([]),
}).strict().superRefine((config, context) => {
  const keys = new Set<string>();
  config.sources.forEach((source, index) => {
    if (keys.has(source.key)) {
      context.addIssue({
        code: 'custom',
        path: ['sources', index, 'key'],
        message: 'A source key may appear only once.',
      });
    }
    keys.add(source.key);
  });
  config.feedSources.forEach((source, index) => {
    if (keys.has(source.key)) {
      context.addIssue({
        code: 'custom',
        path: ['feedSources', index, 'key'],
        message: 'A source key may appear only once.',
      });
    }
    keys.add(source.key);
  });
});

type ConfiguredSource = {
  key: string;
  name: string;
  baseUrl: string;
  sourceType: 'html' | 'api' | 'rss';
  organisation?: string;
  publisherName?: string;
};

export type DeploymentDiscoverySource = {
  source: ConfiguredSource;
  enabled: boolean;
  pollIntervalMinutes: number;
  permission?: z.infer<typeof permissionSchema>;
};

export function getEnabledDeploymentSourceUrls(
  configuredSources: DeploymentDiscoverySource[],
): string[] {
  return configuredSources
    .filter((configured) => configured.enabled && configured.permission)
    .map(({ source }) => source.baseUrl);
}

export function parseDeploymentDiscoveryConfig(
  value: unknown,
  now = new Date(),
): DeploymentDiscoverySource[] {
  const parsed = deploymentConfigSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error('Opportunity discovery deployment configuration is invalid.');
  }
  const invalidPermissionDate = [...parsed.data.sources, ...parsed.data.feedSources].some(({ permission }) =>
    permission !== undefined &&
    (Date.parse(permission.reviewedAt) > now.getTime() ||
      Date.parse(permission.validFrom) > now.getTime() ||
      (permission.expiresAt !== undefined &&
        permission.expiresAt !== null &&
        Date.parse(permission.validFrom) >= Date.parse(permission.expiresAt)) ||
      Boolean(permission.expiresAt && Date.parse(permission.expiresAt) <= now.getTime())),
  );
  if (invalidPermissionDate) {
    throw new Error('Opportunity discovery deployment configuration is invalid.');
  }

  const htmlSources = parsed.data.sources.map((configured) => {
    const source = htmlDiscoverySources.find(({ key }) => key === configured.key);
    if (!source) {
      throw new Error('Configured opportunity discovery source is not allowlisted.');
    }
    return {
      source: {
        key: source.key,
        name: source.name,
        baseUrl: source.pageUrl,
        sourceType: 'html' as const,
        organisation: source.organisation,
        publisherName: source.organisation,
      },
      enabled: configured.enabled,
      pollIntervalMinutes: configured.pollIntervalMinutes,
      ...(configured.permission ? { permission: configured.permission } : {}),
    };
  });
  const feedSources = parsed.data.feedSources.map((source) => ({
    source: {
      key: source.key,
      name: source.name,
      baseUrl: source.baseUrl,
      sourceType: source.sourceType,
      ...(source.organisation ? {
        organisation: source.organisation,
        publisherName: source.organisation,
      } : {}),
    },
    enabled: source.enabled,
    pollIntervalMinutes: source.pollIntervalMinutes,
    ...(source.permission ? { permission: source.permission } : {}),
  }));
  return [...htmlSources, ...feedSources];
}

export function loadDeploymentDiscoveryConfig(
  configPath = env.opportunityDiscoveryConfigPath,
): DeploymentDiscoverySource[] {
  if (!configPath) return [];
  let contents: string;
  try {
    contents = readFileSync(configPath, 'utf8');
  } catch {
    throw new Error('Unable to read opportunity discovery deployment configuration.');
  }
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch {
    throw new Error('Opportunity discovery deployment configuration is not valid JSON.');
  }
  return parseDeploymentDiscoveryConfig(value);
}
