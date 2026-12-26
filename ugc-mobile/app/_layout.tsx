// One module per weight: the package root requires all seven, and every font a
// bundle requires ships inside the app binary.
import { BricolageGrotesque_700Bold } from '@expo-google-fonts/bricolage-grotesque/700Bold';
import { BricolageGrotesque_800ExtraBold } from '@expo-google-fonts/bricolage-grotesque/800ExtraBold';
import { DarkTheme, DefaultTheme, ThemeProvider } from '@/lib/navigation-hooks';
import { QueryClient, QueryClientProvider, focusManager, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { useFonts } from 'expo-font';
import { ObserveRoot } from 'expo-observe';
import { Stack, router, usePathname, type ErrorBoundaryProps } from 'expo-router';
import { LucideProvider } from 'lucide-react-native';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import 'react-native-reanimated';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ActionSheetHost } from '@/components/action-sheet';
import { DialogHost } from '@/components/dialog';
import { FirstOpenIntroHost } from '@/components/first-open-intro-host';
import { LaunchSplash } from '@/components/launch-splash';
import { OnboardingServerSync } from '@/components/onboarding-server-sync';
import { MediaZoomFlightLayer, noteRootScreenTransitionEnd, noteRootScreenTransitionStart } from '@/components/media-zoom';
import { noteRootScreenSettled, PushedScreenRail, ShellStack } from '@/components/pushed-screen-shell';
import { ZoomPostChrome, ZoomPostPreparer } from '@/components/zoom-post-chrome';
import { InviteInstallHandoff } from '@/components/invite-install-handoff';
import { OverlayHost } from '@/components/overlay-host';
import { WelcomeCreditsPopup } from '@/components/welcome-credits-popup';
import { PublicIdentitySheetHost } from '@/components/public-identity-sheet';
import { SaverNoticeBar, SaverNoticeSync } from '@/components/saver-notice-bar';
import { RecipeUnlockedNotice } from '@/components/recipe-unlocked-notice';
import { menuArrivalAnimation, noteRootScreenShown } from '@/lib/menu-screen-arrival';
import { SideInsetsProvider } from '@/lib/side-insets-provider';
import { WindowControlsSafeArea } from '@/lib/window-controls-provider';
import { createSideMenuStore, SideMenuHostContext } from '@/lib/side-menu-host';
import { SignOutOverlay } from '@/components/sign-out-overlay';
import { UpdateReadySheet } from '@/components/update-ready-sheet';
import { RootSideMenu } from '@/components/workspace-side-menu';
import { AppErrorBoundary, AppErrorFallback, screenErrorLayout } from '@/components/app-error-boundary';
import { useIapLaunchConfiguration } from '@/lib/use-iap-launch-configuration';
import { isUpdatePromptPlace } from '@/lib/app-update-policy';
import { useOtaUpdateGate } from '@/lib/use-ota-update-gate';
import { useRootRemountReload } from '@/lib/root-remount-reload-native';
import {
  setAccountDeletingHandler,
  setSessionMergedHandler,
  setSessionRejectedHandler,
  setUpgradeRequiredHandler,
} from '@/lib/api-client';
import { ACCOUNT_DELETION_SCHEDULED_NOTICE, AuthProvider, useAuth } from '@/lib/auth';
import { showMessageDialog } from '@/lib/dialog';
import { invalidateActiveGenerations } from '@/lib/active-generations';
import { flushShowcaseFeedEventsBeforeRefresh } from '@/lib/feed-event-queue';
import { installRankedFirstPageDrain } from '@/lib/feed-ranked-page-drain';
import { announceGenerationSettledPush, isGenerationSettledPush } from '@/lib/generation-settled-push';
import { notificationBadgeQueryKey } from '@/lib/notification-badge';
import { CREATOR_PAYOUTS_QUERY_KEY } from '@/lib/use-creator-payout-state';
import { isAppVersionBelowMinimum } from '@/lib/app-compatibility';
import { readAppVersionParts } from '@/lib/app-version-label';
import { subscribeToAppForeground } from '@/lib/app-foreground';
import { WindowShellProvider } from '@/lib/app-shell-provider';
import {
  configureClientErrorStore,
  installGlobalErrorHandlers,
  reportClientError,
  setClientErrorReporter,
} from '@/lib/client-error-report';
import { createClientErrorStore } from '@/lib/client-error-store';
import { setMediaDiagnosticsReporter } from '@/lib/media-diagnostics';
import {
  readPlaybackDevice,
  readPlaybackNetwork,
  readPlaybackWindowWidth,
  subscribeToPlaybackWindow,
} from '@/lib/playback-device';
import { setPlaybackMetricsReporter } from '@/lib/playback-metrics';
import { hasAppleZoomParam } from '@/lib/apple-zoom';
import { isAppleZoomAvailable } from '@/lib/apple-zoom-available';
import { isLaunchSplashCovering, markLaunchRouteSettled, subscribeLaunchSplash } from '@/lib/launch-splash';
import { isReelBackdropShown, subscribeToReelBackdrop } from '@/lib/reel-backdrop';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { useReducedMotion } from '@/lib/motion';
import { openTappedNotification, subscribeToNotificationResponses, subscribeToNotificationsReceived } from '@/lib/notifications';
import { isFirstOpenIntroShowing, subscribeFirstOpenIntro } from '@/lib/first-open-intro';
import { OnboardingProvider, appOpenTracker, sendAppOpenedEvent, useOnboarding } from '@/lib/onboarding';
import { installMediaQueryRetention, pruneInactiveMediaQueries } from '@/lib/media-query-retention';
import { preloadPersistedAccountState } from '@/lib/persisted-account-state';
import { restorePersistedHomeFeed } from '@/lib/persisted-home-feed';
import { restorePersistedHomeShelf } from '@/lib/persisted-home-shelf';
import { reportStartupMilestone } from '@/lib/startup-interactive';
import {
  onboardingAnimation,
  STARTUP_VERSION_CHECK_FALLBACK_MS,
  type StartupVersionCheckStatus,
} from '@/lib/startup-readiness';
import { hydrateAiDataConsent } from '@/lib/ai-data-consent';
import { hydrateContentPolicy } from '@/lib/content-policy';
import { hydrateAppearancePreference, useResolvedColorScheme } from '@/lib/appearance';
import { hydrateSidebarPreference } from '@/lib/sidebar-preference';
import { markDisplayFontLoaded } from '@/lib/display-font-ready';
import { SEARCH_ENTRANCE } from '@/lib/search-entrance';
import { useNavigationBarSurface } from '@/lib/system-bars';
import { appTheme, mediaColors, themes, type AppTheme } from '@/lib/theme';
import { ThemeScope, useAppTheme } from '@/lib/theme-context';
import type { MobileNotificationType } from '@/lib/types';
import { loadWelcomePromise } from '@/lib/welcome-promise';

