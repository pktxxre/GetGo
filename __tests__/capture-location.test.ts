const mockPermission = jest.fn();
const mockPosition = jest.fn();
const mockGeocode = jest.fn();
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: (...args: any[]) => mockPermission(...args),
  getCurrentPositionAsync: (...args: any[]) => mockPosition(...args),
  reverseGeocodeAsync: (...args: any[]) => mockGeocode(...args),
}));
import { Platform } from 'react-native';
import { captureLocation } from '../lib/location';

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'web');
  mockPermission.mockReset().mockResolvedValue({ granted: true });
  mockPosition.mockReset().mockResolvedValue({ coords: { latitude: 51.5, longitude: -0.07 } });
  mockGeocode.mockReset().mockResolvedValue([{ district: 'Shoreditch' }]);
});
afterEach(() => jest.restoreAllMocks());

it('explicit browser capture requests a fresh fix rather than an indefinitely cached position', async () => {
  expect(await captureLocation()).toEqual({ lat: 51.5, lon: -0.07, neighbourhood: 'Shoreditch' });
  expect(mockPermission).toHaveBeenCalledTimes(1);
  expect(mockPosition).toHaveBeenCalledWith({ accuracy: 3, maximumAge: 0 });
  expect(mockGeocode).toHaveBeenCalledWith({ latitude: 51.5, longitude: -0.07 });
});

it('keeps native foreground permission and balanced position options unchanged', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await captureLocation();
  expect(mockPermission).toHaveBeenCalledTimes(1);
  expect(mockPosition).toHaveBeenCalledWith({ accuracy: 3 });
});

it('denial never reads GPS or sends coordinates to the geocoder', async () => {
  mockPermission.mockResolvedValue({ granted: false });
  expect(await captureLocation()).toBeNull();
  expect(mockPosition).not.toHaveBeenCalled();
  expect(mockGeocode).not.toHaveBeenCalled();
});

it('a failed GPS fix stays optional and never reverse-geocodes', async () => {
  mockPosition.mockRejectedValue(new Error('GPS unavailable'));
  expect(await captureLocation()).toBeNull();
  expect(mockGeocode).not.toHaveBeenCalled();
});

it('a geocoder failure preserves the exact captured coordinates with no invented label', async () => {
  mockGeocode.mockRejectedValue(new Error('geocoder offline'));
  expect(await captureLocation()).toEqual({ lat: 51.5, lon: -0.07, neighbourhood: null });
});

it('an empty geocoder result still preserves the captured coordinates', async () => {
  mockGeocode.mockResolvedValue([]);
  expect(await captureLocation()).toEqual({ lat: 51.5, lon: -0.07, neighbourhood: null });
});
