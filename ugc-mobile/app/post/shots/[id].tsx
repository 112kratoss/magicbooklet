import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ShotViewer } from '@/components/shot-viewer';
import { AppText, IconButton, SecondaryButton } from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { readCachedProfile } from '@/lib/immersive-preview-source-data';
import { IncompleteAnswerError, retryUnlessRefused } from '@/lib/one-time-post-read';
import { BackGlyph } from '@/lib/platform-glyphs';
import { readShotParam } from '@/lib/post-project-policy/project-page';
import { getProfileHandle } from '@/lib/profile-view-model';
import { forgetUncoveredProject, readUncoveredProject, UNCOVERED_PROJECT_MS } from '@/lib/project-shot-viewer';
import { resolvedTopInset } from '@/lib/safe-area';
import { appTheme, mediaColors } from '@/lib/theme';
import { ThemeScope } from '@/lib/theme-context';
import { useScreenSideInsets } from '@/lib/use-content-frame';
import { projectQueryKey, readProject } from '@/lib/use-project-shots';

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;

/**
 * One shot of a project, full screen, and the rest a swipe away (owner, 2026-12-23). The project's
 * page opens it with the project already read; a link to a shot opens it alone, over nothing.
 */
export default function ProjectShotScreen() {
  const params = useLocalSearchParams<{ id: string; shot?: string; own?: string; uncovered?: string }>();
  const postId = one(params.id);
  const own = one(params.own) === '1';
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  // A mature project answers its shots only to the press that uncovered it: they come by hand.
  const [uncovered] = useState(() => (one(params.uncovered) === '1' && postId ? readUncoveredProject(postId) : null));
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

  // Covered again as its page is: with the app out of the foreground, or after ten minutes.
  useEffect(() => {
    if (!uncovered) return undefined;
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') leave(postId); });
    const expiry = setTimeout(() => leave(postId), UNCOVERED_PROJECT_MS);
    return () => {
      subscription.remove();
      clearTimeout(expiry);
      forgetUncoveredProject();
    };
  }, [postId, uncovered]);

  const onIndexChange = useCallback((index: number) => {
    // What comes back here (sign-in, a creator screen closed) comes back to the shot on screen.
    router.setParams({ shot: String(index + 1) } as never);
  }, []);

  const project = uncovered ?? query.data ?? null;
  const shots = project?.projectShots;
  if (project && shots) {
    return (
      <ShotViewer
        key={project.id}
        project={project}
        shots={shots}
        initialIndex={readShotParam(one(params.shot), shots.length) ?? 0}
        onClose={() => leave(postId)}
        onIndexChange={onIndexChange}
      />
    );
  }
  // Not a project, one under its mature cover, or gone: its own page says which.
  const isElsewhere = !postId
    || one(params.uncovered) === '1'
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
    <ThemeScope scheme="dark">
      <View style={{ flex: 1, backgroundColor: mediaColors.mediaGround, paddingTop: resolvedTopInset(insets.top) + 4, paddingLeft: 12 + sides.left, paddingRight: 12 + sides.right }}>
        <IconButton icon={BackGlyph} label="Back" variant="plain" onPress={onClose} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: appTheme.spacing.gap }}>
          {failed ? (
            <>
              <AppText variant="bodySm" color="muted" style={{ textAlign: 'center' }}>Could not load this shot. Check your connection, then try again.</AppText>
              <SecondaryButton label="Try again" loading={retrying} loadingLabel="Loading…" onPress={onRetry} />
            </>
          ) : <ActivityIndicator color={mediaColors.onMedia} accessibilityLabel="Loading the shot" />}
        </View>
      </View>
    </ThemeScope>
  );
}
