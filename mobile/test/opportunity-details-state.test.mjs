import assert from 'node:assert/strict';
import test from 'node:test';

import {
  findTrackerEntryForOpportunity,
  getApplicationTrackerRoute,
  getOpportunityDetailsFailureStatus,
} from '../src/services/opportunity-details-state.ts';
import { getCurrentOpportunityExternalLinks } from '../src/services/opportunity-external-links.ts';
import {
  getOpportunityDetailsPresentation,
  toOpportunityRequirementList,
} from '../src/services/opportunity-content.ts';

test('HTTP 404 identifies an unavailable opportunity', () => {
  assert.equal(
    getOpportunityDetailsFailureStatus(Object.assign(new Error('Opportunity not found.'), {
      status: 404,
    })),
    'unavailable',
  );
});

test('other request failures remain retryable errors', () => {
  assert.equal(
    getOpportunityDetailsFailureStatus(Object.assign(new Error('Server error.'), {
      status: 500,
    })),
    'error',
  );
  assert.equal(getOpportunityDetailsFailureStatus(new Error('Network failed.')), 'error');
});

test('tracker lookup returns the existing opportunity entry without changing its progress', () => {
  const existingEntry = {
    application: {
      id: 'application-1',
      status: 'Interested',
    },
    opportunity: { id: 'land-bank-2027' },
    checklist: [
      { id: 'task-1', isCompleted: true },
      { id: 'task-2', isCompleted: true },
      { id: 'task-3', isCompleted: false },
    ],
  };

  assert.equal(
    findTrackerEntryForOpportunity([existingEntry], 'land-bank-2027'),
    existingEntry,
  );
  assert.equal(findTrackerEntryForOpportunity([existingEntry], 'other-opportunity'), undefined);
  assert.equal(existingEntry.application.status, 'Interested');
  assert.equal(
    existingEntry.checklist.filter(({ isCompleted }) => isCompleted).length,
    2,
  );
  assert.equal(existingEntry.checklist.length, 3);
});

test('viewing a tracker entry navigates with its existing application ID', () => {
  assert.deepEqual(getApplicationTrackerRoute('application-1'), {
    pathname: '/applications',
    params: { applicationId: 'application-1' },
  });
});

test('opportunity details keep ordinary listing fields under their matching headings', () => {
  const presentation = getOpportunityDetailsPresentation({
    description: '  Research placement details.  ',
    educationRequirements: ['Agriculture degree'],
    requirements: ['Submit a CV'],
    skillsRequirements: [
      'Communication',
      'Research',
      'Problem-solving',
      'Computer literacy',
      'Teamwork',
    ],
    fundingBenefits: 'Monthly stipend of R8,000',
    applicationInstructions: 'Apply through the official portal.',
    sourceName: 'Agricultural Research Institute',
    openingDate: '2026-11-01',
    closingDate: '2026-12-15',
  });

  assert.deepEqual(presentation, {
    openingDate: '2026-11-01',
    closingDate: '2026-12-15',
    sections: [
      { title: 'About this opportunity', kind: 'text', text: 'Research placement details.' },
      { title: 'Education requirements', kind: 'list', items: ['Agriculture degree'] },
      { title: 'Requirements', kind: 'list', items: ['Submit a CV'] },
      {
        title: 'Skills',
        kind: 'list',
        items: ['Communication', 'Research', 'Problem-solving', 'Computer literacy', 'Teamwork'],
      },
      { title: 'Benefits and Funding', kind: 'text', text: 'Monthly stipend of R8,000' },
      {
        title: 'Application instructions',
        kind: 'text',
        text: 'Apply through the official portal.',
      },
      {
        title: 'Source information',
        kind: 'text',
        text: 'Agricultural Research Institute',
      },
    ],
  });
  const skills = presentation.sections.find((section) => section.title === 'Skills');
  assert.equal(skills?.kind, 'list');
  assert.equal(skills?.kind === 'list' && skills.items.includes('Monthly stipend of R8,000'), false);
});

