import { render, screen, fireEvent } from '@testing-library/react-native';

// The privacy policy screen. It exists because App Store Connect needs a publicly reachable
// privacy policy URL and the web export publishes this route as /privacy — so the test locks the
// claims the App Privacy questionnaire is answered against: the four collected things, the
// no-selling / no-tracking stance, the in-app delete path, and a reachable contact.
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true }) }));

const mockContactSupport = jest.fn();
jest.mock('../lib/support', () => ({
  contactSupport: (...a: any[]) => mockContactSupport(...a),
  SUPPORT_EMAIL: 'hello@getgo.app',
}));

import PrivacyScreen from '../app/privacy';

beforeEach(() => mockContactSupport.mockClear());

describe('PrivacyScreen', () => {
  it('states the no-selling, no-cross-app-tracking stance', () => {
    render(<PrivacyScreen />);
    expect(screen.getByText(/don’t track you across other apps/)).toBeTruthy();
    expect(screen.getByText(/don’t sell or rent your data/)).toBeTruthy();
  });

  it('discloses each category the app actually collects', () => {
    render(<PrivacyScreen />);
    expect(screen.getByText(/your email/)).toBeTruthy();
    expect(screen.getByText(/your handle, quests, captions and photos/)).toBeTruthy();
    expect(screen.getByText(/roughly where a quest happened/)).toBeTruthy();
    expect(screen.getByText(/an anonymous id/)).toBeTruthy();
  });

  it('points at the in-app account deletion path', () => {
    render(<PrivacyScreen />);
    expect(screen.getByText(/settings →/)).toBeTruthy();
  });

  it('explains account-scoped local post recovery and its retention on sign-out', () => {
    render(<PrivacyScreen />);
    expect(screen.getByText(/before sending a post, we keep its text/)).toBeTruthy();
    expect(screen.getByText(/signing out alone doesn’t clear it/)).toBeTruthy();
  });

  it('publishes a contact that opens mail when tapped', () => {
    render(<PrivacyScreen />);
    fireEvent.press(screen.getByText('hello@getgo.app'));
    expect(mockContactSupport).toHaveBeenCalled();
  });
});
