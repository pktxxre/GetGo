import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts, Fraunces_400Regular, Fraunces_500Medium } from '@expo-google-fonts/fraunces';
import { SchibstedGrotesk_400Regular, SchibstedGrotesk_600SemiBold } from '@expo-google-fonts/schibsted-grotesk';
import { MartianMono_500Medium } from '@expo-google-fonts/martian-mono';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { color } from '../theme/tokens';
import { ErrorBoundary } from '../components/shell/ErrorBoundary';
import { OfflineBanner } from '../components/shell/OfflineBanner';
import { SessionProvider } from '../lib/auth';
import { FeedListProvider } from '../lib/feedList';
import { useAnalytics } from '../hooks/useAnalytics';

/**
 * Renders nothing — it exists only to run the funnel hook *inside* <SessionProvider>, which is
 * where useSession() is reachable (T19). A component rather than a hook call in RootLayout
 * because the provider is RootLayout's own child.
 */
function AnalyticsTracker() {
  useAnalytics();
  return null;
}

/**
 * Anchor every deep link on the front door. Without this, a cold link straight into a quest
 * (the TikTok arrival — the common case, not the edge case) makes that quest the only screen on
 * the stack: it can't present as a sheet because there is nothing to present over, and `back`
 * has nowhere to go. With `index` as the initial route the feed is always underneath, so the
 * quest is a sheet on every path and the back control always lands somewhere real.
 */
export const unstable_settings = { initialRouteName: 'index' };

// Keep the native splash up until the typefaces are ready — without this the first paint lands
// in system SF and visibly reflows to Fraunces/Schibsted/Martian Mono once they load. The keys
// here MUST match theme/tokens.ts `font` exactly, or a fontFamily silently falls back to SF.
SplashScreen.preventAutoHideAsync().catch(() => {});

// DESIGN.md → Accessibility floor: visible focus on web. The browser default ring is blue,
// which is off-palette (and biro blue is reserved for saved state). Ink keeps focus obvious
// without a third accent. Keyboard-only via :focus-visible, so taps don't draw a ring.
if (Platform.OS === 'web' && typeof document !== 'undefined' && !document.getElementById('getgo-focus')) {
  const style = document.createElement('style');
  style.id = 'getgo-focus';
  style.textContent = `:focus-visible { outline: 2px solid ${color.ink}; outline-offset: 2px; }`;
  document.head.appendChild(style);
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Fraunces_400Regular,
    Fraunces_500Medium,
    SchibstedGrotesk_400Regular,
    SchibstedGrotesk_600SemiBold,
    MartianMono_500Medium,
  });

  useEffect(() => {
    // Reveal once fonts are in — or if they failed, so a font CDN hiccup never bricks launch
    // (the app degrades to system fonts rather than an eternal splash).
    if (fontsLoaded || fontError) SplashScreen.hideAsync().catch(() => {});
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) return null; // splash stays up; nothing renders in SF

  return (
    <>
      <StatusBar style="dark" />
      {/* One boundary over the whole nav tree: a render error anywhere shows `crashed`
          instead of a white screen, and resets on route change (S5). */}
      <ErrorBoundary>
        {/* Auth session is app-wide: the feed reads as anon, a save prompts for identity. */}
        <SessionProvider>
          {/* The funnel instrument (T19) — counts the arrival and the sign-in that converts it.
              Renders nothing and never blocks; see lib/analytics.ts. */}
          <AnalyticsTracker />
          {/* Banner above the Stack: losing signal keeps the loaded content and slides a strip
              in, rather than blanking the screen (SHELL_SPEC S7). */}
          {/* Insets are read by the front door's fixed chrome and the floating bottom nav.
              Mounted explicitly rather than relying on the navigator to provide one. */}
          <FeedListProvider>
          <SafeAreaProvider>
            <View style={{ flex: 1, backgroundColor: color.ground }}>
              <OfflineBanner />
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: color.ground },
                  // No dark mode at launch — one ground, done properly (DESIGN.md).
                  animation: 'fade',
                }}
              >
                {/* Quest detail is a sheet, not a page. It rises over the feed and is dismissed
                    by dragging it back down — the interaction from the Pinterest reference, and
                    the reason the feed stays visible behind it. iOS gives the drag-to-dismiss
                    and the rounded top corners natively with this presentation; the in-sheet
                    back control is still there for anyone who doesn't discover the gesture. */}
                <Stack.Screen
                  name="quest/[id]"
                  options={{
                    presentation: 'transparentModal',
                    // The sheet animates itself: it flies the tapped photograph out of the grid
                    // and fades its own backdrop up behind it. A native slide on top of that
                    // would be two transitions fighting over the same 200ms.
                    animation: 'none',
                    // Transparent so the feed is visible underneath while the photo is still
                    // in flight; the screen paints its own bone backdrop as the zoom lands.
                    contentStyle: { backgroundColor: 'transparent' },
                  }}
                />
              </Stack>
            </View>
          </SafeAreaProvider>
          </FeedListProvider>
        </SessionProvider>
      </ErrorBoundary>
    </>
  );
}
