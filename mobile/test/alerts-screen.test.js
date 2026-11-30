const mockAuthenticatedApiRequest = jest.fn();
const mockRouterPush = jest.fn();
const mockSetUnreadCount = jest.fn();
let mockUnreadCount = 0;
let mockResolveReadRequest;

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockRouterPush }),
}));

jest.mock('@/services/auth-context', () => {
  const user = {
    id: 'notifications-screen-test-user',
    email: 'notifications-test@example.invalid',
    role: 'user',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  return {
    useAuth: () => ({ user, isLoading: false }),
  };
});

jest.mock('@/services/api', () => ({
  authenticatedApiRequest: (...args) => mockAuthenticatedApiRequest(...args),
}));

jest.mock('@/services/unread-notifications', () => ({
  useUnreadNotifications: () => ({
    unreadCount: mockUnreadCount,
    setUnreadCount: mockSetUnreadCount,
  }),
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

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  return {
    SafeAreaView: ({ children, ...props }) =>
      React.createElement('View', props, children),
  };
});

const mockBlockedFetch = jest.fn(() => {
  throw new Error('Unexpected network access blocked by Notifications screen test.');
});
global.fetch = mockBlockedFetch;

const React = require('react');
const {
  cleanup,
  fireEvent,
  render,
  waitFor,
} = require('@testing-library/react-native');
const AlertsScreen = require('../src/app/(tabs)/alerts').default;
const { formatUnreadNotificationCount } = require('../src/services/notification-count');

const notificationResponse = {
  delivery: 'in-app',
  hasMore: false,
  nextOffset: null,
  unreadCount: 2,
  items: [
    {
      id: 'deadline-7',
      opportunityId: 'opportunity-7',
      opportunityStatus: 'published',
      opportunityClosingDate: '2099-12-31',
      type: 'closing_soon',
      title: 'Closes in 7 days',
      body: 'Agricultural opportunity closes in 7 days.',
      readAt: null,
      createdAt: '2026-11-24T11:00:00.000Z',
    },
    {
      id: 'deadline-3',
      opportunityId: 'opportunity-3',
      opportunityStatus: 'published',
      opportunityClosingDate: '2099-12-27',
      type: 'closing_soon',
      title: 'Closes in 3 days',
      body: 'Agricultural opportunity closes in 3 days.',
      readAt: '2026-11-24T10:00:00.000Z',
      createdAt: '2026-11-24T10:00:00.000Z',
    },
    {
      id: 'deadline-1',
      opportunityId: 'opportunity-1',
      opportunityStatus: 'published',
      opportunityClosingDate: '2099-12-25',
      type: 'closing_soon',
      title: 'Closes tomorrow',
      body: 'Agricultural opportunity closes tomorrow.',
      readAt: null,
      createdAt: '2026-11-24T09:00:00.000Z',
    },
  ],
};

function renderAlertsScreen() {
  return render(React.createElement(AlertsScreen));
}

beforeEach(() => {
  mockUnreadCount = 0;
  mockSetUnreadCount.mockReset();
  mockSetUnreadCount.mockImplementation((value) => {
    mockUnreadCount = typeof value === 'function' ? value(mockUnreadCount) : value;
  });
  mockRouterPush.mockReset();
  mockResolveReadRequest = undefined;
  mockBlockedFetch.mockClear();
  mockAuthenticatedApiRequest.mockReset();
  mockAuthenticatedApiRequest.mockImplementation((path, options = {}) => {
    if (path === '/notifications?limit=100') {
      return Promise.resolve(notificationResponse);
    }
    if (path === '/notifications/read-all' && options.method === 'PATCH') {
      return Promise.resolve({ updated: 2 });
    }
    if (path === '/notifications/deadline-7/read' && options.method === 'PATCH') {
      return new Promise((resolve) => {
        mockResolveReadRequest = resolve;
      });
    }
    if (path.startsWith('/notifications/') && options.method === 'DELETE') {
      return Promise.resolve(undefined);
    }
    return Promise.reject(new Error(`Unexpected mocked API request: ${path}`));
  });
});

afterEach(async () => {
  await cleanup();
  expect(mockBlockedFetch).not.toHaveBeenCalled();
});

test('formats unread badge counts, including the hidden and capped states', () => {
  expect(formatUnreadNotificationCount(0)).toBeNull();
  expect(formatUnreadNotificationCount(-1)).toBeNull();
  expect(formatUnreadNotificationCount(1)).toBe('1');
  expect(formatUnreadNotificationCount(99)).toBe('99');
  expect(formatUnreadNotificationCount(100)).toBe('99+');
});

test('renders all three reminders and filters them by read status', async () => {
  const view = await renderAlertsScreen();

  expect(await view.findByText('Closes in 7 days')).toBeTruthy();
  expect(view.getByText('Closes in 3 days')).toBeTruthy();
  expect(view.getByText('Closes tomorrow')).toBeTruthy();
  expect(mockAuthenticatedApiRequest).toHaveBeenCalledWith('/notifications?limit=100');
  expect(mockUnreadCount).toBe(2);

  await fireEvent.press(view.getByRole('button', { name: 'Unread' }));
  expect(view.getByText('Closes in 7 days')).toBeTruthy();
  expect(view.queryByText('Closes in 3 days')).toBeNull();
  expect(view.getByText('Closes tomorrow')).toBeTruthy();

  await fireEvent.press(view.getByRole('button', { name: 'Read' }));
  expect(view.queryByText('Closes in 7 days')).toBeNull();
  expect(view.getByText('Closes in 3 days')).toBeTruthy();
  expect(view.queryByText('Closes tomorrow')).toBeNull();

  await fireEvent.press(view.getByRole('button', { name: 'All' }));
  expect(view.getByText('Closes in 7 days')).toBeTruthy();
  expect(view.getByText('Closes in 3 days')).toBeTruthy();
  expect(view.getByText('Closes tomorrow')).toBeTruthy();
});

test('mark all read moves every reminder into the Read filter', async () => {
  const view = await renderAlertsScreen();
  await view.findByText('Closes in 7 days');

  await fireEvent.press(view.getByRole('button', { name: 'Mark all read' }));
  await waitFor(() => {
    expect(mockAuthenticatedApiRequest).toHaveBeenCalledWith(
      '/notifications/read-all',
      { method: 'PATCH' },
    );
  });
  expect(mockUnreadCount).toBe(0);

  await fireEvent.press(view.getByRole('button', { name: 'Unread' }));
  expect(await view.findByText('No unread notifications')).toBeTruthy();

  await fireEvent.press(view.getByRole('button', { name: 'Read' }));
  expect(view.getByText('Closes in 7 days')).toBeTruthy();
  expect(view.getByText('Closes in 3 days')).toBeTruthy();
  expect(view.getByText('Closes tomorrow')).toBeTruthy();
});

test('deleting one unread reminder decreases the badge count and leaves other reminders visible', async () => {
  const view = await renderAlertsScreen();
  await view.findByText('Closes in 7 days');

  await fireEvent.press(
    view.getByRole('button', { name: 'Delete notification: Closes in 7 days' }),
  );
  await fireEvent.press(view.getByRole('button', { name: 'Delete notification', exact: true }));

  await waitFor(() => {
    expect(mockAuthenticatedApiRequest).toHaveBeenCalledWith(
      '/notifications/deadline-7',
      { method: 'DELETE' },
    );
    expect(view.queryByText('Closes in 7 days')).toBeNull();
    expect(mockUnreadCount).toBe(1);
  });
  expect(view.getByText('Closes in 3 days')).toBeTruthy();
  expect(view.getByText('Closes tomorrow')).toBeTruthy();
});

test('tapping an unread reminder marks it read before navigating to its opportunity', async () => {
  const view = await renderAlertsScreen();
  await view.findByText('Closes in 7 days');

  await fireEvent.press(view.getByRole('button', {
    name: 'DEADLINE REMINDER: Closes in 7 days, unread',
  }));
  await waitFor(() => {
    expect(mockAuthenticatedApiRequest).toHaveBeenCalledWith(
      '/notifications/deadline-7/read',
      { method: 'PATCH' },
    );
  });
  expect(mockRouterPush).not.toHaveBeenCalled();
  expect(mockResolveReadRequest).toBeDefined();

  mockResolveReadRequest({
    notification: {
      ...notificationResponse.items[0],
      readAt: '2026-11-24T12:00:00.000Z',
    },
  });

  await waitFor(() => {
    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/opportunity/[id]',
      params: { id: 'opportunity-7' },
    });
    expect(mockUnreadCount).toBe(1);
    expect(view.getByRole('button', {
      name: 'DEADLINE REMINDER: Closes in 7 days',
    })).toBeTruthy();
  });
});
