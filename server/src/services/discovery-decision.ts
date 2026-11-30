import { isIP } from 'node:net';

import type { opportunityDiscoveryCandidates } from '../db/schema/index.js';
import {
  assessDiscoveryPermission,
  isContentWithinDiscoveryPermission,
} from './discovery-permission.js';
import { discoveryCategories, isHttpsUrl, isValidIsoDate } from './discovery-validation.js';

type Candidate = typeof opportunityDiscoveryCandidates.$inferSelect;

export type AutomaticDiscoverySource = {
  id: string;
  name: string;
  publisherName: string | null;
  baseUrl: string;
  sourceType: string;
  enabled: boolean;
  paused: boolean;
  accessApproved: boolean;
  termsUrl: string | null;
  permissionExpiresAt: Date | null;
  permissionScope: string[];
  accessNotes: string | null;
};

export type DiscoveryDecision = {
  candidateId: string;
  sourceIdentity: {
    id: string;
    name: string;
    publisher: string | null;
    url: string;
  };
  outcome: 'publish' | 'hold' | 'reject';
  reasonCodes: string[];
  validationResults: Array<{
    code: string;
    passed: boolean;
    message: string;
  }>;
  decidedAt: Date;
};

const validCategories = new Set<string>(discoveryCategories);

function isSafeHttpsUrl(value: string | null | undefined): boolean {
  if (!value || !isHttpsUrl(value)) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (
      url.hostname === 'localhost' ||
      url.hostname.endsWith('.localhost') ||
      url.hostname.endsWith('.local') ||
      url.hostname.endsWith('.invalid') ||
      isIP(url.hostname) !== 0
    ) return false;
    return true;
  } catch {
    return false;
  }
}

function dateHasPassed(value: string, now: Date): boolean {
  return value <= now.toISOString().slice(0, 10);
}

function requirementsAreUncertain(candidate: Candidate): boolean {
  const requirements = [
    ...candidate.requirements,
    ...candidate.educationRequirements,
    ...candidate.eligibilityRequirements,
  ];
  if (requirements.length === 0) return true;
  return requirements.some((requirement) =>
    /\b(subject to confirmation|may be required|requirements? may vary|details? to be confirmed|eligibility unclear|conditions may apply)\b/i
      .test(requirement),
  );
}

function applicationInstructionsAreClear(candidate: Candidate): boolean {
  return Boolean(candidate.applicationInstructions?.trim() &&
    candidate.applicationInstructions.trim().length >= 12);
}

function categoryIsReliable(candidate: Candidate): boolean {
  if (!candidate.category || !validCategories.has(candidate.category)) return false;
  const text = `${candidate.title ?? ''} ${candidate.description ?? ''}`;
  const pattern: Record<string, RegExp> = {
    Bursary: /\bbursar(?:y|ies)\b/i,
    Internship: /\binternship\b/i,
    Learnership: /\blearnership\b/i,
    'Graduate placement': /\bgraduate\b|\bplacement\b/i,
    Programme: /\bprogramme\b|\bprogram\b/i,
    Job: /\bjob\b|\bvacanc(?:y|ies)\b|\bposition\b/i,
  };
  return pattern[candidate.category]?.test(text) === true;
}

