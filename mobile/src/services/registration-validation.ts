export const registrationPasswordMinimumLength = 8;

export function getRegistrationPasswordError(password: string): string | null {
  return password.length < registrationPasswordMinimumLength
    ? `Password must be at least ${registrationPasswordMinimumLength} characters.`
    : null;
}
