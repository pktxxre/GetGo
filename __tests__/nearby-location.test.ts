const mockPermission = jest.fn();
const mockPosition = jest.fn();
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: (...a: any[]) => mockPermission(...a),
  getCurrentPositionAsync: (...a: any[]) => mockPosition(...a),
}));
import { Platform } from 'react-native';
import { getCoords } from '../lib/location';
beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'web');
  mockPermission.mockReset().mockResolvedValue({ granted: true });
  mockPosition.mockReset().mockResolvedValue({ coords: { longitude: -0.1, latitude: 51.5 } });
});
afterEach(() => { jest.restoreAllMocks(); });
it('requests a fresh browser fix, overriding Expo’s indefinitely cached position default', async () => {
  expect(await getCoords()).toEqual({ lon: -0.1, lat: 51.5 });
  expect(mockPosition).toHaveBeenCalledWith({ accuracy: 3, maximumAge: 0 });
});
it('does not request a position when permission is denied', async () => {
  mockPermission.mockResolvedValueOnce({ granted: false });
  expect(await getCoords()).toBeNull();
  expect(mockPosition).not.toHaveBeenCalled();
});
it('keeps unavailable GPS as the inline needs-location path', async () => {
  mockPosition.mockRejectedValueOnce(new Error('unavailable'));
  expect(await getCoords()).toBeNull();
});

it('leaves native position options unchanged', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await getCoords();
  expect(mockPosition).toHaveBeenCalledWith({ accuracy: 3 });
});
