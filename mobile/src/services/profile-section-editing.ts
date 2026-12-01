import {
  getYearOfStudyOption,
  opportunityCategoryOptions,
  parseOptionalYear,
  parseYearOfStudyOption,
  splitProfileSelections,
  isOpportunityCategoryInterest,
} from './profile-customization';

export const profileSectionKeys = [
  'personal-details',
  'education',
  'skills-interests',
  'opportunity-preferences',
  'notifications',
] as const;

export type ProfileSectionKey = typeof profileSectionKeys[number];

const profileSectionTitles: Record<ProfileSectionKey, string> = {
  'personal-details': 'Personal details',
  education: 'Education & qualifications',
  'skills-interests': 'Skills & interests',
  'opportunity-preferences': 'Opportunity preferences',
  notifications: 'Notification preferences',
};

const categoryValues = new Set<string>(
  opportunityCategoryOptions.map(({ value }) => value),
);

export type EditableProfile = {
  fullName: string;
  educationLevel: string | null;
  qualification: string | null;
  institution: string | null;
  fieldOfStudy: string | null;
  studyStatus: string | null;
  yearOfStudy: number | null;
  expectedGraduationYear: number | null;
  interests: string[];
  opportunityCategories: string[];
  skills: string[];
  location: string | null;
  preferredProvinces: string[];
  careerGoals: string | null;
  deadlineAlertsEnabled: boolean;
  matchNotificationsEnabled: boolean;
};

export type ProfileSectionDraft = {
  fullName: string;
  educationLevel: string;
  qualification: string;
  institution: string;
  fieldOfStudy: string;
  studyStatus: string;
  yearOfStudy: string;
  expectedGraduationYear: string;
  interests: string[];
  opportunityCategories: string[];
  skills: string[];
  location: string;
  preferredProvinces: string[];
  careerGoals: string;
  deadlineAlertsEnabled: boolean;
  matchNotificationsEnabled: boolean;
};

export type ProfileSectionPatch = Partial<EditableProfile>;

export function isProfileSectionKey(value: unknown): value is ProfileSectionKey {
  return typeof value === 'string' &&
    profileSectionKeys.some((section) => section === value);
}

export function getProfileSectionTitle(section: ProfileSectionKey): string {
  return profileSectionTitles[section];
}

export function getProfileSectionPath(section: ProfileSectionKey):
  `/profile-section/${ProfileSectionKey}` {
  return `/profile-section/${section}`;
}

export function createProfileSectionDraft(
  profile: EditableProfile,
): ProfileSectionDraft {
  const selections = splitProfileSelections(
    profile.interests,
    profile.opportunityCategories,
    profile.preferredProvinces,
  );
  return {
    fullName: profile.fullName,
    educationLevel: profile.educationLevel ?? '',
    qualification: profile.qualification ?? '',
    institution: profile.institution ?? '',
    fieldOfStudy: profile.fieldOfStudy ?? '',
    studyStatus: profile.studyStatus ?? '',
    yearOfStudy: getYearOfStudyOption(profile.yearOfStudy),
    expectedGraduationYear: profile.expectedGraduationYear?.toString() ?? '',
    interests: selections.interests,
    opportunityCategories: selections.opportunityCategories,
    skills: [...profile.skills],
    location: profile.location ?? '',
    preferredProvinces: selections.preferredProvinces,
    careerGoals: profile.careerGoals ?? '',
    deadlineAlertsEnabled: profile.deadlineAlertsEnabled,
    matchNotificationsEnabled: profile.matchNotificationsEnabled,
  };
}

export function resetProfileSectionDraft(
  draft: ProfileSectionDraft,
): ProfileSectionDraft {
  return {
    ...draft,
    interests: [...draft.interests],
    opportunityCategories: [...draft.opportunityCategories],
    skills: [...draft.skills],
    preferredProvinces: [...draft.preferredProvinces],
  };
}

function areDraftValuesEqual(
  left: ProfileSectionDraft[keyof ProfileSectionDraft],
  right: ProfileSectionDraft[keyof ProfileSectionDraft],
): boolean {
  if (Array.isArray(left) && Array.isArray(right)) {
    return JSON.stringify(left) === JSON.stringify(right);
  }
  return left === right;
}

export function reconcileProfileSectionDraft(
  profile: EditableProfile,
  activeDraft?: ProfileSectionDraft,
  previousSavedDraft?: ProfileSectionDraft,
): { draft: ProfileSectionDraft; savedDraft: ProfileSectionDraft } {
  const savedDraft = createProfileSectionDraft(profile);
  const draft = resetProfileSectionDraft(savedDraft);
  if (!activeDraft || !previousSavedDraft) return { draft, savedDraft };

  for (const key of Object.keys(savedDraft) as (keyof ProfileSectionDraft)[]) {
    if (!areDraftValuesEqual(activeDraft[key], previousSavedDraft[key])) {
      Object.assign(draft, { [key]: activeDraft[key] });
    }
  }
  return { draft: resetProfileSectionDraft(draft), savedDraft };
}

function validateStringList(
  label: string,
  values: string[],
  maximumItems: number,
): string | null {
  if (
    values.length > maximumItems ||
    values.some((value) => !value.trim() || value.trim().length > 100)
  ) {
    return `Review your ${label}; entries must be 1–100 characters and within the supported limit.`;
  }
  return null;
}

