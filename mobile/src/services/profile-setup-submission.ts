export type ProfileSetupValues = {
  educationLevel: string;
  institution: string;
  fieldOfStudy: string;
  skills: string[];
  interests: string[];
  location: string;
};

export type ProfileSetupPayload = {
  educationLevel: string;
  institution: string | null;
  fieldOfStudy: string;
  skills: string[];
  interests: string[];
  location: string | null;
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

export function getProfileSetupInterests(
  interests: string[],
  opportunityTypes: string[],
): string[] {
  const selected = opportunityTypes.includes('All relevant opportunities')
    ? interests
    : [...interests, ...opportunityTypes];
  return [...new Set(selected)];
}

type SavedProfile = Omit<
  ProfileSetupValues,
  'educationLevel' | 'institution' | 'fieldOfStudy' | 'location'
> & {
  educationLevel: string | null;
  institution: string | null;
  fieldOfStudy: string | null;
  location: string | null;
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
      institution: profile.institution ?? '',
      fieldOfStudy: profile.fieldOfStudy ?? '',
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
        institution: values.institution.trim() || null,
        fieldOfStudy: values.fieldOfStudy.trim(),
        skills: values.skills,
        interests: values.interests,
        location: values.location.trim() || null,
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
