import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ShotGround, ShotViewer } from '@/components/shot-viewer';
import { AppText, IconButton, SecondaryButton } from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { readCachedProfile } from '@/lib/immersive-preview-source-data';
import { useIsFocused } from '@/lib/navigation-hooks';
import { IncompleteAnswerError, retryUnlessRefused } from '@/lib/one-time-post-read';
import { BackGlyph } from '@/lib/platform-glyphs';
import { readShotParam } from '@/lib/post-project-policy/project-page';
import { getProfileHandle } from '@/lib/profile-view-model';
import { forgetUncoveredProject, readUncoveredProject, SHOT_BAR_HEIGHT } from '@/lib/project-shot-viewer';
import { appTheme, mediaColors } from '@/lib/theme';
import { useScreenSideInsets } from '@/lib/use-content-frame';
import { projectQueryKey, readProject } from '@/lib/use-project-shots';

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;

/**
 * One shot of a project, full screen, and the rest a swipe away (owner, 2026-12-23). The project's
 * page opens it with the project already read; a link to a shot opens it alone, over nothing.
 */
export default function ProjectShotScreen() {
  const params = useLocalSearchParams<{ id: string; shot?: string; own?: string; uncovered?: string; delivery?: string }>();
  const postId = one(params.id);
  const own = one(params.own) === '1';
  const { api, user, isLoading: isAuthLoading } = useAuth();
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  // A mature project answers its shots only to the press that uncovered it: they come by hand.
  const [handedOver] = useState(() => (one(params.uncovered) === '1' && postId ? readUncoveredProject(postId) : null));
  const [isCoveredAgain, setIsCoveredAgain] = useState(false);
  const uncovered = isCoveredAgain ? null : handedOver;
  const query = useQuery({
    queryKey: projectQueryKey(postId ?? '', user?.id, own),
    enabled: Boolean(postId) && !uncovered && (!own || Boolean(user)),
    queryFn: () => {
      const profile = readCachedProfile(queryClient, user?.id);
      return readProject(api, postId!, {
        own,
        viewerId: user?.id ?? null,
        owner: { creatorLabel: getProfileHandle(profile, user?.email), creatorAvatar: profile?.avatarUrl ?? null, creatorId: user?.id ?? null },
      });
    },
    staleTime: 1000 * 60,
    retry: retryUnlessRefused,
  });

  // Covered again as its page is and with it: the app out of the foreground, or the reveal's ten
  // minutes over. The shots go from here at once, under a screen opened over them too.
  useEffect(() => {
    if (!uncovered) return undefined;
    const cover = () => setIsCoveredAgain(true);
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') cover(); });
    const expiry = setTimeout(cover, Math.max(0, (uncovered.uncoveredUntil ?? 0) - Date.now()));
    return () => {
      subscription.remove();
      clearTimeout(expiry);
      forgetUncoveredProject();
    };
  }, [uncovered]);
  // Then back to that page, once nothing stands over this one: going back closes whatever is in front.
  useEffect(() => {
    if (isCoveredAgain && isFocused) leave(postId);
  }, [isCoveredAgain, isFocused, postId]);

  const onIndexChange = useCallback((index: number) => {
    // What comes back here (sign-in, a creator screen closed) comes back to the shot on screen. The
    // router sets them on the screen in front, so not from under another.
    if (isFocused) router.setParams({ shot: String(index + 1) } as never);
  }, [isFocused]);

  const project = uncovered ?? query.data ?? null;
  const shots = project?.projectShots;
  if (project && shots?.length) {
    return (
      <ShotViewer
        key={project.id}
        project={project}
        shots={shots}
        initialIndex={readShotParam(one(params.shot), shots.length) ?? 0}
        deliveryId={one(params.delivery)}
        onClose={() => leave(postId)}
        onIndexChange={onIndexChange}
      />
    );
  }
  if (isCoveredAgain) return <ShotGround><View style={{ flex: 1, backgroundColor: mediaColors.mediaGround }} /></ShotGround>;
  // Not a project, one under its mature cover, its creator's own with nobody signed in, or gone: its
  // own page says which.
  const isElsewhere = !postId
    || one(params.uncovered) === '1'
    || (own && !user && !isAuthLoading)
    || query.error instanceof IncompleteAnswerError
    || (query.error instanceof ApiError && query.error.status === 404);
  if (isElsewhere) return <Redirect href={(postId ? `/post/${encodeURIComponent(postId)}` : '/(tabs)/showcase') as never} />;
  return <ShotPlaceholderScreen failed={query.isError} retrying={query.isFetching} onRetry={() => void query.refetch()} onClose={() => leave(postId)} />;
}

function leave(postId: string | null) {
  if (router.canGoBack()) router.back();
  else router.replace((postId ? `/post/${encodeURIComponent(postId)}` : '/(tabs)/showcase') as never);
}

function ShotPlaceholderScreen({ failed, retrying, onRetry, onClose }: {
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const sides = useScreenSideInsets();
  return (
    <ShotGround>
      <View style={{ flex: 1, backgroundColor: mediaColors.mediaGround, paddingTop: insets.top, paddingLeft: sides.left, paddingRight: sides.right }}>
        <View style={{ height: SHOT_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 }}>
          <IconButton icon={BackGlyph} label="Back" variant="plain" onPress={onClose} />
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: appTheme.spacing.gap, paddingHorizontal: 24 }}>
          {failed ? (
            <>
              <AppText variant="bodySm" color="muted" style={{ textAlign: 'center' }}>Could not load this shot. Check your connection, then try again.</AppText>
              <SecondaryButton label="Try again" loading={retrying} loadingLabel="Loading…" onPress={onRetry} />
            </>
          ) : <ActivityIndicator color={mediaColors.onMedia} accessibilityLabel="Loading the shot" />}
        </View>
      </View>
    </ShotGround>
  );
}