/**
 * The route boundary expo-router draws when the layout itself throws: the app's own (audit
 * 2026-11-27), with expo-router's Try again and without its raw message. The navigator's errors
 * meet `AppErrorBoundary` first, which reports them with their component stack.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    reportClientError(error, { fatal: false });
  }, [error]);
  return <AppErrorFallback onRetry={() => void retry()} />;
}

export const unstable_settings = {
  initialRouteName: '(tabs)',
};

// The display face arrives from the bundle in a few frames; the launch splash
// holds the app back until then (see RootLayoutNav), and
// FONT_SPLASH_FALLBACK_MS guarantees it never hangs on it. The native splash
// stays up until components/launch-splash.tsx has drawn its own first frame.
const FONT_SPLASH_FALLBACK_MS = 1200;
// The app's error reporting (lib/client-error-report.ts), from launch: the global JS error handler
// and Hermes's unhandled-rejection tracker, both handing errors to the one reporter. Here because
// this module loads eagerly; inline requires would install them late anywhere else.
// A fatal error's report is kept on the device and sent at the next launch: the route it happened
// on is the one the ClientErrorCoordinator last saw.
let clientErrorRoute: string | null = null;
function readClientErrorContext() {
  const { version, update } = readAppVersionParts();
  return {
    route: clientErrorRoute,
    appVersion: version,
    updateId: update,
    platform: Platform.OS === 'ios' ? 'ios' as const : 'android' as const,
  };
}
configureClientErrorStore(createClientErrorStore(), readClientErrorContext);
installGlobalErrorHandlers({
  errorUtils: (globalThis as { ErrorUtils?: Parameters<typeof installGlobalErrorHandlers>[0]['errorUtils'] }).ErrorUtils,
  hermes: (globalThis as { HermesInternal?: Parameters<typeof installGlobalErrorHandlers>[0]['hermes'] }).HermesInternal,
});
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
// Android fades the native splash out over 400 ms by default, and iOS cuts.
// The launch splash draws the same picture beneath it and then moves, so the
// hand-over has to be a cut on both, or the clip plays under a ghost of it.
try {
  SplashScreen.setOptions({ duration: 0, fade: false });
} catch {
  // A native module without setOptions keeps its own exit.
}

/** A post's rail, caption and controls, drawn in the window it grows in (`ZoomStill.post`). */
function renderZoomPost(post: ImmersivePreviewItem) {
  return <ZoomPostChrome post={post} />;
}

/**
 * The navigator's own animation for the reel screen. Android: none, the zoom is
 * its whole transition (see the viewer screen below). iOS: the short fade a reel
 * arrives and leaves under — except when it is pushed under a tile's picture
 * that already fills the screen. A fade there plays unseen beneath the picture
 * and only holds back the reel's reveal until it ends (the reel may not be
 * uncovered while it is still translucent), which kept the rail and caption off
 * an iPhone 16e's screen some 200 ms after everything was ready. Read when the
 * reel is pushed; the viewer puts the fade back for the ways it leaves.
 */
function viewerAnimation(params: object | undefined): 'none' | 'fade' | 'default' {
  if (Platform.OS === 'android') return 'none';
  // iOS 18: a reel opened from a tile arrives by UIKit's own zoom transition
  // (lib/apple-zoom.ts), which react-native-screens leaves to UIKit only under
  // its default animation — any other is an animator of its own, and the pop
  // would run it instead of the zoom back into the tile. A reel opened any
  // other way — a deep link, a notification, a device before iOS 18 — fades.
  return hasAppleZoomParam(params) ? 'default' : 'fade';
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 1000 * 45,
    },
  },
});

installMediaQueryRetention(queryClient);

// A For you page one, from any reader, waits for the feed events queued so far
// to be recorded (1.5 s at most): it can start a ranked session whose seen
// check reads them. Installed here, where launch-time wiring is never late.
installRankedFirstPageDrain(flushShowcaseFeedEventsBeforeRefresh);
AppState.addEventListener('memoryWarning', () => pruneInactiveMediaQueries(queryClient, true));