export function decideAutomaticPublication(
  candidate: Candidate,
  source: AutomaticDiscoverySource | null,
  options: {
    duplicate?: 'none' | 'possible' | 'exact';
    now?: Date;
  } = {},
): DiscoveryDecision {
  const now = options.now ?? new Date();
  const reasonCodes: string[] = [];
  const validationResults: DiscoveryDecision['validationResults'] = [];
  let outcome: DiscoveryDecision['outcome'] = 'publish';

  const add = (
    code: string,
    passed: boolean,
    message: string,
    failureOutcome: 'hold' | 'reject',
  ) => {
    validationResults.push({ code, passed, message });
    if (!passed) {
      reasonCodes.push(code);
      if (failureOutcome === 'reject') outcome = 'reject';
      else if (outcome !== 'reject') outcome = 'hold';
    }
  };

  add('SOURCE_EXISTS', Boolean(source), 'A registered discovery source is required.', 'reject');
  if (!source) {
    return {
      candidateId: candidate.id,
      sourceIdentity: { id: candidate.sourceId, name: '', publisher: null, url: candidate.sourceUrl },
      outcome: 'reject',
      reasonCodes,
      validationResults,
      decidedAt: now,
    };
  }

  add(
    'SOURCE_WITHDRAWN',
    !candidate.sourceWithdrawn,
    'The source explicitly marked this advert as withdrawn or closed.',
    'reject',
  );
  add(
    'SOURCE_ENABLED',
    source.enabled && !source.paused,
    'The discovery source must be explicitly enabled.',
    'reject',
  );
  const permission = assessDiscoveryPermission(source, now);
  add(
    permission.reasonCode ?? 'SOURCE_PERMISSION',
    permission.allowed,
    permission.reason ??
      'Source permission must be valid, current, and cover every required action.',
    'reject',
  );
  add(
    'PERMITTED_CONTENT',
    isContentWithinDiscoveryPermission(permission, candidate.category),
    'Current source permission does not cover this opportunity content.',
    'reject',
  );
  add(
    'PUBLISHER_IDENTIFIED',
    Boolean(source.publisherName?.trim() && candidate.organisation?.trim()),
    'Both the source publisher and opportunity organisation must be identifiable.',
    'hold',
  );
  add(
    'SOURCE_URL_SAFE',
    isSafeHttpsUrl(source.baseUrl) && isSafeHttpsUrl(candidate.sourceUrl),
    'Source URLs must be safe HTTPS URLs.',
    'reject',
  );
  let sameSourceHost = false;
  try {
    sameSourceHost = new URL(source.baseUrl).hostname.toLowerCase() ===
      new URL(candidate.sourceUrl).hostname.toLowerCase();
  } catch {
    sameSourceHost = false;
  }
  add(
    'SOURCE_URL_MATCH',
    sameSourceHost,
    'The candidate source URL must belong to the configured source host.',
    'reject',
  );
  add(
    'ADVERT_URL_SAFE',
    isSafeHttpsUrl(candidate.advertUrl),
    'A safe original advert URL must be retained.',
    candidate.advertUrl ? 'reject' : 'hold',
  );
  add(
    'TITLE_PRESENT',
    Boolean(candidate.title?.trim() && candidate.title.trim().length >= 3),
    'A clear opportunity title is required.',
    'hold',
  );
  add(
    'ORGANISATION_PRESENT',
    Boolean(candidate.organisation?.trim() && candidate.organisation.trim().length >= 2),
    'A clear opportunity organisation is required.',
    'hold',
  );
  add(
    'LOCATION_PRESENT',
    Boolean(candidate.location?.trim()),
    'A clear opportunity location is required by the published opportunity schema.',
    'hold',
  );
  add(
    'CATEGORY_RELIABLE',
    categoryIsReliable(candidate),
    'A supported category must agree with the advert wording.',
    'hold',
  );
  add(
    'DESCRIPTION_PRESENT',
    Boolean(candidate.description?.trim() && candidate.description.trim().length >= 30),
    'A meaningful opportunity description is required.',
    'hold',
  );
  add(
    'REQUIREMENTS_CLEAR',
    !requirementsAreUncertain(candidate),
    'Qualification or application requirements must be present and sufficiently clear.',
    'hold',
  );
  const validClosingDate = Boolean(
    candidate.closingDate && isValidIsoDate(candidate.closingDate),
  );
  add(
    'CLOSING_DATE_VALID',
    validClosingDate,
    'A valid closing date is required by the current opportunity schema.',
    candidate.closingDate ? 'reject' : 'hold',
  );
  if (candidate.closingDate && validClosingDate) {
    add(
      'CLOSING_DATE_FUTURE',
      !dateHasPassed(candidate.closingDate, now),
      'Expired opportunities must not be published.',
      'reject',
    );
  }
  add(
    'APPLICATION_URL_SAFE',
    isSafeHttpsUrl(candidate.officialApplicationUrl),
    'A safe HTTPS application destination is required.',
    candidate.officialApplicationUrl ? 'reject' : 'hold',
  );
  let applicationHostMatches = false;
  try {
    applicationHostMatches = Boolean(candidate.officialApplicationUrl) &&
      new URL(candidate.officialApplicationUrl!).hostname.toLowerCase() ===
        new URL(source.baseUrl).hostname.toLowerCase();
  } catch {
    applicationHostMatches = false;
  }
  add(
    'APPLICATION_DESTINATION_REVIEW',
    applicationHostMatches,
    'An external application destination needs additional verification.',
    'hold',
  );
  add(
    'APPLICATION_INSTRUCTIONS_CLEAR',
    applicationInstructionsAreClear(candidate),
    'Clear application instructions are required.',
    'hold',
  );
  const duplicate = options.duplicate ?? 'none';
  if (duplicate === 'exact') {
    add(
      'DUPLICATE_CHECK',
      false,
      'An exact duplicate listing already exists.',
      'reject',
    );
  } else if (duplicate === 'possible') {
    add(
      'POSSIBLE_DUPLICATE',
      false,
      'A possible duplicate requires resolution.',
      'hold',
    );
  } else {
    validationResults.push({
      code: 'DUPLICATE_CHECK',
      passed: true,
      message: 'No duplicate listing was found.',
    });
  }

  return {
    candidateId: candidate.id,
    sourceIdentity: {
      id: source.id,
      name: source.name,
      publisher: source.publisherName,
      url: source.baseUrl,
    },
    outcome,
    reasonCodes,
    validationResults,
    decidedAt: now,
  };
}
