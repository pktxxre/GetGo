// Jest global setup.
//
// AsyncStorage is a native module (null under Jest's node runtime), so any test that imports
// lib/supabase — directly or transitively — would fail at import. The library ships an
// official in-memory mock for exactly this; wire it in once, globally, so the Supabase client
// constructs cleanly in tests. This mocks storage only; it doesn't change what the tests prove.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// Safe-area insets are a native measurement; under Jest there is no provider and
// `useSafeAreaInsets()` throws "No safe area value available". The front door's fixed chrome,
// the floating bottom nav and the quest sheet's hero all read insets, so wire the library's
// official mock in globally. It reports a fixed, non-zero inset, which is what a real device
// does — tests that assert layout still see a realistic value.
// The shipped mock hangs everything off a `default` export, so it has to be unwrapped —
// requiring it directly leaves `useSafeAreaInsets` undefined and the error just changes shape.
jest.mock('react-native-safe-area-context', () => {
  const mock = require('react-native-safe-area-context/jest/mock');
  return mock.default ?? mock;
});