// The For You page the last launch saved goes back into the cache while the
// rest of the app starts, so a returning launch draws posts rather than
// skeletons once the session is restored. See lib/persisted-home-feed.
void restorePersistedHomeFeed(queryClient);
// And the "Make this" shelf above it, under the identity it was saved for
// (lib/persisted-home-shelf).
void restorePersistedHomeShelf(queryClient);
// Whether guests here may be promised the welcome credits, read before Home
// draws its top bar (lib/welcome-promise).
void loadWelcomePromise();
// The account's last known balance, profile and counts are read off the device
// now too, so they are in hand by the time the stored session names the account
// they belong to. See lib/persisted-account-state.
void preloadPersistedAccountState();

// Progress indicators: "perform automatic updates periodically — don't make
// people manually refresh". React Query's focus refetch is inert on native
// until the app's foreground state is wired to it; with the 45s staleTime
// above, returning to the app refreshes what has actually gone stale and
// nothing else.
AppState.addEventListener('change', (state) => {
  focusManager.setFocused(state === 'active');
});

// The saved Settings → Appearance choice is read while the splash is still up
// (the launch splash holds the app back on it beside the fonts), so an app set
// to Light on a dark phone never shows a dark first frame.
const appearanceHydration = hydrateAppearancePreference();

// Whether the sidebar was folded to the rail on a tablet or an unfolded phone
// (lib/sidebar-preference.ts), read beside the Appearance choice and held for
// by the same splash, so the tabs open on the navigation they were left with
// and never swap the sidebar for the rail in front of anyone.
const sidebarHydration = hydrateSidebarPreference();

// Read at launch, so a person who has already allowed AI data sharing gets no
// wait at all when they first tap Generate. The splash does not wait on it.
void hydrateAiDataConsent();
// Same for the community rules, so the creation screens never flash them past
// someone who already agreed (`ContentPolicyGate`).
void hydrateContentPolicy();

function navigationThemeFor(theme: AppTheme) {
  const base = theme.scheme === 'dark' ? DarkTheme : DefaultTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: theme.colors.primary,
      background: theme.colors.background,
      card: theme.colors.panel,
      text: theme.colors.text,
      border: theme.colors.border,
      notification: theme.colors.danger,
    },
  };
}

/**
 * Black behind the navigator while a pop reveals a reel, so the rounded
 * corners iOS 26 draws a revealed screen with show black around the dark reel
 * rather than the app's light ground (lib/reel-backdrop.ts).
 * Android opens the reel as a transparent modal over a drawn screen, where
 * the ground never shows.
 */
function ReelBackdrop() {
  const shown = useSyncExternalStore(subscribeToReelBackdrop, isReelBackdropShown);
  if (Platform.OS !== 'ios' || !shown) return null;
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: mediaColors.mediaGround }]} />;
}

function RootLayout() {
  // Android can rebuild the activity inside a live process and run this root a
  // second time in the same JS runtime; on the store app the next post opened
  // from a tile then stuck behind an invisible reel. The cause inside the app
  // is not known, a fresh process is fine, so a second mount reloads the JS
  // once (lib/root-remount-reload.ts; archive/perf-loop-2026-11-24/activity-recreate-freeze/).
  useRootRemountReload();
  return <RootLayoutNav />;
}

export default ObserveRoot.wrap(RootLayout);

