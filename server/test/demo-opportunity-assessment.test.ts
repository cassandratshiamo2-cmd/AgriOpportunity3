import assert from 'node:assert/strict';
import test from 'node:test';

import type { DemoAssessmentCandidate } from '../src/services/demo-opportunity-assessment.js';
import { assessOpportunityCandidate } from '../src/services/demo-opportunity-assessment.js';

const candidate: DemoAssessmentCandidate = {
  title: 'Agricultural Internship',
  description: 'A practical internship for agricultural diploma graduates.',
  category: 'Internship',
  organisation: 'National Agricultural Council',
  location: 'Pretoria',
  requirements: ['Agricultural diploma required'],
  educationRequirements: [],
  eligibilityRequirements: ['Agricultural diploma required'],
  skillsRequirements: [],
  closingDate: '2099-12-30',
  officialApplicationUrl: 'https://apply.example.invalid/opportunities',
  sourceUrl: 'https://source.example.invalid/vacancies',
  advertUrl: 'https://source.example.invalid/advert.pdf',
};

test('assessment labels itself simulated and only recommends human review', () => {
  const result = assessOpportunityCandidate(candidate, [], new Date('2026-11-10T00:00:00Z'));
  assert.equal(result.label, 'Demo AI Assessment — simulated');
  assert.equal(result.status, 'ready_for_human_review');
  assert.equal(result.recommendation, 'ready_for_human_review');
  assert.equal(result.confidence, 93);
  assert.match(result.disclaimer, /does not verify an organisation/i);
});

test('missing fields, invalid dates, and duplicate indicators require attention', () => {
  const result = assessOpportunityCandidate({
    ...candidate,
    title: null,
    closingDate: 'not-a-date',
    officialApplicationUrl: null,
    requirements: [],
    eligibilityRequirements: [],
  }, ['Matching title, organisation and closing date'], new Date('2026-11-10T00:00:00Z'));

  assert.equal(result.recommendation, 'needs_attention');
  assert.ok(result.missingFields.includes('title'));
  assert.ok(result.missingFields.includes('application URL'));
  assert.ok(result.missingFields.includes('eligibility or qualification requirements'));
  assert.ok(result.findings.some((finding) => /closing date/i.test(finding)));
  assert.equal(result.duplicateIndicators.length, 1);
});

test('external HTTPS application hosts are warned about without being called untrusted', () => {
  const result = assessOpportunityCandidate(
    candidate,
    [],
    new Date('2026-11-10T00:00:00Z'),
  );
  assert.ok(result.warnings.some((warning) => /different host/i.test(warning)));
  assert.equal(result.recommendation, 'ready_for_human_review');
});
