import { useQueryClient } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { useIsFocused, useRoute } from '@/lib/navigation-hooks';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, router } from 'expo-router';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Text,
  type TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Clapperboard, ImageIcon, Sparkles, WandSparkles } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '@/lib/api-client';
import {
  buildIdentityClaimBody,
  isClaimedProfileUsername,
  normalizeUsername,
  normalizeUsernameInput,
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  PROFILE_PLACEHOLDER_USERNAME_ERROR,
  PROFILE_PLACEHOLDER_USERNAME_PATTERN,
  PROFILE_USERNAME_MAX_LENGTH,
  PROFILE_USERNAME_PATTERN,
  PROFILE_USERNAME_RULE,
  readLocalUsernameRejection,
  readUsernameRejection,
} from '@/lib/edit-profile-form';
import { isNetworkRequestFailedError } from '@/lib/supabase-auth-recovery';
import { useAuth } from '@/lib/auth';
import { clearCreatorSetupAnswers, peekCreatorSetupAnswers, type CreatorSetupAnswers } from '@/lib/creator-setup-answers';
import { trackOnboardingEvent, useOnboarding } from '@/lib/onboarding';
import { onboardingReturnTo } from '@/lib/join-navigation';
import { completeAuthScreen, tookReturnsPlace } from '@/lib/auth-navigation';
import { isIdentityDeferredInMetadata, resolveOnboardingDestination } from '@/lib/onboarding-destination';
import { appTheme } from '@/lib/theme';
import { useNavigationBarSurface } from '@/lib/system-bars';
import { ThemeScope, useAppTheme } from '@/lib/theme-context';
import type { OnboardingGoal, ProfileResponse, WelcomeCreditResponse } from '@/lib/types';
import { useHandleAvailability } from '@/lib/use-handle-availability';
import {
  firstHandleSuggestion,
  followNameWithHandleSuggestion,
  type HandleSuggestion,
  shouldSwapHandleSuggestion,
  startHandleSuggestion,
  swapHandleSuggestion,
} from '@/lib/handle-suggestion';
import { markSetupShownThisRun } from '@/lib/setup-reopen';
import { useHardwareBack } from '@/lib/use-hardware-back';
import { useContentFrame } from '@/lib/use-content-frame';
import { primeWelcomeCredits } from '@/lib/use-onboarding-destination';
import { markWelcomeReturn } from '@/lib/welcome-popup';
import { welcomeFreeCreditsLabel } from '@/lib/welcome-popup-policy/welcome-offer';
import { AppText, AppTextInput, Card, Kicker, PrimaryButton, SecondaryButton } from '@/components/ui';
import { KeyboardAvoidingArea, KeyboardInsetScrollView } from '@/components/keyboard-aware';
import {
  OnboardingBookletGoal,
  type BookletGoal,
} from '@/components/onboarding-booklet';
import { OnboardingHeader } from '@/components/onboarding-header';
import { OnboardingWelcome } from '@/components/onboarding-welcome';
import { SideInsetArea } from '@/components/side-inset-area';

import imagePreview from '../assets/images/onboarding-pages/image.jpg';
import videoPreview from '../assets/images/onboarding-pages/video.jpg';
import motionPreview from '../assets/images/onboarding-pages/motion.jpg';
import { haptic } from '@/lib/haptics';

const GOALS: BookletGoal[] = [
  {
    id: 'image',
    label: 'Image',
    body: 'Campaign visuals and product shots',
    tone: 'image',
    image: imagePreview,
    imageLabel: 'A cinematic mountain landscape created with Magic Booklet',
    icon: ImageIcon,
  },
  {
    id: 'video',
    label: 'Video',
    body: 'Ads, reels, and story-driven clips',
    tone: 'video',
    image: videoPreview,
    imageLabel: 'A cinematic creator portrait created for a video',
    icon: Clapperboard,
  },
  {
    id: 'motion',
    label: 'Motion',
    body: 'Animate a character or reference video',
    tone: 'motion',
    image: motionPreview,
    imageLabel: 'An energetic purple motion scene created with Magic Booklet',
    icon: WandSparkles,
  },
];

