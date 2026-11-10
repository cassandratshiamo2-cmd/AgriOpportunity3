import { z } from 'zod';
import { getHtmlDiscoverySource } from './html-discovery-sources.js';

export const discoveryCategories = [
  'Bursary',
  'Internship',
  'Learnership',
  'Graduate placement',
  'Programme',
  'Job',
] as const;

const secureUrl = z.string().trim().url().refine((value) => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}, 'URL must use HTTPS.');

export function isHttpsUrl(value: string): boolean {
  return secureUrl.safeParse(value).success;
}

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function canonicalizeUrl(value: string): string {
  const url = new URL(value);
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  for (const key of [...url.searchParams.keys()]) {
    if (
      key.toLowerCase().startsWith('utm_') ||
      ['fbclid', 'gclid', 'mc_cid', 'mc_eid'].includes(key.toLowerCase())
    ) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
}

export function isValidIsoDate(value: string): boolean {
  if (!datePattern.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isExpiredIsoDate(value: string, today = new Date()): boolean {
  if (!isValidIsoDate(value)) return true;
  return value < today.toISOString().slice(0, 10);
}

export const discoverySourceInputSchema = z.object({
  name: z.string().trim().min(2).max(200),
  publisherName: z.string().trim().min(2).max(200).nullable().optional(),
  baseUrl: secureUrl,
  sourceType: z.enum(['api', 'rss', 'html', 'manual']),
  enabled: z.boolean().optional(),
  paused: z.boolean().optional(),
  accessApproved: z.boolean().optional(),
  termsUrl: secureUrl.nullable().optional(),
  permissionExpiresAt: z.string().datetime({ offset: true })
    .transform((value) => new Date(value))
    .nullable()
    .optional(),
  permissionScope: z.array(z.enum([
    'collection',
    'republication',
    'attribution',
    'polling',
  ])).optional(),
  accessNotes: z.string().trim().max(4000).nullable().optional(),
  pollIntervalMinutes: z.number().int().min(60).max(10080).optional(),
}).strict().superRefine((source, context) => {
  if (source.sourceType === 'html' && !getHtmlDiscoverySource(source.baseUrl)) {
    context.addIssue({
      code: 'custom',
      path: ['baseUrl'],
      message: 'HTML sources must use a configured official source page.',
    });
  }
  if (
    source.accessApproved === true &&
    (!source.termsUrl ||
      !source.accessNotes?.trim() ||
      !source.publisherName?.trim() ||
      !source.permissionScope?.includes('collection') ||
      !source.permissionScope.includes('republication') ||
      !source.permissionScope.includes('attribution') ||
      !source.permissionScope.includes('polling'))
  ) {
    context.addIssue({
      code: 'custom',
      path: ['termsUrl'],
      message: 'Approved sources require HTTPS permission evidence and review notes.',
    });
  }
});

export const discoveryCandidateEditSchema = z.object({
  title: z.string().trim().min(3).max(250).nullable().optional(),
  description: z.string().trim().min(10).nullable().optional(),
  category: z.enum(discoveryCategories).nullable().optional(),
  organisation: z.string().trim().min(2).max(200).nullable().optional(),
  location: z.string().trim().min(2).max(200).nullable().optional(),
  requirements: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  educationRequirements: z.array(z.string().trim().min(1).max(250)).max(30).optional(),
  eligibilityRequirements: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  skillsRequirements: z.array(z.string().trim().min(1).max(150)).max(50).optional(),
  openingDate: z.string().refine(isValidIsoDate, 'Opening date must be a valid YYYY-MM-DD date.')
    .nullable().optional(),
  closingDate: z.string().refine(isValidIsoDate, 'Closing date must be a valid YYYY-MM-DD date.')
    .nullable().optional(),
  fundingBenefits: z.string().trim().max(4000).nullable().optional(),
  applicationInstructions: z.string().trim().max(4000).nullable().optional(),
  officialApplicationUrl: secureUrl.nullable().optional(),
  reviewNotes: z.string().trim().max(4000).nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export type CandidateForApproval = {
  title: string | null;
  description: string | null;
  category: string | null;
  organisation: string | null;
  location: string | null;
  closingDate: string | null;
  officialApplicationUrl: string | null;
  sourceUrl: string;
  advertUrl?: string | null;
};

export function validateCandidateForApproval(
  candidate: CandidateForApproval,
  today = new Date(),
): string[] {
  const errors: string[] = [];
  if (!candidate.title || candidate.title.trim().length < 3) errors.push('A valid title is required.');
  if (!candidate.description || candidate.description.trim().length < 10) {
    errors.push('A verified description is required.');
  }
  if (!discoveryCategories.includes(candidate.category as (typeof discoveryCategories)[number])) {
    errors.push('A supported opportunity category is required.');
  }
  if (!candidate.organisation || candidate.organisation.trim().length < 2) {
    errors.push('A verified organisation is required.');
  }
  if (!candidate.location || candidate.location.trim().length < 2) {
    errors.push('A verified location is required.');
  }
  if (!candidate.closingDate || !isValidIsoDate(candidate.closingDate)) {
    errors.push('A valid closing date is required.');
  } else if (isExpiredIsoDate(candidate.closingDate, today)) {
    errors.push('Expired opportunities cannot be approved.');
  }
  if (!candidate.officialApplicationUrl ||
      !secureUrl.safeParse(candidate.officialApplicationUrl).success) {
    errors.push('A valid HTTPS application URL is required.');
  }
  if (!secureUrl.safeParse(candidate.sourceUrl).success) {
    errors.push('A valid HTTPS source URL is required.');
  }
  if (!candidate.advertUrl || !secureUrl.safeParse(candidate.advertUrl).success) {
    errors.push('A valid HTTPS advert URL is required.');
  }
  return errors;
}
