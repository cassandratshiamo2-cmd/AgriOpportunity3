export type OpportunityContent = {
  description?: string | null;
  educationRequirements?: readonly string[] | null;
  requirements?: readonly string[] | null;
  skillsRequirements?: readonly string[] | null;
  fundingBenefits?: string | null;
  applicationInstructions?: string | null;
  sourceName?: string | null;
  openingDate?: string | null;
  closingDate?: string | null;
};

export type OpportunityDetailSection =
  | { title: string; kind: 'text'; text: string }
  | { title: string; kind: 'list'; items: string[] };

function trimmedText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function trimmedItems(items: readonly string[] | null | undefined): string[] {
  return (items ?? []).map((item) => item.trim()).filter(Boolean);
}

function normalizeOpportunityText(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

export function getOpportunityDetailsPresentation(opportunity: OpportunityContent): {
  openingDate: string | null;
  closingDate: string | null;
  sections: OpportunityDetailSection[];
} {
  const sections: OpportunityDetailSection[] = [];
  const addText = (title: string, value: string | null | undefined) => {
    const text = trimmedText(value);
    if (text) sections.push({ title, kind: 'text', text });
  };
  const addList = (title: string, value: readonly string[] | null | undefined) => {
    const items = trimmedItems(value);
    if (items.length) sections.push({ title, kind: 'list', items });
  };
  const skills = trimmedItems(opportunity.skillsRequirements);
  const fundingBenefits = trimmedText(opportunity.fundingBenefits);
  const skillsDuplicateFunding = Boolean(
    skills.length &&
    fundingBenefits &&
    normalizeOpportunityText(skills.join(' ')) === normalizeOpportunityText(fundingBenefits),
  );

  addText('About this opportunity', opportunity.description);
  addList('Education requirements', opportunity.educationRequirements);
  addList('Requirements', opportunity.requirements);
  if (!skillsDuplicateFunding) addList('Skills', skills);
  addText('Benefits and Funding', fundingBenefits);
  addText('Application instructions', opportunity.applicationInstructions);
  addText('Source information', opportunity.sourceName);

  return {
    openingDate: trimmedText(opportunity.openingDate),
    closingDate: trimmedText(opportunity.closingDate),
    sections,
  };
}

export function toOpportunityRequirementList(value: string): string[] {
  return value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}