/**
 * The answers after the identity step that leave nothing to claim yet still
 * need saying. The web's welcome page explains both; the app used to go
 * straight on to the creator without a word.
 */
function welcomeStatusNotice(status: WelcomeCreditResponse['status'] | undefined) {
  if (status === 'identity_already_claimed') {
    return {
      title: 'Welcome credits already claimed',
      body: 'This sign-in already received the one-time welcome credits on a previous account.',
    };
  }
  if (status === 'unavailable') {
    return {
      title: 'Welcome credits are unavailable right now',
      body: 'Your welcome credits are temporarily unavailable. You can continue for now.',
    };
  }
  return null;
}

function authDisplayName(metadata: Record<string, unknown> | undefined) {
  const candidate = metadata?.full_name ?? metadata?.name;
  return typeof candidate === 'string' ? candidate.trim() : '';
}

type SetupAccount = { email?: string | null; user_metadata?: Record<string, unknown> };

/**
 * What the creator-name step opens with: the name the account has, or the one its sign-in brought,
 * and its handle, or a handle made for it while it still carries the signup placeholder (owner,
 * 2026-11-08), which they can change.
 */
function identityStart(profile: ProfileResponse, account: SetupAccount) {
  const displayName = profile.displayName?.trim() || authDisplayName(account.user_metadata) || account.email?.split('@')[0] || 'Creator';
  if (PROFILE_PLACEHOLDER_USERNAME_PATTERN.test(profile.username ?? '')) {
    const first = firstHandleSuggestion(displayName, account.email ?? null, (handle) => !readLocalUsernameRejection(handle));
    return { displayName, username: first, suggestion: startHandleSuggestion(first) as HandleSuggestion | null };
  }
  return { displayName, username: profile.username ?? '', suggestion: null as HandleSuggestion | null };
}

/**
 * The first run stays dark in both schemes: its art is a neon night scene made
 * for black, and a flow that changed its look between steps would read as
 * broken. The app takes the phone's appearance from the first screen after it.
 */
export default function OnboardingScreen() {
  const isFocused = useIsFocused();
  useNavigationBarSurface(isFocused ? 'dark' : null);
  return (
    <ThemeScope scheme="dark">
      {isFocused ? <StatusBar style="light" /> : null}
      <OnboardingFlow />
    </ThemeScope>
  );
}