function RootLayoutNav() {
  const reducedMotion = useReducedMotion();
  const [fontsLoaded, fontError] = useFonts({ BricolageGrotesque_700Bold, BricolageGrotesque_800ExtraBold });
  const [storedChoicesReady, setStoredChoicesReady] = useState(false);
  const scheme = useResolvedColorScheme();
  const theme = themes[scheme];
  // The first-open intro covers the app; screen readers skip what is beneath.
  const introShowing = useSyncExternalStore(subscribeFirstOpenIntro, isFirstOpenIntroShowing, isFirstOpenIntroShowing);
  // Android's navigation bar icons follow the app's scheme; a dark surface
  // above (the reel) takes over while it is in front.
  useNavigationBarSurface(scheme);

  useEffect(() => {
    let active = true;
    void Promise.all([appearanceHydration, sidebarHydration]).then(() => {
      if (active) setStoredChoicesReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Whether the ☰ menu is open: held here, above every screen, for Home and
  // Explore to open and the root to draw (lib/side-menu-host.ts).
  const [sideMenu] = useState(createSideMenuStore);

  // The launch splash holds the app back until the faces, the stored
  // appearance and the sidebar's folded choice are in, as the native splash
  // used to: the first screen never swaps fonts, schemes or navigation in
  // front of anyone. A face that never arrives holds
  // it no longer than FONT_SPLASH_FALLBACK_MS.
  const [fontWaitOver, setFontWaitOver] = useState(false);
  const shellReady = storedChoicesReady && (fontsLoaded || Boolean(fontError) || fontWaitOver);

  // The screens below render before the faces load. Text drawn by then is in
  // the system face, and on Android stays so until it is drawn again: what is
  // on screen from launch keys itself on this (`lib/display-font-ready.ts`).
  useEffect(() => {
    if (fontsLoaded) markDisplayFontLoaded();
  }, [fontsLoaded]);

  useEffect(() => {
    if (fontsLoaded || fontError) return;
    const fallback = setTimeout(() => setFontWaitOver(true), FONT_SPLASH_FALLBACK_MS);
    return () => clearTimeout(fallback);
  }, [fontError, fontsLoaded]);

  return (
    <ThemeScope scheme={scheme}>
    <QueryClientProvider client={queryClient}>
      {/* One stroke weight for every interface icon in the app (HIG Icons).
          Call sites choose a size; the weight is never passed per-icon. */}
      <LucideProvider strokeWidth={appTheme.icon.stroke}>
      <AuthProvider>
        <OnboardingProvider>
          <NotificationResponseCoordinator />
          <OnboardingServerSync />
          <StartupCoordinator />
          <UpgradeRequiredCoordinator />
          <SessionMergedCoordinator />
          <SessionRejectedCoordinator />
          <AccountDeletingCoordinator />
          <IapLaunchCoordinator shellReady={shellReady} />
          <ClientErrorCoordinator />
          <AppOpenCoordinator />
          <MediaDiagnosticsCoordinator />
          <SaverNoticeSync />
          <SafeAreaProvider>
            <WindowControlsSafeArea>
            {/* The window's side insets for every screen, sheet and overlay
                below (W8, lib/side-insets-context.ts). The top above them is
                clear of iPadOS 26's window controls while they show
                (lib/window-controls-safe-area.ts). */}
            <SideInsetsProvider>
            <ThemeProvider value={navigationThemeFor(theme)}>
              <GestureHandlerRootView
                style={{ flex: 1 }}
                accessibilityElementsHidden={introShowing}
                importantForAccessibility={introShowing ? 'no-hide-descendants' : 'auto'}
              >
              <View style={{ flex: 1, backgroundColor: theme.colors.app }}>
                <ReelBackdrop />
                {/* Light icons on the dark scheme, dark icons on paper. The reel
                    mounts its own light-content bar above this one while it is
                    open, because it stays dark in both schemes. */}
                <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
                {/* Above the navigator so a hosted surface can cover the tab
                    bar, and inside the app's own window so keyboard avoidance
                    reaches it — which a React Native Modal cannot offer on
                    Android. */}
                <OverlayHost>
                <ActionSheetHost />
                <DialogHost />
                <PublicIdentitySheetHost />
                <OtaUpdateCoordinator />
                <SignOutOverlay />
                <SideMenuHostContext.Provider value={sideMenu}>
                {/* The window's shell: where the tabs have the rail or the sidebar,
                    a pushed screen opens beside it (components/pushed-screen-shell.tsx). */}
                <WindowShellProvider>
                <AppErrorBoundary>
                <ShellStack
                screenLayout={screenErrorLayout}
                // Each screen inside an error boundary of its own, so one that throws shows the
                // error page with the navigator still up (components/app-error-boundary.tsx).
                // A screen coming back as a reel's pop begins: the cue for a
                // picture closing into it to uncover it (components/media-zoom.tsx).
                // And that screen back for good as the pop ends: the cue for the
                // tile the reel closed into to draw itself again.
                // A screen shown, as the native side reports it: what the ☰ menu
                // waits for before it leaves over a screen it opened
                // (lib/root-screen-arrivals.ts). That screen's param then comes
                // off, so its Back animates (lib/menu-screen-arrival.ts).
                screenListeners={({ navigation, route }) => ({
                  transitionStart: noteRootScreenTransitionStart,
                  transitionEnd: (event) => {
                    noteRootScreenTransitionEnd(event);
                    noteRootScreenShown(event, route, navigation);
                    noteRootScreenSettled(event, route.name);
                  },
                })}
                screenOptions={({ route }) => ({
                  // A ☰ row's screen arrives with no animation, under the menu,
                  // which then leaves over it: Home never shows between the two.
                  animation: reducedMotion ? 'none' : menuArrivalAnimation(route.params, 'default'),
                  gestureEnabled: true,
                  headerBackButtonDisplayMode: 'minimal',
                  headerShadowVisible: false,
                  headerStyle: { backgroundColor: theme.colors.background },
                  headerTintColor: theme.colors.text,
                  headerTitleStyle: { fontWeight: '700' },
                  contentStyle: { backgroundColor: theme.colors.background },
                })}
              >
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                {/* A fresh install is sent here from home at launch, where a
                    fade would only show home beneath it: that entry carries
                    its own param and arrives without one. */}
                <Stack.Screen
                  name="onboarding"
                  options={({ route }) => ({
                    headerShown: false,
                    gestureEnabled: false,
                    animation: reducedMotion ? 'none' : onboardingAnimation(route.params),
                  })}
                />
                <Stack.Screen name="update-required" options={{ headerShown: false, gestureEnabled: false, animation: 'none' }} />
                <Stack.Screen
                  name="auth"
                  options={{
                    headerShown: false,
                    title: 'Sign In',
                    // Full screen, as the sign-in page it opens on is (components/sign-in-wall.tsx).
                    presentation: 'fullScreenModal',
                    animation: reducedMotion ? 'none' : 'fade',
                    contentStyle: { backgroundColor: mediaColors.mediaGround },
                  }}
                />
                {/* The full-screen sign-in page over whatever asked for an account
                    (app/join.tsx), faded in as the sign-in route is. */}
                <Stack.Screen
                  name="join"
                  options={{
                    headerShown: false,
                    presentation: 'fullScreenModal',
                    animation: reducedMotion ? 'none' : 'fade',
                    gestureEnabled: false,
                    contentStyle: { backgroundColor: mediaColors.mediaGround },
                  }}
                />
                {/* Same iOS 26 full-screen back pan as `post/new` below, and
                    the same static off — here because the editor holds unsaved
                    prompt/reference edits, and a native pop completes before
                    the route's close guard is ever consulted. The route itself
                    withdraws the remaining edge swipe while the draft is
                    dirty. */}
                <Stack.Screen name="create/[tool]" options={{ headerShown: false, fullScreenGestureEnabled: false, animation: reducedMotion ? 'none' : 'simple_push' }} />
                <Stack.Screen name="templates/index" options={{ title: 'Templates', animation: reducedMotion ? 'none' : 'simple_push' }} />
                <Stack.Screen name="templates/anime-studio" options={{ title: 'Anime Studio', animation: reducedMotion ? 'none' : 'simple_push' }} />
                <Stack.Screen name="templates/in-the-hood" options={{ title: 'In the Hood', animation: reducedMotion ? 'none' : 'simple_push' }} />
                <Stack.Screen name="templates/manga-to-anime" options={{ title: 'Manga to Anime', animation: reducedMotion ? 'none' : 'simple_push' }} />
                <Stack.Screen name="templates/[slug]" options={{ title: 'Template', animation: reducedMotion ? 'none' : 'simple_push' }} />
                <Stack.Screen name="template-runs/[runId]" options={{ title: 'Template Run', animation: reducedMotion ? 'none' : 'simple_push' }} />
                {/* Declared a push while wearing a Close button — which reads
                    as a contradiction until you look at the other two creation
                    surfaces. The create tab, `create/[tool]` and this composer
                    are all full-screen, self-contained, and closed rather than
                    backed out of, and the create tab cannot become a modal
                    route because it is a tab (divergence DV5/DV7). Presenting
                    one of the three as a modal would split the family that the
                    same menu opens. What Modality actually asks for — an
                    obvious way out — each of them has. */}
                <Stack.Screen
                  name="post/new"
                  options={{
                    headerShown: false,
                    /* iOS 26 made the navigator's back gesture a full-screen pan
                       (`fullScreenGestureEnabled` defaults to true from that OS),
                       and a native recognizer always outranks the JS responder
                       the composer's media reorder runs on — one pan frame in,
                       the drag was terminated and the screen popped. Off here so
                       a card can be dragged right; the edge swipe stays live, so
                       the screen keeps the way out Modality asks for. Another
                       screen that keeps the window and grows a horizontal drag
                       needs the same line; one that stands beside the rail is
                       listed in `ROOT_ROUTES_WITH_OWN_HORIZONTAL_DRAGS` instead
                       (`lib/app-shell-layout.ts`), since beside it the edge
                       swipe begins under the rail and the navigator moves it. */
                    fullScreenGestureEnabled: false,
                    presentation: 'card',
                    animation: reducedMotion ? 'none' : 'simple_push',
                    contentStyle: { backgroundColor: theme.colors.background },
                  }}
                />
                <Stack.Screen
                  name="post/[id]"
                  options={{
                    headerShown: false,
                    animation: reducedMotion ? 'none' : 'simple_push',
                    contentStyle: { backgroundColor: theme.colors.app },
                  }}
                />
                {/* The reel opens by growing out of the tapped tile and shrinks back
                    into it. Android: the layer above the navigator flies the
                    picture (`components/media-zoom.tsx`), and the reel is a
                    transparent modal so the screen beneath stays attached and
                    drawn — the reel's own window shrinks back over it live, and
                    the navigator animates nothing. iOS: a plain pushed card, and
                    UIKit's own zoom transition does the growing and shrinking
                    (lib/apple-zoom.ts) — interactively, with the feed drawn
                    beneath the whole way. A card, not a modal: a modal here would
                    turn every screen pushed after it into a sheet
                    (native-stack's `getModalRouteKeys`) and lose the edge-swipe
                    back. The reel draws its own black ground from its first
                    render, so the zoom never shows the system background through
                    a reel still building its first slide. */}
                <Stack.Screen
                  name="viewer"
                  options={({ route }) => ({
                    headerShown: false,
                    presentation: Platform.OS === 'android' ? 'transparentModal' : 'card',
                    // Clear on both platforms: the reel draws its own black from
                    // its first render, and on iOS clears it behind its media so
                    // that a zoom close shrinks the picture alone (`groundClear`
                    // in app/viewer.tsx). A native screen did not take a new
                    // background once mounted, so this one never changes.
                    contentStyle: { backgroundColor: 'transparent' },
                    animation: reducedMotion ? 'none' : viewerAnimation(route.params),
                    animationDuration: 250,
                  })}
                />
                {/* Keep the library and its card feed opaque while navigating. A
                    fade composites two dense media surfaces and briefly makes
                    cards from the grid look stacked over feed cards. */}
                {/* Search, opened from Home and Explore: a cross-fade while its
                    field grows out of the pressed control (lib/search-entrance.ts),
                    with the platform's back swipe (search UX audit 2026-11-13,
                    finding 7). */}
                <Stack.Screen name="search" options={{ headerShown: false, animation: reducedMotion ? 'none' : 'fade', animationDuration: SEARCH_ENTRANCE.fadeMs }} />
                <Stack.Screen name="profile-media-feed" options={{ headerShown: false, animation: reducedMotion ? 'none' : 'simple_push' }} />
                <Stack.Screen name="showcase" options={{ headerShown: false, animation: reducedMotion ? 'none' : 'fade' }} />
                {/* Where UIKit's zoom runs the page draws its own bar, which a
                    close never re-lays out (see `CreatorTopBar` in
                    components/creator-profile-screen.tsx). */}
                <Stack.Screen name="creators/[username]" options={{ title: 'Creator', headerShown: !isAppleZoomAvailable() }} />
                <Stack.Screen name="marketplace/[assetId]" options={{ title: 'Recipe' }} />
                <Stack.Screen name="unlock/[unlockId]" options={{ title: 'Recipe' }} />
                <Stack.Screen name="edit-profile" options={{ headerShown: false, presentation: 'modal', animation: reducedMotion ? 'none' : 'slide_from_bottom' }} />
                <Stack.Screen name="seller-dashboard" options={{ title: 'Recipe Sales' }} />
                <Stack.Screen name="payout-request" options={{ title: 'Withdraw' }} />
                {/* The composer of a post of several creations, and its editor (owner, 2026-12-22). */}
                <Stack.Screen name="post/together" options={{ title: 'Post Together' }} />
                {/* A project's composer and editor (owner, 2026-12-23): its shots are dragged to their
                    place, which iOS 26's full-screen back pan would take (see post/new above). */}
                <Stack.Screen name="post/project" options={{ title: 'Project', fullScreenGestureEnabled: false }} />
                {/* Its shots, full screen: a sideways swipe goes to the next, for the same reason. */}
                <Stack.Screen
                  name="post/shots/[id]"
                  options={{
                    headerShown: false,
                    fullScreenGestureEnabled: false,
                    animation: reducedMotion ? 'none' : 'fade',
                    contentStyle: { backgroundColor: mediaColors.mediaGround },
                  }}
                />
                <Stack.Screen name="unlocks" options={{ title: 'Unlocked' }} />
                <Stack.Screen name="post/remixes/[id]" options={{ title: 'Remixes' }} />
                <Stack.Screen name="credit-history" options={{ title: 'Credit History' }} />
                <Stack.Screen name="invite" options={{ title: 'Invite & Earn' }} />
                <Stack.Screen name="r/[code]" options={{ title: 'Your Invite' }} />
                <Stack.Screen name="settings" options={{ title: 'Settings' }} />
                <Stack.Screen name="delete-account" options={{ title: 'Delete Account' }} />
                {/* A message is pulled right to reply to it, as in a chat
                    app: the full-screen back pan would take that drag (see
                    post/new above), so only the edge swipe goes back here:
                    the navigator holds it to that, beside the rail too, from
                    `ROOT_ROUTES_WITH_OWN_HORIZONTAL_DRAGS`. Help & Support
                    holds the chat, Updates and Roadmap. */}
                <Stack.Screen name="support" options={{ title: 'Help & Support' }} />
                <Stack.Screen name="ai-data-sharing" options={{ title: 'AI Data Sharing' }} />
                <Stack.Screen name="blocked-users" options={{ title: 'Blocked Users' }} />
                </ShellStack>
                {/* The rail or the sidebar beside a pushed screen, over the navigator,
                    whose screens span the window and take every touch below it. */}
                <PushedScreenRail />
                {/* The ☰ menu Home and Explore open, drawn beside the navigator
                    rather than inside any screen: no navigation can take its
                    Modal down mid-exit (lib/side-menu-host.ts). */}
                <RootSideMenu />
                </AppErrorBoundary>
                </WindowShellProvider>
                </SideMenuHostContext.Provider>
                </OverlayHost>
                {/* The one-line notice at an account's first save, above every
                    screen and in the app's own window (lib/saver-notice.ts). */}
                <SaverNoticeBar />
                {/* "Recipe unlocked", with the way to Unlocked recipes, after any
                    unlock (lib/recipe-unlocked-notice.ts). */}
                <RecipeUnlockedNotice />
                {/* The welcome credits, over Home and over the screen a sign-up
                    went back to (lib/welcome-popup.ts): mounted once here so a
                    sign-up asked for on a creator offers them on the creator,
                    not a top-up (owner, 2026-11-09). */}
                <WelcomeCreditsPopup />
                {/* Once per install: the invite the web handed over before the app
                    was installed (lib/invite-install-handoff.ts). Android reads it
                    from Play and draws nothing; an iPhone offers Apple's Paste
                    button when a link is waiting, after the first-open intro. */}
                <InviteInstallHandoff />
                {/* Above every screen: the flight a tapped tile's picture makes
                    to the full screen and back, which no screen change can
                    interrupt. Nothing is rendered unless a post is opening or
                    closing. An open draws the post whole — rail, caption and
                    controls — from its first frame. */}
                <ThemeScope scheme="dark">
                  <MediaZoomFlightLayer renderPost={renderZoomPost} />
                </ThemeScope>
                <ZoomPostPreparer />
              </View>
              </GestureHandlerRootView>
            </ThemeProvider>
            </SideInsetsProvider>
            </WindowControlsSafeArea>
          </SafeAreaProvider>
          {/* Last, and a sibling of the app rather than inside it, so it is
              drawn above everything, StartupCoordinator's cover included: the
              clip that continues the native splash, over the app until its
              first screen is on screen (lib/launch-splash.ts). */}
          {/* Just under it: an install's first-open intro, whose ground is
              already there as the logo lifts (components/first-open-intro-host.tsx). */}
          <FirstOpenIntroHost />
          <LaunchSplash shellReady={shellReady} />
        </OnboardingProvider>
      </AuthProvider>
      </LucideProvider>
    </QueryClientProvider>
    </ThemeScope>
  );
}

function StartupCoordinator() {
  const theme = useAppTheme();
  const { api, isLoading } = useAuth();
  const { isHydrated } = useOnboarding();
  const pathname = usePathname();
  const [versionCheckStatus, setVersionCheckStatus] =
    useState<StartupVersionCheckStatus>('idle');

  useEffect(() => {
    if (isHydrated && !isLoading) reportStartupMilestone({ milestone: 'shell-ready', pathname });
  }, [isHydrated, isLoading, pathname]);

  useEffect(() => {
    if (!isHydrated || isLoading) {
      setVersionCheckStatus('idle');
      return;
    }

    let active = true;
    setVersionCheckStatus('pending');
    const fallbackTimer = setTimeout(() => {
      if (!active) return;
      setVersionCheckStatus((current) => current === 'pending' ? 'settled' : current);
    }, STARTUP_VERSION_CHECK_FALLBACK_MS);

    void api.getAppVersion()
      .then((response) => {
        if (!active) return;
        clearTimeout(fallbackTimer);
        const currentVersion = Constants.expoConfig?.version ?? '0.0.0';
        if (isAppVersionBelowMinimum(currentVersion, response.mobileCompatibility.minimumAppVersion)) {
          setVersionCheckStatus('redirecting');
          router.replace('/update-required' as never);
          return;
        }
        setVersionCheckStatus('settled');
      })
      .catch(() => {
        if (!active) return;
        clearTimeout(fallbackTimer);
        setVersionCheckStatus('settled');
      });

    return () => {
      active = false;
      clearTimeout(fallbackTimer);
    };
  }, [api, isHydrated, isLoading]);

  useEffect(() => {
    if (versionCheckStatus === 'redirecting' && pathname === '/update-required') {
      setVersionCheckStatus('settled');
    }
  }, [pathname, versionCheckStatus]);

  // A launch is no longer sent to the welcome screens (owner, 2026-11-08: a new
  // install lands on Home as a guest after the first-open intro, and is asked
  // to sign up when it reaches for something an account does, `app/join.tsx`).
  useEffect(() => {
    if (!isHydrated || isLoading) return;
    // The first screen is on screen now. The launch splash may leave once its
    // clip has played.
    markLaunchRouteSettled();
  }, [isHydrated, isLoading]);

  // Home stays covered until the session and the onboarding store are back.
  if (pathname === '/' && (!isHydrated || isLoading)) {
    return <View pointerEvents="none" style={{ position: 'absolute', inset: 0, zIndex: 100, backgroundColor: theme.colors.background }} />;
  }
  return null;
}

function OtaUpdateCoordinator() {
  // Applies a downloaded OTA update when the policy allows, and asks someone
  // using the app whether to restart into it now — see lib/app-update-policy
  // for who is asked and where, and lib/app-activity for what stops a reload
  // landing in the middle of someone's work. The API client asks the server
  // whether a downloaded update is critical. Inside `OverlayHost`, where the
  // sheet is drawn.
  const { api } = useAuth();
  const pathname = usePathname();
  // The launch splash and an install's first-open intro cover Home.
  const splashCovering = useSyncExternalStore(subscribeLaunchSplash, isLaunchSplashCovering, isLaunchSplashCovering);
  const introShowing = useSyncExternalStore(subscribeFirstOpenIntro, isFirstOpenIntroShowing, isFirstOpenIntroShowing);
  const { dismissPrompt, promptCritical, promptVisible, updateNow } = useOtaUpdateGate(api, {
    atCalmPlace: isUpdatePromptPlace(pathname) && !splashCovering && !introShowing,
  });

  return (
    <UpdateReadySheet
      critical={promptCritical}
      onDismiss={dismissPrompt}
      onUpdate={updateNow}
      visible={promptVisible}
    />
  );
}

function IapLaunchCoordinator({ shellReady }: { shellReady: boolean }) {
  // RevenueCat for the current identity, once after launch and again when the identity changes
  // (lib/iap-launch-configuration.ts), so a purchase the store approved later reaches the account
  // without the Credits tab being opened. Never part of sign-in or the first frames.
  const { identityUserId } = useAuth();
  useIapLaunchConfiguration(identityUserId, shellReady);
  return null;
}

function AppOpenCoordinator() {
  // The launch funnel's return visits (lib/app-open-tracker.ts): today's `app_opened`, once the
  // session is back (a guest's included, since the events route needs one), and again at each
  // return to the foreground, which sends only on a new UTC day.
  const { api, isLoading, session } = useAuth();
  const hasSession = Boolean(session);
  useEffect(() => {
    if (isLoading || !hasSession) return undefined;
    const send = () => sendAppOpenedEvent(api);
    void appOpenTracker.recordOpen(send);
    return subscribeToAppForeground((foreground) => {
      if (foreground) void appOpenTracker.recordOpen(send);
    });
  }, [api, hasSession, isLoading]);
  return null;
}

function ClientErrorCoordinator() {
  // Where caught errors go (lib/client-error-report.ts): the server, with the route's path, the
  // app's version and update, and the platform. Nothing a person typed.
  const { api } = useAuth();
  const pathname = usePathname();
  useEffect(() => {
    clientErrorRoute = pathname ?? null;
  }, [pathname]);

  useEffect(() => setClientErrorReporter({
    send: (report) => api.reportClientError(report),
    context: readClientErrorContext,
  }), [api]);

  return null;
}

function MediaDiagnosticsCoordinator() {
  // Sends a sampled trace of media stalls and failures to the backend (see
  // lib/media-diagnostics), so a blank-media incident on any phone leaves
  // evidence behind even when nobody copies the report from Settings.
  const { api } = useAuth();

  useEffect(() => setMediaDiagnosticsReporter({
    send: (report) => api.reportMediaDiagnostics(report),
    app: () => {
      const { version, build, update } = readAppVersionParts();
      // The group's first 8 characters, as Settings shows it: enough to find the
      // update in `eas update:list`, and within the backend's field bound.
      return { version, build, update: update?.slice(0, 8) ?? null };
    },
  }), [api]);

  // Sends each session's aggregated video start-up and stall numbers (see
  // lib/playback-metrics): the fleet-wide reading the delivery plan's
  // remaining decisions are gated on.
  useEffect(() => setPlaybackMetricsReporter({
    send: (report) => api.reportPlaybackMetrics(report),
    app: () => {
      const { version, build, update } = readAppVersionParts();
      return { version, build, update: update?.slice(0, 8) ?? null };
    },
    device: readPlaybackDevice,
    network: readPlaybackNetwork,
    windowWidth: readPlaybackWindowWidth,
    subscribeToWindow: subscribeToPlaybackWindow,
    subscribeToBackground: (onBackground) => subscribeToAppForeground((foreground) => {
      if (!foreground) onBackground();
    }),
  }), [api]);

  return null;
}

function UpgradeRequiredCoordinator() {
  // Routes forced-upgrade (HTTP 426) responses that arrive mid-session to the
  // update screen. Startup version checks are handled by StartupCoordinator.
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    setUpgradeRequiredHandler(() => {
      if (pathnameRef.current === '/update-required') return;
      router.replace('/update-required' as never);
    });
    return () => setUpgradeRequiredHandler(null);
  }, []);

  return null;
}

function SessionMergedCoordinator() {
  // Moves the device off a guest session the server has retired (409
  // SESSION_MERGED). Registered here rather than in the api-client so that lib
  // keeps its independence from the auth provider and the router.
  const { abandonMergedGuestSession } = useAuth();
  const abandonRef = useRef(abandonMergedGuestSession);

  useEffect(() => {
    abandonRef.current = abandonMergedGuestSession;
  }, [abandonMergedGuestSession]);

  useEffect(() => {
    setSessionMergedHandler(() => {
      void abandonRef.current().catch((error) => {
        console.warn('Could not abandon the merged guest session', error);
      });
    });
    return () => setSessionMergedHandler(null);
  }, []);

  return null;
}

function SessionRejectedCoordinator() {
  // Checks a session the server refused (401), usually one that ended on
  // another device, instead of leaving every screen on an error until its token
  // expires. Registered here for the same reason as SessionMergedCoordinator.
  const { recoverRejectedSession } = useAuth();
  const recoverRef = useRef(recoverRejectedSession);

  useEffect(() => {
    recoverRef.current = recoverRejectedSession;
  }, [recoverRejectedSession]);

  useEffect(() => {
    setSessionRejectedHandler(() => {
      void recoverRef.current().catch((error) => {
        console.warn('Could not recover the refused session', error);
      });
    });
    return () => setSessionRejectedHandler(null);
  }, []);

  return null;
}

function AccountDeletingCoordinator() {
  // Ends the session of an account the server is deleting (409
  // ACCOUNT_DELETING), asked for on another device or by a request whose answer
  // this phone never saw, and says why the person is now a guest on Home.
  // Registered here for the same reason as SessionMergedCoordinator.
  const { leaveDeletingAccount } = useAuth();
  const leaveRef = useRef(leaveDeletingAccount);

  useEffect(() => {
    leaveRef.current = leaveDeletingAccount;
  }, [leaveDeletingAccount]);

  useEffect(() => {
    setAccountDeletingHandler(() => {
      void leaveRef.current()
        .then((ended) => {
          if (ended) showMessageDialog(ACCOUNT_DELETION_SCHEDULED_NOTICE);
        })
        .catch((error) => {
          console.warn('Could not end the session of the account being deleted', error);
        });
    });
    return () => setAccountDeletingHandler(null);
  }, []);

  return null;
}

/**
 * Alerts that say the balance moved on the server, so the one on screen is
 * read again the moment one lands: a failed run's refund, a purchase settled
 * away from this screen (a store webhook, the web's checkout), purchases
 * restored, a referral reward earned or taken back (audit 03-4).
 */
const BALANCE_CHANGING_ALERTS: ReadonlySet<string> = new Set<MobileNotificationType>([
  'generation_failed',
  'credits_purchased',
  'purchases_restored',
  'referral_reward_earned',
  'referral_reward_reversed',
]);

function NotificationResponseCoordinator() {
  const { api, user, identityUserId, refreshProfile } = useAuth();
  const queryClient = useQueryClient();

  // Once for the app, not again for each account: subscribing reads the push
  // the app was opened from, and subscribing again when the stored session
  // landed after a cold start read that push a second time.
  useEffect(() => subscribeToNotificationResponses({
    handleResponse: (event) => openTappedNotification(event, { api, queryClient }),
  }), [api, queryClient]);

  // An alert that arrives while the app is in front no longer always draws a
  // banner (HIG Notifications asks for "discoverable but not distracting"), so
  // the app has to be the one that shows it: the tab badge and the Alerts list
  // refresh the moment it lands rather than on the badge's next poll.
  useEffect(() => subscribeToNotificationsReceived(({ type }) => {
    void queryClient.invalidateQueries({ queryKey: notificationBadgeQueryKey(user?.id) });
    void queryClient.invalidateQueries({ queryKey: ['mobile-notifications', user?.id] });
    // A sale, a free open or a payout's outcome moves Your Sales and the payout
    // balance, and a push only refreshed the alerts (audit 03-6). Every alert,
    // so a kind added later is not missed: only a screen on display refetches,
    // and the rest are read fresh when they next open.
    void queryClient.invalidateQueries({ queryKey: ['seller-dashboard-posts'] });
    void queryClient.invalidateQueries({ queryKey: [CREATOR_PAYOUTS_QUERY_KEY] });
    // A run that failed with no creator watching it was refunded on the server,
    // and the balance on screen still holds its cost — the creators would refuse
    // Generate on it and point at Pricing. A purchase or a reward settled while
    // the app was in front left the old balance up just the same.
    if (type && BALANCE_CHANGING_ALERTS.has(type)) void refreshProfile().catch(() => undefined);
    // A run ended: the create control's ring, which reads the count only every
    // 30 s while runs work, and a creator watching a run read it now.
    if (isGenerationSettledPush(type)) {
      invalidateActiveGenerations(queryClient, identityUserId);
      announceGenerationSettledPush();
    }
  }), [identityUserId, queryClient, refreshProfile, user?.id]);

  return null;
}
