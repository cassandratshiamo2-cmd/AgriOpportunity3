const React = require('react');
const {
  cleanup,
  fireEvent,
  render,
} = require('@testing-library/react-native');

jest.mock('expo-router', () => ({
  Link: ({ children }) => children,
  useRouter: () => ({ replace: jest.fn() }),
}));

jest.mock('@/services/auth-context', () => ({
  useAuth: () => ({
    accountType: 'user',
    signIn: jest.fn(),
    setAccountType: jest.fn(),
    verifyCurrentUser: jest.fn(),
    confirmVerifiedUser: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
  }),
}));

jest.mock('@/services/api', () => ({
  apiRequest: jest.fn(),
  authenticatedApiRequest: jest.fn(),
}));

jest.mock('@/services/login-role-verification', () => ({
  getLoginRoleVerificationError: jest.fn(),
}));

jest.mock('@/services/profile-setup-submission', () => ({
  navigateAfterAuthentication: jest.fn(),
}));

const { AuthScreen } = require('../src/components/auth-screen');

afterEach(cleanup);

test('confirmation password visibility toggles independently and starts hidden', async () => {
  const view = await render(React.createElement(AuthScreen, { mode: 'register' }));
  const confirmInput = () => view.getByLabelText('Confirm password');

  expect(confirmInput().props.secureTextEntry).toBe(true);
  expect(view.getByRole('button', { name: 'Show password' })).toBeTruthy();

  await fireEvent.press(view.getByRole('button', { name: 'Show confirm password' }));
  expect(confirmInput().props.secureTextEntry).toBe(false);
  expect(view.getByRole('button', { name: 'Show password' })).toBeTruthy();

  await fireEvent.press(view.getByRole('button', { name: 'Hide confirm password' }));
  expect(confirmInput().props.secureTextEntry).toBe(true);
  expect(view.getByRole('button', { name: 'Show password' })).toBeTruthy();

  await fireEvent.press(view.getByRole('button', { name: 'Show password' }));
  expect(view.getByRole('button', { name: 'Hide password' })).toBeTruthy();
  expect(confirmInput().props.secureTextEntry).toBe(true);

  await fireEvent.press(view.getByRole('button', { name: 'Show confirm password' }));
  expect(view.getByRole('button', { name: 'Hide password' })).toBeTruthy();
  expect(confirmInput().props.secureTextEntry).toBe(false);
});