export function validateProfileSectionDraft(
  section: ProfileSectionKey,
  draft: ProfileSectionDraft,
): string | null {
  if (section === 'personal-details') {
    if (draft.fullName.trim().length < 2) {
      return 'Enter your full name (at least 2 characters).';
    }
    if (
      draft.fullName.trim().length > 200 ||
      draft.location.trim().length > 200
    ) {
      return 'Your name and location must each be 200 characters or fewer.';
    }
  }

  if (section === 'education') {
    if (
      draft.educationLevel.trim().length > 100 ||
      draft.qualification.trim().length > 200 ||
      draft.institution.trim().length > 200 ||
      draft.fieldOfStudy.trim().length > 200 ||
      draft.studyStatus.trim().length > 100
    ) {
      return 'Education fields exceed the supported length.';
    }
    if (!parseYearOfStudyOption(draft.yearOfStudy).valid) {
      return 'Choose a valid year of study.';
    }
    if (!parseOptionalYear(draft.expectedGraduationYear, 1900, 2200).valid) {
      return 'Enter a valid expected graduation year (1900–2200).';
    }
  }

  if (section === 'skills-interests') {
    return validateStringList('skills', draft.skills, 100) ??
      validateStringList('interests', draft.interests, 50);
  }

  if (section === 'opportunity-preferences') {
    if (
      draft.opportunityCategories.length > 6 ||
      draft.opportunityCategories.some((category) => !categoryValues.has(category))
    ) {
      return 'Choose valid opportunity categories.';
    }
    return validateStringList('preferred provinces', draft.preferredProvinces, 20) ??
      (draft.careerGoals.trim().length > 2_000
        ? 'Career goals must be 2,000 characters or fewer.'
        : null);
  }

  return null;
}

export type ProfileSectionPatchResult =
  | { valid: true; patch: ProfileSectionPatch }
  | { valid: false; error: string };

export type ProfileSectionSaveResult =
  | { status: 'invalid'; error: string }
  | {
      status: 'saved';
      response: { profile: EditableProfile; completion: number };
    };

export function buildProfileSectionPatch(
  section: ProfileSectionKey,
  draft: ProfileSectionDraft,
  currentProfile: EditableProfile,
): ProfileSectionPatchResult {
  const validationError = validateProfileSectionDraft(section, draft);
  if (validationError) return { valid: false, error: validationError };

  switch (section) {
    case 'personal-details':
      return {
        valid: true,
        patch: {
          fullName: draft.fullName.trim(),
          location: draft.location.trim() || null,
        },
      };
    case 'education': {
      const yearOfStudy = parseYearOfStudyOption(
        draft.yearOfStudy,
        currentProfile.yearOfStudy,
      );
      const expectedGraduationYear = parseOptionalYear(
        draft.expectedGraduationYear,
        1900,
        2200,
      );
      if (!yearOfStudy.valid || !expectedGraduationYear.valid) {
        return { valid: false, error: 'Review the education year fields.' };
      }
      return {
        valid: true,
        patch: {
          educationLevel: draft.educationLevel.trim() || null,
          qualification: draft.qualification.trim() || null,
          institution: draft.institution.trim() || null,
          fieldOfStudy: draft.fieldOfStudy.trim() || null,
          studyStatus: draft.studyStatus.trim() || null,
          yearOfStudy: yearOfStudy.value,
          expectedGraduationYear: expectedGraduationYear.value,
        },
      };
    }
    case 'skills-interests':
      return {
        valid: true,
        patch: {
          skills: draft.skills.map((skill) => skill.trim()),
          interests: [
            ...new Set([
              ...draft.interests.map((interest) => interest.trim()),
              ...currentProfile.interests.filter(isOpportunityCategoryInterest),
            ]),
          ],
        },
      };
    case 'opportunity-preferences': {
      const patch: ProfileSectionPatch = {
        opportunityCategories: [...draft.opportunityCategories],
        preferredProvinces: draft.preferredProvinces.map((province) => province.trim()),
        careerGoals: draft.careerGoals.trim() || null,
      };
      const legacyCategories = currentProfile.interests.filter(
        isOpportunityCategoryInterest,
      );
      if (legacyCategories.length > 0) {
        patch.interests = currentProfile.interests.filter(
          (interest) => !isOpportunityCategoryInterest(interest),
        );
      }
      return { valid: true, patch };
    }
    case 'notifications':
      return {
        valid: true,
        patch: {
          deadlineAlertsEnabled: draft.deadlineAlertsEnabled,
          matchNotificationsEnabled: draft.matchNotificationsEnabled,
        },
      };
  }
}

export async function saveProfileSection(
  section: ProfileSectionKey,
  draft: ProfileSectionDraft,
  currentProfile: EditableProfile,
  save: (
    patch: ProfileSectionPatch,
  ) => Promise<{ profile: EditableProfile; completion: number }>,
): Promise<ProfileSectionSaveResult> {
  const result = buildProfileSectionPatch(section, draft, currentProfile);
  if (!result.valid) return { status: 'invalid', error: result.error };
  return { status: 'saved', response: await save(result.patch) };
}
