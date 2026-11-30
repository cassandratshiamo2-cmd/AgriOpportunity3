let mockUnreadCountResponse = 2;
let mockIntervalCallback;
const mockAuthenticatedApiRequest = jest.fn();

jest.mock('@/services/auth-context', () => ({
  useAuth: () => ({
    user: {
      id: 'unread-count-test-user',
      email: 'unread-count@example.invalid',
      role: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    isLoading: false,
  }),
}));

jest.mock('@/services/api', () => ({
  authenticatedApiRequest: (...args) => mockAuthenticatedApiRequest(...args),
}));

jest.mock('react-native', () => {
  const React = require('react');
  const createHostComponent = (name, defaultProps = {}) => {
    const HostComponent = ({ children, ...props }) =>
      React.createElement(name, { ...defaultProps, ...props }, children);
    HostComponent.displayName = name;
    return HostComponent;
  };
  return {
    ActivityIndicator: createHostComponent('ActivityIndicator'),
    AppState: {
      currentState: 'active',
      addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    },
    Pressable: createHostComponent('View', { accessible: true }),
    ScrollView: createHostComponent('ScrollView'),
    StyleSheet: {
      create: (styles) => styles,
      flatten: (style) => style,
    },
    Text: createHostComponent('Text'),
    View: createHostComponent('View'),
  };
});

const React = require('react');
const { Text } = require('react-native');
const { act, cleanup, render, waitFor } = require('@testing-library/react-native');
const originalSetInterval = global.setInterval;
const {
  UnreadNotificationsProvider,
  useUnreadNotifications,
} = require('../src/services/unread-notifications');

function UnreadCountProbe() {
  const { unreadCount } = useUnreadNotifications();
  return React.createElement(Text, null, String(unreadCount));
}

beforeEach(() => {
  mockUnreadCountResponse = 2;
  mockIntervalCallback = undefined;
  mockAuthenticatedApiRequest.mockReset();
  mockAuthenticatedApiRequest.mockImplementation(() =>
    Promise.resolve({ unreadCount: mockUnreadCountResponse }));
  jest.spyOn(global, 'setInterval').mockImplementation((callback, delay, ...args) => {
    if (delay === 60_000) mockIntervalCallback = callback;
    return originalSetInterval(callback, delay, ...args);
  });
});

afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
});

test('refreshes the unread count periodically while another screen is active', async () => {
  const view = await render(
    React.createElement(
      UnreadNotificationsProvider,
      null,
      React.createElement(UnreadCountProbe),
    ),
  );
  expect(await view.findByText('2')).toBeTruthy();
  expect(mockAuthenticatedApiRequest).toHaveBeenCalledTimes(1);
  expect(mockAuthenticatedApiRequest).toHaveBeenCalledWith('/notifications?limit=1');

  mockUnreadCountResponse = 5;
  await act(async () => {
    mockIntervalCallback();
    await Promise.resolve();
  });

  await waitFor(() => {
    expect(view.getByText('5')).toBeTruthy();
  });
  expect(mockAuthenticatedApiRequest).toHaveBeenCalledTimes(2);
});
