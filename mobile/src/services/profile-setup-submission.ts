export type ProfileSetupValues = {
  educationLevel: string;
  qualification?: string;
  institution: string;
  fieldOfStudy: string;
  studyStatus?: string;
  yearOfStudy?: number | null;
  expectedGraduationYear?: number | null;
  skills: string[];
  interests: string[];
  opportunityCategories?: string[];
  location: string;
  preferredProvinces?: string[];
  careerGoals?: string;
  deadlineAlertsEnabled?: boolean;
  matchNotificationsEnabled?: boolean;
};

export type ProfileSetupPayload = {
  educationLevel: string;
  qualification?: string | null;
  institution: string | null;
  fieldOfStudy: string;
  studyStatus?: string | null;
  yearOfStudy?: number | null;
  expectedGraduationYear?: number | null;
  skills: string[];
  interests: string[];
  opportunityCategories?: string[];
  location: string | null;
  preferredProvinces?: string[];
  careerGoals?: string | null;
  deadlineAlertsEnabled?: boolean;
  matchNotificationsEnabled?: boolean;
};

export type ProfileSetupSaveResult = {
  profile: unknown;
  completion: number;
};

export type ProfileSetupSubmitActions = {
  save: (payload: ProfileSetupPayload) => Promise<ProfileSetupSaveResult>;
  setSaving: (saving: boolean) => void;
  setMessage: (message: string | null) => void;
  onSaved: (result: ProfileSetupSaveResult) => void;
};

export type AuthenticatedDestination = '/profile-setup' | '/(tabs)/home';

type SavedProfile = Omit<
  ProfileSetupValues,
  | 'educationLevel'
  | 'qualification'
  | 'institution'
  | 'fieldOfStudy'
  | 'studyStatus'
  | 'location'
  | 'careerGoals'
> & {
  educationLevel: string | null;
  qualification?: string | null;
  institution: string | null;
  fieldOfStudy: string | null;
  studyStatus?: string | null;
  location: string | null;
  careerGoals?: string | null;
};

type ProfileResponse = { profile: SavedProfile };

export function getProfileSetupValidationError(
  values: ProfileSetupValues,
): string | null {
  if (!values.educationLevel || !values.fieldOfStudy.trim()) {
    return 'Add your education level and field of study to continue.';
  }
  return null;
}

export async function navigateAfterAuthentication(
  mode: 'login' | 'register',
  fetchProfile: (() => Promise<ProfileResponse>) | undefined,
  navigate: (destination: AuthenticatedDestination) => void,
): Promise<void> {
  if (mode === 'register') {
    navigate('/profile-setup');
    return;
  }

  let destination: AuthenticatedDestination;
  try {
    if (!fetchProfile) {
      throw new Error('Profile lookup is unavailable.');
    }
    const { profile } = await fetchProfile();
    const values: ProfileSetupValues = {
      educationLevel: profile.educationLevel ?? '',
      qualification: profile.qualification ?? '',
      institution: profile.institution ?? '',
      fieldOfStudy: profile.fieldOfStudy ?? '',
      studyStatus: profile.studyStatus ?? '',
      skills: profile.skills,
      interests: profile.interests,
      location: profile.location ?? '',
    };
    destination = getProfileSetupValidationError(values)
      ? '/profile-setup'
      : '/(tabs)/home';
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'status' in error &&
      error.status === 404
    ) {
      destination = '/profile-setup';
    } else {
      throw error;
    }
  }

  navigate(destination);
}

export function createProfileSetupSubmitHandler(
  actions: ProfileSetupSubmitActions,
): (values: ProfileSetupValues) => Promise<void> {
  let isSubmitting = false;

  return async (values) => {
    if (isSubmitting) return;

    const validationError = getProfileSetupValidationError(values);
    if (validationError) {
      actions.setMessage(validationError);
      return;
    }

    isSubmitting = true;
    actions.setSaving(true);
    actions.setMessage(null);
    try {
      const result = await actions.save({
        educationLevel: values.educationLevel,
        ...(values.qualification !== undefined
          ? { qualification: values.qualification.trim() || null }
          : {}),
        institution: values.institution.trim() || null,
        fieldOfStudy: values.fieldOfStudy.trim(),
        ...(values.studyStatus !== undefined
          ? { studyStatus: values.studyStatus.trim() || null }
          : {}),
        ...(values.yearOfStudy !== undefined
          ? { yearOfStudy: values.yearOfStudy }
          : {}),
        ...(values.expectedGraduationYear !== undefined
          ? { expectedGraduationYear: values.expectedGraduationYear }
          : {}),
        skills: values.skills,
        interests: values.interests,
        ...(values.opportunityCategories !== undefined
          ? { opportunityCategories: values.opportunityCategories }
          : {}),
        location: values.location.trim() || null,
        ...(values.preferredProvinces !== undefined
          ? { preferredProvinces: values.preferredProvinces }
          : {}),
        ...(values.careerGoals !== undefined
          ? { careerGoals: values.careerGoals.trim() || null }
          : {}),
        ...(values.deadlineAlertsEnabled !== undefined
          ? { deadlineAlertsEnabled: values.deadlineAlertsEnabled }
          : {}),
        ...(values.matchNotificationsEnabled !== undefined
          ? { matchNotificationsEnabled: values.matchNotificationsEnabled }
          : {}),
      });
      actions.onSaved(result);
    } catch (error) {
      actions.setMessage(
        error instanceof Error ? error.message : 'Unable to save your profile.',
      );
    } finally {
      isSubmitting = false;
      actions.setSaving(false);
    }
  };
}
