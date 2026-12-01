export const agriculturalInterestOptions = [
  'Agricultural management',
  'Agribusiness',
  'Crop production',
  'Animal production',
  'Agricultural economics',
  'Agricultural extension',
  'Soil science',
  'Agricultural research',
  'Sustainable farming',
  'Food security',
] as const;

export const skillOptions = [
  'Crop production',
  'Teamwork',
  'Data capture',
  'Farm operations',
  'Communication',
] as const;

export const opportunityCategoryOptions = [
  { value: 'Bursary', label: 'Bursaries' },
  { value: 'Internship', label: 'Internships' },
  { value: 'Learnership', label: 'Learnerships' },
  { value: 'Graduate placement', label: 'Graduate placements' },
  { value: 'Programme', label: 'Programmes' },
  { value: 'Job', label: 'Jobs' },
] as const;

export const provinceOptions = [
  'Eastern Cape',
  'Free State',
  'Gauteng',
  'KwaZulu-Natal',
  'Limpopo',
  'Mpumalanga',
  'Northern Cape',
  'North West',
  'Western Cape',
] as const;

export const educationLevelOptions = [
  'Secondary school',
  'Certificate',
  'Diploma',
  "Bachelor's degree",
  'Honours degree',
  'Postgraduate',
  'Other',
] as const;

export const yearOfStudyOptions = [
  '1st year',
  '2nd year',
  '3rd year',
  '4th year',
  '5th year',
  '6th year or higher',
  'Postgraduate',
  'Not applicable',
] as const;

const categoryValues = new Set(
  opportunityCategoryOptions.map(({ value }) => value.toLocaleLowerCase()),
);

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.trim().toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function isOpportunityCategoryInterest(value: string): boolean {
  return categoryValues.has(value.trim().toLocaleLowerCase());
}

export function splitProfileSelections(
  interests: string[],
  opportunityCategories: string[] = [],
  preferredProvinces: string[] = [],
): {
  interests: string[];
  opportunityCategories: string[];
  preferredProvinces: string[];
} {
  const legacyCategories = interests.filter((value) =>
    isOpportunityCategoryInterest(value),
  );
  const selectedCategories = [...opportunityCategories, ...legacyCategories];

  return {
    interests: unique(interests.filter((value) =>
      !isOpportunityCategoryInterest(value),
    )),
    opportunityCategories: unique(selectedCategories),
    preferredProvinces: unique(preferredProvinces),
  };
}

export function parseOptionalYear(value: string, minimum: number, maximum: number):
  | { valid: true; value: number | null }
  | { valid: false } {
  const trimmed = value.trim();
  if (!trimmed) return { valid: true, value: null };
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? { valid: true, value: parsed }
    : { valid: false };
}

export function getYearOfStudyOption(value: number | null): string {
  if (value === null) return 'Not applicable';
  if (value === 0) return 'Postgraduate';
  if (value >= 6) return '6th year or higher';
  return yearOfStudyOptions[value - 1] ?? 'Not applicable';
}

export function parseYearOfStudyOption(
  value: string,
  existingValue?: number | null,
):
  | { valid: true; value: number | null }
  | { valid: false } {
  if (
    value === '6th year or higher' &&
    existingValue !== undefined &&
    existingValue !== null &&
    existingValue >= 6
  ) {
    return { valid: true, value: existingValue };
  }

  const optionValues: Record<string, number | null> = {
    '1st year': 1,
    '2nd year': 2,
    '3rd year': 3,
    '4th year': 4,
    '5th year': 5,
    '6th year or higher': 6,
    Postgraduate: 0,
    'Not applicable': null,
  };
  return Object.prototype.hasOwnProperty.call(optionValues, value)
    ? { valid: true, value: optionValues[value] ?? null }
    : { valid: false };
}
