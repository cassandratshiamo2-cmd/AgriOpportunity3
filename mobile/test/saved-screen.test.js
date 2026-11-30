let mockFocusVersion = 0;
const mockAuthenticatedApiRequest = jest.fn();
const mockUser = {
  id: 'saved-screen-test-user',
  email: 'saved-test@example.invalid',
  role: 'user',
  createdAt: '2026-01-01T00:00:00.000Z',
};

jest.mock('expo-router', () => {
  const React = require('react');
  return {
    useRouter: () => ({ push: jest.fn() }),
    useFocusEffect: (callback) => React.useEffect(callback, [callback, mockFocusVersion]),
  };
});

jest.mock('@/services/auth-context', () => ({
  useAuth: () => ({ user: mockUser }),
}));

jest.mock('@/services/api', () => ({
  authenticatedApiRequest: (...args) => mockAuthenticatedApiRequest(...args),
}));

jest.mock('@/constants/agrio-design', () => ({
  AgriColors: {
    canvas: '#fff',
    burgundy: '#fff',
    sand: '#fff',
    success: '#fff',
    text: '#fff',
    muted: '#fff',
    forest: '#fff',
    paper: '#fff',
    border: '#fff',
    darkBrown: '#fff',
    harvest: '#fff',
  },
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
      hairlineWidth: 1,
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

const React = require('react');
const { act, cleanup, render, waitFor } = require('@testing-library/react-native');
const SavedScreen = require('../src/app/(tabs)/saved').default;
const opportunity = {
  id: 'opportunity-1',
  category: 'Bursary',
  title: 'Agriculture study grant',
  organisation: 'Agri Foundation',
  location: 'Limpopo',
  closingDate: '2099-12-31',
};

function renderSavedScreen() {
  return render(React.createElement(SavedScreen));
}

function refocus(view) {
  mockFocusVersion += 1;
  view.rerender(React.createElement(SavedScreen));
}

beforeEach(() => {
  mockFocusVersion = 0;
  mockAuthenticatedApiRequest.mockReset();
});

afterEach(async () => {
  await cleanup();
});

test('refreshes on focus after saving or unsaving and renders duplicate opportunities once', async () => {
  mockAuthenticatedApiRequest
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({
      items: [
        { savedAt: '2026-11-30T00:00:00.000Z', opportunity },
        { savedAt: '2026-11-29T00:00:00.000Z', opportunity },
      ],
    })
    .mockResolvedValueOnce({ items: [] });

  const view = await renderSavedScreen();
  expect(await view.findByText('Your saved opportunities will appear here')).toBeTruthy();

  await act(async () => refocus(view));
  await waitFor(() => {
    expect(view.getAllByText('Agriculture study grant')).toHaveLength(1);
  });

  await act(async () => refocus(view));
  expect(await view.findByText('Your saved opportunities will appear here')).toBeTruthy();
  expect(mockAuthenticatedApiRequest).toHaveBeenCalledTimes(3);
});
