import {
  isExpiredIsoDate,
  isHttpsUrl,
  isValidIsoDate,
  validateCandidateForApproval,
} from './discovery-validation.js';

export type DemoAssessmentCandidate = {
  title: string | null;
  description: string | null;
  category: string | null;
  organisation: string | null;
  location: string | null;
  requirements: string[];
  educationRequirements: string[];
  eligibilityRequirements: string[];
  skillsRequirements: string[];
  closingDate: string | null;
  officialApplicationUrl: string | null;
  sourceUrl: string;
  advertUrl: string | null;
};

export type DemoOpportunityAssessment = {
  label: 'Demo AI Assessment — simulated';
  status: 'needs_attention' | 'ready_for_human_review';
  findings: string[];
  warnings: string[];
  missingFields: string[];
  duplicateIndicators: string[];
  confidence: number;
  recommendation: 'needs_attention' | 'ready_for_human_review';
  disclaimer: string;
};

const requiredFields: Array<[keyof DemoAssessmentCandidate, string]> = [
  ['title', 'title'],
  ['description', 'description'],
  ['category', 'category'],
  ['organisation', 'organisation'],
  ['location', 'location'],
  ['closingDate', 'closing date'],
  ['officialApplicationUrl', 'application URL'],
  ['advertUrl', 'original advert URL'],
];

export function assessOpportunityCandidate(
  candidate: DemoAssessmentCandidate,
  duplicateIndicators: string[] = [],
  now = new Date(),
): DemoOpportunityAssessment {
  const missingFields = requiredFields
    .filter(([field]) => {
      const value = candidate[field];
      return typeof value !== 'string' || value.trim().length === 0;
    })
    .map(([, label]) => label);
  if (
    candidate.requirements.length === 0 &&
    candidate.educationRequirements.length === 0 &&
    candidate.eligibilityRequirements.length === 0
  ) {
    missingFields.push('eligibility or qualification requirements');
  }

  const findings = validateCandidateForApproval(candidate, now);
  const warnings: string[] = [];

  if (candidate.closingDate && !isValidIsoDate(candidate.closingDate)) {
    warnings.push('Closing date is not a valid calendar date.');
  } else if (candidate.closingDate && isExpiredIsoDate(candidate.closingDate, now)) {
    warnings.push('Closing date has passed.');
  }
  if (candidate.officialApplicationUrl && !isHttpsUrl(candidate.officialApplicationUrl)) {
    warnings.push('Application link is not a valid HTTPS URL.');
  }
  if (candidate.officialApplicationUrl) {
    try {
      const url = new URL(candidate.officialApplicationUrl);
      if (url.username || url.password) warnings.push('Application URL contains embedded credentials.');
      if (url.hostname !== new URL(candidate.sourceUrl).hostname) {
        warnings.push('Application link uses a different host; reviewer should confirm it is official.');
      }
    } catch {
      warnings.push('Application link could not be safely analysed.');
    }
  }
  if (candidate.title && candidate.description) {
    const categoryText = `${candidate.title} ${candidate.description}`.toLowerCase();
    const categoryTerms: Record<string, RegExp> = {
      Bursary: /\bbursar(?:y|ies)\b/,
      Internship: /\binternship\b/,
      Learnership: /\blearnership\b/,
      'Graduate placement': /\bgraduate\b|\bplacement\b/,
      Programme: /\bprogramme\b|\bprogram\b/,
      Job: /\bjob\b|\bvacanc(?:y|ies)\b|\bposition\b/,
    };
    const pattern = candidate.category ? categoryTerms[candidate.category] : undefined;
    if (pattern && !pattern.test(categoryText)) {
      warnings.push('Advert wording may not align with the extracted category.');
    }
  }
  if (duplicateIndicators.length > 0) {
    warnings.push('A possible duplicate exists and must be resolved by a reviewer.');
  }

  const findingSet = new Set(findings);
  const complete = missingFields.length === 0 &&
    findings.length === 0 &&
    duplicateIndicators.length === 0;
  const confidence = Math.max(
    0,
    Math.min(
      100,
      100 - missingFields.length * 12 - findings.length * 10 -
        warnings.length * 7 - duplicateIndicators.length * 15,
    ),
  );
  const recommendation = complete ? 'ready_for_human_review' : 'needs_attention';

  return {
    label: 'Demo AI Assessment — simulated',
    status: recommendation,
    findings: [...findingSet],
    warnings,
    missingFields: [...new Set(missingFields)],
    duplicateIndicators,
    confidence,
    recommendation,
    disclaimer: 'Rule-based demonstration only. This assessment does not verify an organisation, source permission, or opportunity authenticity.',
  };
}
