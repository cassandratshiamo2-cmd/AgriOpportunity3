import type {
  opportunityDiscoveryCandidates,
  opportunitySources,
} from '../db/schema/index.js';
import {
  assessDiscoveryPermission,
  isContentWithinDiscoveryPermission,
} from './discovery-permission.js';
import { getHtmlDiscoverySource, isAllowlistedAdvertUrl } from './html-discovery-sources.js';
import {
  discoveryCategories,
  isExpiredIsoDate,
  isHttpsUrl,
  isValidIsoDate,
} from './discovery-validation.js';

type Candidate = typeof opportunityDiscoveryCandidates.$inferSelect;
type Source = Pick<
  typeof opportunitySources.$inferSelect,
  | 'name'
  | 'baseUrl'
  | 'sourceType'
  | 'enabled'
  | 'paused'
  | 'accessApproved'
  | 'termsUrl'
  | 'permissionExpiresAt'
  | 'permissionScope'
  | 'accessNotes'
>;

export function getAutomaticPublicationErrors(
  candidate: Candidate,
  source: Source,
  today = new Date(),
): string[] {
  const errors: string[] = [];

  const permission = assessDiscoveryPermission(source, today);
  if (!permission.allowed) errors.push(permission.reason ?? 'Current source permission is invalid.');
  if (!isContentWithinDiscoveryPermission(permission, candidate.category)) {
    errors.push('Current source permission does not cover this opportunity content.');
  }
  if (source.sourceType !== 'html' || !getHtmlDiscoverySource(source.baseUrl)) {
    errors.push('Source must use a supported official HTML adapter.');
  }
  if (candidate.sourceUrl !== getHtmlDiscoverySource(source.baseUrl)?.pageUrl) {
    errors.push('Candidate must retain its configured official source page.');
  }
  if (!candidate.advertUrl ||
      !isAllowlistedAdvertUrl(source.baseUrl, candidate.advertUrl)) {
    errors.push('Candidate must retain an allowlisted official advert document.');
  }
  if (!candidate.title || candidate.title.trim().length < 3) {
    errors.push('A verified title is required.');
  }
  if (!candidate.description || candidate.description.trim().length < 10) {
    errors.push('A verified description is required.');
  }
  if (!discoveryCategories.includes(
    candidate.category as (typeof discoveryCategories)[number],
  )) {
    errors.push('A supported opportunity category is required.');
  }
  if (!candidate.organisation || candidate.organisation.trim().length < 2) {
    errors.push('A verified organisation is required.');
  }
  if (!candidate.location || candidate.location.trim().length < 2) {
    errors.push('A verified location is required.');
  }
  if (
    candidate.requirements.length === 0 &&
    candidate.educationRequirements.length === 0 &&
    candidate.eligibilityRequirements.length === 0
  ) {
    errors.push('Verified qualification or application requirements are required.');
  }
  if (!candidate.closingDate || !isValidIsoDate(candidate.closingDate)) {
    errors.push('A valid closing date is required.');
  } else if (isExpiredIsoDate(candidate.closingDate, today)) {
    errors.push('Expired opportunities cannot be published.');
  } else if (candidate.closingDate <= today.toISOString().slice(0, 10)) {
    errors.push('Closing date must be in the future.');
  }
  if (!candidate.officialApplicationUrl ||
      !isHttpsUrl(candidate.officialApplicationUrl)) {
    errors.push('A verified HTTPS application URL is required.');
  }
  return errors;
}
