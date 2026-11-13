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

const categoryValues = new Set(
  opportunityCategoryOptions.map(({ value }) => value.toLocaleLowerCase()),
);
const provincesByNormalizedName = new Map(
  provinceOptions.map((province) => [province.toLowerCase(), province]),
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

function getLegacyProvince(location: string | null): string | null {
  if (!location) return null;
  return provincesByNormalizedName.get(location.trim().toLowerCase()) ?? null;
}

export function splitProfileSelections(
  interests: string[],
  opportunityCategories: string[] = [],
  preferredProvinces: string[] = [],
  legacyLocation: string | null = null,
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
    preferredProvinces: unique(
      preferredProvinces.length
        ? preferredProvinces
        : [getLegacyProvince(legacyLocation)].filter(
            (province): province is string => province !== null,
          ),
    ),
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