test('Land Bank funding duplicated in skills is shown only under Benefits and Funding', () => {
  const landBank = getOpportunityDetailsPresentation({
    skillsRequirements: [
      'Full tuition coverage.',
      'Prescribed books and study materials.',
      'Monthly living allowance.',
      'Accommodation and meal allowances',
      'where applicable.',
    ],
    fundingBenefits: 'Full tuition coverage.\nPrescribed books and study materials.\nMonthly living allowance.\nAccommodation and meal allowances, where applicable.',
  });
  assert.deepEqual(landBank.sections, [{
    title: 'Benefits and Funding',
    kind: 'text',
    text: 'Full tuition coverage.\nPrescribed books and study materials.\nMonthly living allowance.\nAccommodation and meal allowances, where applicable.',
  }]);
});

test('internship skills appear without funding benefits', () => {
  const skillsOnly = getOpportunityDetailsPresentation({
    skillsRequirements: ['Research'],
    fundingBenefits: '',
    openingDate: null,
    closingDate: '2026-12-15',
  });
  assert.deepEqual(skillsOnly.sections, [
    { title: 'Skills', kind: 'list', items: ['Research'] },
  ]);
  assert.equal(skillsOnly.openingDate, null);
});

test('internship skills and funding benefits both appear in their own sections', () => {
  const both = getOpportunityDetailsPresentation({
    skillsRequirements: ['Research', 'Teamwork'],
    fundingBenefits: 'Monthly stipend.',
  });
  assert.deepEqual(both.sections, [
    { title: 'Skills', kind: 'list', items: ['Research', 'Teamwork'] },
    { title: 'Benefits and Funding', kind: 'text', text: 'Monthly stipend.' },
  ]);
});

test('opportunity with neither skills nor funding hides both sections', () => {
  const neither = getOpportunityDetailsPresentation({
    skillsRequirements: [],
    fundingBenefits: null,
  });
  assert.deepEqual(neither.sections, []);
});

test('bursary with funding benefits but no skills hides Skills', () => {
  const bursary = {
    category: 'Bursary',
    fundingBenefits: 'Tuition and accommodation covered.',
    skillsRequirements: [],
  };
  const bursaryFundingOnly = getOpportunityDetailsPresentation(bursary);
  assert.deepEqual(bursaryFundingOnly.sections, [
    {
      title: 'Benefits and Funding',
      kind: 'text',
      text: 'Tuition and accommodation covered.',
    },
  ]);
});

test('multiline requirements stay as single unmodified items and comma text is preserved', () => {
  const requirement = 'Strong communication, written over two lines';
  const list = toOpportunityRequirementList(
    ` ${requirement}\n${requirement}\r\nTeamwork required `,
  );
  assert.deepEqual(list, [requirement, requirement, 'Teamwork required']);

  const details = getOpportunityDetailsPresentation({
    skillsRequirements: ['Research methods\nand reporting'],
  });
  assert.deepEqual(details.sections, [{
    title: 'Skills',
    kind: 'list',
    items: ['Research methods\nand reporting'],
  }]);
});

test('unavailable or stale opportunity details expose no external application links', () => {
  const opportunity = {
    id: 'opportunity-1',
    officialApplicationUrl: 'https://agency.example.org/apply',
  };
  assert.deepEqual(getCurrentOpportunityExternalLinks(
    'unavailable',
    'opportunity-1',
    'opportunity-1',
    opportunity,
  ), []);
  assert.deepEqual(getCurrentOpportunityExternalLinks(
    'ready',
    'opportunity-1',
    'opportunity-2',
    opportunity,
  ), []);
  assert.deepEqual(getCurrentOpportunityExternalLinks(
    'ready',
    'opportunity-1',
    'opportunity-1',
    opportunity,
  ), [{
    url: 'https://agency.example.org/apply',
    label: 'Visit official application site',
  }]);
});

test('source name labels its HTTPS source link', () => {
  assert.deepEqual(getCurrentOpportunityExternalLinks(
    'ready',
    'opportunity-1',
    'opportunity-1',
    {
      id: 'opportunity-1',
      sourceName: 'Agricultural Research Institute',
      sourceUrl: 'https://agency.example.org/listing',
    },
  ), [{
    url: 'https://agency.example.org/listing',
    label: 'Visit source website: Agricultural Research Institute',
  }]);
});