function OnboardingFlow() {
  const theme = useAppTheme();
  // Sent here by the sign-up sheet (app/join.tsx): the screen that asked for an
  // account, to go back to once the name is done; the welcome popup offers the
  // credits there (lib/welcome-popup.ts).
  const routeParams = (useRoute().params ?? {}) as { returnTo?: string | string[]; inPlace?: string | string[] };
  const returnTo = onboardingReturnTo(routeParams.returnTo);
  // A redirect's sign-in that took a screen's place (signed out over a reel) returns there too.
  const returnsInPlace = tookReturnsPlace(routeParams.inPlace);
  // Back to that screen as the sign-in screen goes back: to the copy already
  // in the stack (dismissTo), never a second one on top of it. A plain replace
  // put a second Home, reel or editor over the first.
  const leaveForReturn = useCallback(() => {
    if (returnTo) {
      // The screen a sign-up asked from offers the welcome credits, as Home does.
      markWelcomeReturn(returnTo);
      completeAuthScreen(router, returnTo, { inPlace: returnsInPlace });
    } else {
      router.replace('/(tabs)' as never);
    }
  }, [returnTo, returnsInPlace]);
  const { api, user, refreshProfile } = useAuth();
  // The account's id keys the setup's reads. Its latest details (the name Apple's sign-in saves a
  // moment after the session lands, say) are read from here when a read runs, so a change to them
  // never sends the screen back to its loading card or resets what was typed (review of #961).
  const userId = user?.id ?? null;
  const latestUser = useRef(user);
  useEffect(() => {
    latestUser.current = user;
  }, [user]);
  const { state, update, skip, complete } = useOnboarding();
  const queryClient = useQueryClient();
  const identityDeferredAt = state.identityDeferredAt;
  const identityDeferredFor = state.identityDeferredFor;
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // The room between the window's side insets, where the card is centred.
  const { width } = useContentFrame();
  const [step, setStep] = useState(state.introStep);
  // The answers the sign-in page read on its way here (`lib/creator-setup-answers.ts`), and the
  // name step they open: the setup then starts on that step, never on "Preparing your creator
  // setup" first. Built once, with the screen, and only when this screen's own resolver agrees
  // there is a name to choose; otherwise it reads the answers itself, as it always did.
  const [handed] = useState<{ answers: CreatorSetupAnswers; start: ReturnType<typeof identityStart> } | null>(() => {
    const answers = user ? peekCreatorSetupAnswers(user.id) : null;
    if (!answers || !user) return null;
    const destination = resolveOnboardingDestination({
      hasUser: true,
      userId: user.id,
      welcome: answers.welcome,
      local: { identityDeferredAt, identityDeferredFor, status: state.status },
      identityDeferredOnAccount: isIdentityDeferredInMetadata(user.user_metadata),
    });
    return destination === 'identity' ? { answers, start: identityStart(answers.profile, user) } : null;
  });
  const handedRef = useRef(handed);
  // A signed-in creator never belongs on the guest intro, so open straight into
  // `loading` and let the resolver pick the real stage. Seeding `intro` here is
  // what put an account holder on the welcome card while the profile fetch was
  // still in flight.
  const [stage, setStage] = useState<'intro' | 'loading' | 'identity' | 'reward'>(user ? (handed ? 'identity' : 'loading') : 'intro');
  // Seen in this run of the app: Home does not open it again until the next start.
  useEffect(() => {
    markSetupShownThisRun();
  }, []);
  // The creator name is required to go on (owner, 2026-11-08). iOS already
  // offers no way past it (the route turns the back gesture off); Android's
  // back key would otherwise pop the screen with no name chosen.
  const isFlowFocused = useIsFocused();
  useHardwareBack(stage === 'identity' && isFlowFocused, () => undefined);
  const [goal, setGoal] = useState<OnboardingGoal>(state.goal);
  const [profile, setProfile] = useState<ProfileResponse | null>(handed?.answers.profile ?? null);
  const [welcome, setWelcome] = useState<WelcomeCreditResponse | null>(handed?.answers.welcome ?? null);
  const [displayName, setDisplayName] = useState(handed?.start.displayName ?? '');
  const [username, setUsername] = useState(handed?.start.username ?? '');
  // The handle this screen filled in, while it is still the field's value: it
  // follows the display name and a taken one is swapped for a numbered one,
  // but nothing moves while the handle field has the cursor or a save runs,
  // and typing in the handle field ends it (owner 11-08, review of #735).
  const [suggestion, setSuggestion] = useState<HandleSuggestion | null>(handed?.start.suggestion ?? null);
  const [handleFocused, setHandleFocused] = useState(false);
  // A save that failed for a reason other than the handle: the step then
  // offers a way out, so a lost connection cannot hold someone on it.
  const [saveFailed, setSaveFailed] = useState(false);
  // A handle the save refused, and what it said: taken since it was checked,
  // or refused by a rule the live check did not get to answer.
  const [handleRefusedAtSave, setHandleRefusedAtSave] = useState<{ handle: string; message: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const authSucceededTracked = useRef(false);
  const previousUserRef = useRef<string | null>(user?.id ?? null);
  const handleRef = useRef<TextInput | null>(null);
  const cardWidth = Math.min(520, width - 32);
  const isWelcome = stage === 'intro' && step === 0;
  const topPadding = Math.max(insets.top, 16) + 8;
  const bottomPadding = Math.max(insets.bottom, 16) + (isWelcome ? 10 : 16);

  /**
   * Adopt a welcome response this screen fetched first-hand.
   *
   * Also written into the shared `welcome-credits` query, which the start-up
   * reopen (`components/setup-reopen.tsx`) reads, so an answer this flow has
   * just changed is never judged from a stale copy.
   */
  const adoptWelcome = useCallback((next: WelcomeCreditResponse) => {
    setWelcome(next);
    if (userId) primeWelcomeCredits(queryClient, userId, next);
  }, [queryClient, userId]);

  const loadAuthenticatedStage = useCallback(async () => {
    const account = latestUser.current;
    if (!account) return;
    // Answers the sign-in page handed over were applied as the screen was built:
    // no loading card and no second read, once.
    const handedAnswers = handedRef.current?.answers.profile.id === account.id ? handedRef.current.answers : null;
    handedRef.current = null;
    clearCreatorSetupAnswers();
    if (!handedAnswers) {
      setStage('loading');
      setMessage(null);
    }
    try {
      let nextWelcome: WelcomeCreditResponse;
      if (handedAnswers) {
        nextWelcome = handedAnswers.welcome;
        adoptWelcome(nextWelcome);
      } else {
        const [nextProfile, fetchedWelcome] = await Promise.all([
          api.getProfile(),
          api.getWelcomeCredits(),
        ]);
        nextWelcome = fetchedWelcome;
        setProfile(nextProfile);
        adoptWelcome(nextWelcome);
        const start = identityStart(nextProfile, account);
        setDisplayName(start.displayName);
        setSuggestion(start.suggestion);
        setUsername(start.username);
      }
      // Resolved once, on entry. Re-deriving as state changes would eject
      // someone the instant `claimCredits` flips `eligible` to `claimed` —
      // mid-celebration, with the credits counter still animating.
      const destination = resolveOnboardingDestination({
        hasUser: true,
        userId: account.id,
        welcome: nextWelcome,
        local: { identityDeferredAt, identityDeferredFor, status: state.status },
        identityDeferredOnAccount: isIdentityDeferredInMetadata(account.user_metadata),
      });
      if (destination === 'none' || destination === 'reward') {
        // Nothing for this screen to do: a deep link, a stale entry, an account
        // that signed in from the sign-in page, or credits still to claim,
        // which the popup over Home offers (owner, 2026-11-09). Back to what it was.
        leaveForReturn();
        return;
      }
      setStage('identity');
      // Only the goal. Sending `status: 'in_progress'` here is what demoted a
      // finished run one second after it completed — the server keeps its own
      // guard now, but the fix belongs at the source too.
      await update({ goal });
      await api.updateOnboardingState({ goal }).catch(() => undefined);
    } catch (error) {
      setMessage(isNetworkRequestFailedError(error)
        ? 'You appear to be offline. Check your connection and try again.'
        : 'We could not load your creator setup. Try again, or skip it for now. It opens again the next time you start the app.');
      setStage('loading');
    }
  // Depend only on the local field that affects routing. `update({ goal })`
  // always refreshes the state's `updatedAt`; depending on the whole state
  // object made that write recreate this callback, retrigger the effect below,
  // and hold signed-in creators in an endless profile/welcome-credits fetch loop.
  }, [adoptWelcome, api, goal, identityDeferredAt, identityDeferredFor, leaveForReturn, update, userId]);

  useEffect(() => {
    // Being signed in is the whole condition. This used to also require
    // `state.lastStep >= 4` — an install-local cursor — so the same account
    // entered the authenticated stages on one device and the guest welcome
    // screen on another.
    if (userId) void loadAuthenticatedStage();
  }, [loadAuthenticatedStage, userId]);

  useEffect(() => {
    // `auth_succeeded` used to key off a `resume=identity` param. Delivery of
    // that param to an already-mounted screen was never guaranteed —
    // `completeAuthScreen` prefers `router.dismissTo()` — so watch the session
    // transition instead, which is what the event actually means.
    const hadUser = previousUserRef.current;
    previousUserRef.current = user?.id ?? null;
    if (!hadUser && user && !authSucceededTracked.current) {
      authSucceededTracked.current = true;
      void trackOnboardingEvent(api, 'auth_succeeded', { goal, step: 'auth' });
    }
  }, [api, goal, user]);

  useEffect(() => {
    if (stage !== 'intro') return;
    const key = step === 0 ? 'welcome' : 'goal';
    void trackOnboardingEvent(api, step === 0 ? 'started' : 'screen_viewed', { goal, step: key });
  }, [api, goal, stage, step]);

  // The check Edit profile runs on the same handle. It refuses the placeholder
  // and the reserved list with no round trip (D3); a check that failed
  // (offline, rate limited) is no verdict, and the save still judges.
  const handleCheck = useHandleAvailability(api, { username, displayName, savedUsername: profile?.username });
  const swapConditions = { username, taken: handleCheck.availability === 'taken', fieldFocused: handleFocused, saving: busy };
  // A taken suggestion about to be swapped reads as still being checked, so
  // "unavailable" is neither drawn nor announced for a frame first.
  const swapPending = stage === 'identity' && shouldSwapHandleSuggestion(suggestion, swapConditions);
  const handleRefusal = swapPending ? null : (handleRefusedAtSave?.handle === username ? handleRefusedAtSave.message : null)
    ?? (handleCheck.availability === 'taken' ? handleCheck.message ?? 'This creator name is unavailable.' : null);
  const usernameState = swapPending ? 'checking' : handleRefusal ? 'error' : handleCheck.availability;
  const usernameMessage = handleRefusal ?? (usernameState === 'available' ? 'This creator name is available.' : null);

  useEffect(() => {
    if (stage !== 'identity' || !shouldSwapHandleSuggestion(suggestion, swapConditions)) return;
    const next = swapHandleSuggestion(suggestion);
    setSuggestion(next);
    setUsername(next.current);
    AccessibilityInfo.announceForAccessibility(`${suggestion.current} is taken. Suggested handle: ${next.current}.`);
  // `swapConditions` is rebuilt every render from the values listed here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, handleCheck.availability, handleFocused, stage, suggestion, username]);

  const moveToStep = async (nextStep: number) => {
    setStep(nextStep);
    await update({ status: 'in_progress', introStep: nextStep, goal });
  };

  /**
   * Leave onboarding without finishing it.
   *
   * `skip()` marks the flow skipped rather than complete, so the entry points
   * can still offer the flow later — stepping out is deferring, not losing.
   *
   * The creator name step is not one of the ways out (owner, 2026-11-08): it
   * has no "Choose a name later", so nothing here records a deferral. One made
   * earlier, or on the web, is still honoured by the destination resolver.
   */
  const leaveForNow = async (fromStep: string) => {
    await skip();
    void trackOnboardingEvent(api, 'skipped', { goal, step: fromStep });
    leaveForReturn();
  };

  const exploreAsGuest = () => leaveForNow(stage === 'intro' ? (step === 0 ? 'welcome' : 'goal') : stage);

  const continueToAuth = async () => {
    await update({ status: 'in_progress', introStep: 1, goal });
    // Already signed in — the sign-up screen has nothing to ask. It used to be
    // pushed anyway and bounced straight back out, which read as a flash of a
    // stranger's screen on the way to the identity step.
    if (user) {
      await loadAuthenticatedStage();
      return;
    }
    void trackOnboardingEvent(api, 'auth_started', { goal, step: 'auth' });
    router.push({
      pathname: '/auth',
      params: { mode: 'signup', returnTo: '/onboarding' },
    } as never);
  };

  const signInFromWelcome = async () => {
    await update({ status: 'in_progress', introStep: 0, goal });
    void trackOnboardingEvent(api, 'auth_started', { goal, step: 'welcome-sign-in' });
    router.push({
      pathname: '/auth',
      params: { mode: 'login', returnTo: '/(tabs)' },
    } as never);
  };

  const saveIdentity = async () => {
    if (!profile || busy) return;
    const normalizedUsername = normalizeUsername(username) ?? '';
    if (!displayName.trim()) {
      setMessage('Add the name you want people to see.');
      return;
    }
    if (!isClaimedProfileUsername(normalizedUsername)) {
      setMessage(PROFILE_PLACEHOLDER_USERNAME_ERROR);
      return;
    }
    setBusy(true);
    setMessage(null);
    setSaveFailed(false);
    try {
      const payload = buildIdentityClaimBody(normalizedUsername, displayName.trim());
      await api.validateProfile(payload);
      const updatedProfile = await api.updateProfile(payload);
      const nextWelcome = await api.getWelcomeCredits();
      setProfile(updatedProfile);
      adoptWelcome(nextWelcome);
      await refreshProfile();
      await update({ goal });
      await api.updateOnboardingState({ goal }).catch(() => undefined);
      void trackOnboardingEvent(api, 'username_saved', { goal, step: 'identity' });
      // Claimable credits are offered by the popup over Home (owner,
      // 2026-11-09), so the setup ends there. The reward stage is left for the
      // two answers that need a word first; anyone else (most often an account
      // that predates the grant program) has finished everything it can offer.
      if (welcomeStatusNotice(nextWelcome.status)) {
        setStage('reward');
      } else if (nextWelcome.status === 'eligible') {
        await finishToHome();
      } else {
        await startCreating();
      }
    } catch (error) {
      const refusal = readUsernameRejection(error);
      if (refusal) {
        // A refusal of the handle is said under the handle alone, where the
        // next handle typed replaces it. An alert here as well kept saying the
        // handle was taken while the line called the next one available.
        const conflict = error instanceof ApiError && error.status === 409;
        setHandleRefusedAtSave({
          handle: username,
          // "Just claimed" only for a handle the check had seen free.
          message: conflict && handleCheck.availability === 'available'
            ? 'That handle was just claimed. Try another one.'
            : refusal,
        });
        if (conflict) void trackOnboardingEvent(api, 'username_conflict', { goal, step: 'identity' });
      } else {
        setMessage(error instanceof Error ? error.message : 'Could not save your creator name.');
        setSaveFailed(true);
      }
    } finally {
      setBusy(false);
    }
  };

  /** Ends the setup and goes back (Home, by default, or the screen that asked), where the welcome popup takes over. */
  const finishToHome = async () => {
    await complete();
    await api.updateOnboardingState({ status: 'completed', goal }).catch(() => undefined);
    leaveForReturn();
  };

  const startCreating = async () => {
    await complete();
    await api.updateOnboardingState({ status: 'completed', goal }).catch(() => undefined);
    if (welcome?.status === 'eligible' || welcome?.status === 'unavailable') {
      void trackOnboardingEvent(api, 'reward_deferred', { goal, step: 'reward' });
    }
    // From the sign-up sheet: back to what asked for an account.
    if (returnTo) {
      leaveForReturn();
      return;
    }
    void trackOnboardingEvent(api, 'guided_creator_opened', { goal, step: 'creator' });
    router.replace({
      pathname: '/(tabs)/creator',
      params: { tool: goal, guided: '1' },
    } as never);
  };

  const statusNotice = welcomeStatusNotice(welcome?.status);

  return (
    // The cards stand between the window's side insets (W8); the ground and
    // its gradient run under them.
    <SideInsetArea style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
      <LinearGradient
        colors={isWelcome
          ? ['#08080b', '#0c0c0e', '#08080a']
          : ['#151114', theme.colors.background, '#0c0c0e']}
        locations={[0, 0.55, 1]}
        style={{ position: 'absolute', inset: 0 }}
      />
      <KeyboardAvoidingArea iosScrollViewAdjustsInsets>
      <KeyboardInsetScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: topPadding,
          paddingBottom: bottomPadding,
          paddingHorizontal: 16,
          alignItems: 'center',
        }}
      >
        {/* `flexGrow` rather than `flex`: inside a scroll view `flex: 1` pins
            this to exactly the viewport height, so a stage taller than the
            screen is clipped instead of scrolled. The welcome stage still
            fills the screen, and the taller identity stage can now scroll. */}
        <View style={{ width: cardWidth, flexGrow: 1, gap: isWelcome ? 0 : 14 }}>
          {isWelcome ? (
            <OnboardingWelcome
              availableHeight={height - topPadding - bottomPadding}
              availableWidth={cardWidth}
              onGetStarted={() => {
                haptic.light();
                void moveToStep(1);
              }}
              onSignIn={() => void signInFromWelcome()}
              onSkip={() => void exploreAsGuest()}
            />
          ) : (
            <OnboardingHeader
              onSkip={stage === 'intro' ? () => void exploreAsGuest() : undefined}
            />
          )}

          {stage === 'intro' && step > 0 ? (
            <OnboardingBookletGoal
              goals={GOALS}
              selectedGoal={goal}
              availableWidth={cardWidth}
              onSelect={(nextGoal) => {
                setGoal(nextGoal);
                void update({ goal: nextGoal, status: 'in_progress', introStep: 1 });
              }}
              onContinue={() => void continueToAuth()}
              onBack={() => void moveToStep(0)}
            />
          ) : null}

          {stage === 'loading' ? (
            <Card style={{ marginTop: 40, alignItems: 'center', paddingVertical: 40 }}>
              <ActivityIndicator color={theme.colors.primary} />
              <AppText variant="cardTitle">Preparing your creator setup</AppText>
              <AppText variant="bodySm" color="muted">Checking your profile and welcome credits.</AppText>
              {message ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ color: theme.colors.danger, textAlign: 'center' }}>{message}</Text> : null}
              {message ? <SecondaryButton label="Try again" onPress={() => void loadAuthenticatedStage()} /> : null}
              {/* Onboarding must stay optional even when it breaks. Without
                  this the stage has no Skip (the header only offers one during
                  `intro`) and the route disables the back gesture, so a failed
                  profile fetch held a signed-in creator on this card. */}
              {message ? <SecondaryButton label="Skip for now" onPress={() => void leaveForNow('loading')} /> : null}
            </Card>
          ) : null}

          {stage === 'identity' ? (
            <>
              <View style={{ gap: 8 }}>
                <Kicker color="primary">Creator identity</Kicker>
                <AppText heading variant="pageTitle">Claim your creator name</AppText>
                <AppText variant="bodySm" color="muted">This is the name people will see on your posts, profile, and recipes.</AppText>
              </View>
              <Card padding="lg" style={{ gap: 18 }}>
                {/* Both fields hold still while a save runs: a handle typed
                    then would leave the save's refusal of the last one unsaid. */}
                <AppTextInput
                  label="Display name"
                  value={displayName}
                  onChangeText={(value) => {
                    setDisplayName(value);
                    // While the handle is still the one made for them, it
                    // follows the name (owner, 2026-11-08); a name that makes
                    // no handle keeps the last one, and a handle already found
                    // taken comes back numbered.
                    if (!suggestion || suggestion.current !== username || handleFocused) return;
                    const next = followNameWithHandleSuggestion(suggestion, value, (handle) => !readLocalUsernameRejection(handle));
                    if (!next) return;
                    setSuggestion(next);
                    setUsername(next.current);
                  }}
                  editable={!busy}
                  autoCapitalize="words"
                  autoComplete="name"
                  textContentType="name"
                  returnKeyType="next"
                  submitBehavior="submit"
                  onSubmitEditing={() => handleRef.current?.focus()}
                  maxLength={PROFILE_DISPLAY_NAME_MAX_LENGTH}
                  placeholder="Your creator name"
                />
                <View style={{ gap: 7 }}>
                  {/* No drawn "@" in front (owner, 2026-11-08): it pushed the
                      handle 22pt right of the display name above, and its
                      fixed offset ignored the label's height. The handle now
                      starts where every other field's text does, as Edit
                      profile's Username field already did. */}
                  <AppTextInput
                    inputRef={handleRef}
                    label="Unique handle"
                    value={username}
                    // Nothing moves the text while the cursor is here, even
                    // before the first key (owner 11-08); a taken suggestion
                    // left untouched is swapped once the field is left.
                    onFocus={() => setHandleFocused(true)}
                    onBlur={() => setHandleFocused(false)}
                    onChangeText={(value) => {
                      // Anything typed is the creator's own.
                      setSuggestion(null);
                      setUsername(normalizeUsernameInput(value));
                    }}
                    editable={!busy}
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    textContentType="nickname"
                    returnKeyType="done"
                    maxLength={PROFILE_USERNAME_MAX_LENGTH}
                    placeholder="your-name"
                  />
                  <AppText
                    accessibilityLiveRegion="polite"
                    variant="caption"
                    color={usernameState === 'error' ? 'danger' : usernameState === 'available' ? 'success' : 'muted'}
                  >
                    {usernameState === 'checking' ? 'Checking availability…' : usernameMessage ?? PROFILE_USERNAME_RULE}
                  </AppText>
                </View>
                {message ? <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>{message}</Text> : null}
                <PrimaryButton
                  label="Save creator name"
                  loading={busy}
                  disabled={!displayName.trim() || !PROFILE_USERNAME_PATTERN.test(username) || usernameState === 'error'}
                  onPress={() => void saveIdentity()}
                />
                {/* The name stays required; this only keeps a save that cannot
                    get through (offline, a server error) from holding someone
                    on a step with no back gesture. Nothing records "later",
                    so it opens again at the next app start. */}
                {saveFailed ? (
                  <SecondaryButton label="Try again later" disabled={busy} onPress={() => void leaveForNow('identity_save_failed')} />
                ) : null}
                {/* The name is required to go on (owner, 2026-11-08): no
                    "Choose a name later", and Android's back key is held while
                    this step is up. Said here because the credits wait on it. */}
                {welcome?.status === 'not_eligible' || welcome?.status === 'eligible' ? (
                  <AppText variant="caption" color="muted" style={{ textAlign: 'center' }}>
                    {`Your ${welcomeFreeCreditsLabel(welcome.amount)} are added once you choose a name.`}
                  </AppText>
                ) : null}
              </Card>
            </>
          ) : null}

          {/* Only the answers that need a word before the creator: the credits
              themselves are offered by the popup over Home (owner, 2026-11-09). */}
          {stage === 'reward' && statusNotice ? (
            <View style={{ flex: 1, justifyContent: 'center', gap: 18, paddingVertical: 24 }}>
              <Card accent="primary" padding="lg" style={{ alignItems: 'center', paddingVertical: 34, gap: 16 }}>
                <View style={{ width: 72, height: 72, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.selectedStrong }}>
                  <Sparkles size={appTheme.icon.hero} color={theme.colors.primary} />
                </View>
                <View style={{ alignItems: 'center', gap: 8 }}>
                  <Kicker color="primary">Welcome credits</Kicker>
                  <AppText heading variant="pageTitle" style={{ textAlign: 'center' }}>{statusNotice.title}</AppText>
                  <AppText variant="bodySm" color="muted" style={{ textAlign: 'center' }}>{statusNotice.body}</AppText>
                </View>
              </Card>
              <PrimaryButton label="Start creating" onPress={() => void startCreating()} />
            </View>
          ) : null}
        </View>
      </KeyboardInsetScrollView>
      </KeyboardAvoidingArea>
    </SideInsetArea>
  );
}
