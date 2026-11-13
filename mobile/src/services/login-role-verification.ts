import type { AuthUser } from './auth-context';

export type LoginRoleChoice = 'user' | 'admin';

export function getLoginRoleVerificationError(
  choice: LoginRoleChoice,
  signedInUser: AuthUser,
  verifiedUser: AuthUser,
): string | null {
  if (signedInUser.id !== verifiedUser.id) {
    return 'The signed-in account could not be verified. Please sign in again.';
  }
  if (choice === 'admin' && verifiedUser.role !== 'admin') {
    return 'This account does not have administrator access. Choose Login as User or use an administrator account.';
  }
  if (signedInUser.role !== verifiedUser.role) {
    return 'The signed-in account role changed during verification. Please sign in again.';
  }
  return null;
}
