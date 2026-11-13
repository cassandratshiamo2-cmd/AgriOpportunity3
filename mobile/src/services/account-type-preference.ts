export type AccountType = 'user' | 'admin';

const storageKey = 'agrio.account-type';

export type AccountTypePreferenceStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export async function restoreAccountType(
  storage: AccountTypePreferenceStorage,
): Promise<AccountType> {
  return (await storage.getItem(storageKey)) === 'admin' ? 'admin' : 'user';
}

export async function persistAccountType(
  storage: AccountTypePreferenceStorage,
  accountType: AccountType,
): Promise<void> {
  await storage.setItem(storageKey, accountType);
}
