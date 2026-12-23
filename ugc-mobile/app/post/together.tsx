import { useLeaveGuard } from '@/lib/leave-guard';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { ChevronsLeft, ChevronsRight, ImageIcon, Play, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Share, Text, View } from 'react-native';

import { CompactFieldLabel, ComposerFieldShell } from '@/components/composer-fields';
import {
  FreeRecipeNote,
  MatureField,
  StoryField,
  TitleField,
  titleIsTooShort,
  VisibilityField,
} from '@/components/creations-composer-parts';
import { StableMediaImage } from '@/components/media-preview';
import { SourceToolLogo } from '@/components/source-tool-logo';
import {
  AppText,
  PrimaryButton,
  Screen,
  SecondaryButton,
  SectionTitle,
  StatusBlock,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { invalidatePostCaches } from '@/lib/creation-publish';
import { showMessageDialog } from '@/lib/dialog';
import { hexWithAlpha } from '@/lib/eased-fade';
import { env } from '@/lib/env';
import { haptic } from '@/lib/haptics';
import {
  creationItemLabel,
  MULTI_CREATION_MIN_ITEMS,
  MULTI_CREATION_REFUSALS,
  MULTI_CREATION_WORDS,
} from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import { createPostUnderKey } from '@/lib/post-create-key';
import { BODY_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/lib/post-new-view-model';
import type { PostVisibilityChoice } from '@/lib/post-publish-policy/post-visibility';
import {
  buildPostTogetherFormData,
  buildPostTogetherUpdate,
  movePostTogetherItem,
  postTogetherDraftState,
  postTogetherItemsFromPost,
  postTogetherStory,
  postTogetherVisibility,
  readPostTogetherIds,
  suggestPostTogetherTitle,
  type PostTogetherItem,
} from '@/lib/post-together-composer';
import { clearPostTogetherSelection } from '@/lib/post-together-selection';
import { sendWithPublicIdentity } from '@/lib/public-identity-prompt';
import { shareLinkContent } from '@/lib/share-sheet-content';
import { applyEditedPostToShowcaseFeedLanes } from '@/lib/showcase-feed-lane-refresh';
import { appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { buildShareUrl } from '@/lib/viewer-actions';

/**
 * The composer of a post of several creations, and its editor (owner, 2026-12-22).
 *
 * Opened from the library's "Post together" on the creations chosen there
 * (`/post/together?generationIds=a,b,c`): they stand in a strip in the order they will show, the
 * first as the cover, each named by its model; a card moves a step with its arrows and ✕ takes it
 * out while two remain. Then the post's title, a caption, and who can see it. The recipe is free
 * and holds each creation's exact prompt.
 *
 * Opened on a post (`?postId=`), it is that post's editor: a post keeps its creations and their
 * order, so the strip is shown as it stands and a save sends the words and who sees it.
 *
 * The server reads the creations through the publish's own checks, so the composer opens only on
 * what the publish will take, and a refusal is shown in its words.
 */

const STRIP_CARD_WIDTH = 136;

function leaveComposer(editing: boolean) {
  if (router.canGoBack()) router.back();
  else router.replace((editing ? '/(tabs)/profile?tab=posts' : '/(tabs)/profile?tab=creations') as never);
}

export default function PostTogetherScreen() {
  const params = useLocalSearchParams<{ generationIds?: string; postId?: string; shareAfterPublish?: string }>();
  // Share pressed on a post that was still private: the editor opens on Public and shares the
  // link once saved (`post/new` hands such a post here with the same parameter).
  const shareAfterSave = params.shareAfterPublish === '1';
  const { api, user } = useAuth();
  const postId = typeof params.postId === 'string' && params.postId ? params.postId : null;
  const generationIds = postId ? null : readPostTogetherIds(params.generationIds);

  const draftQuery = useQuery({
    queryKey: ['post-together-draft', user?.id, generationIds?.join(',')],
    enabled: Boolean(user && generationIds),
    queryFn: () => api.getPostCreationDraft(generationIds!),
    // Read as the composer opens, from the creations as they are now: nothing kept past it, and
    // not asked again while it is open (the app coming back to the front asks every stale read).
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const postQuery = useQuery({
    queryKey: ['post-together-edit', user?.id, postId],
    enabled: Boolean(user && postId),
    queryFn: () => api.getOwnerPost(postId!),
    // A saved edit returns to the screen that opened it; a kept copy would reopen on old words.
    gcTime: 0,
  });

  if (!user) {
    return (
      <Screen>
        <SectionTitle title="Sign in to post." body="A post is made by an account, so it can be yours to edit and take down." />
        <PrimaryButton
          label="Sign in"
          accent="primary"
          onPress={() => router.push({ pathname: '/auth', params: { returnTo: '/(tabs)/profile?tab=creations' } } as never)}
        />
      </Screen>
    );
  }

  if (postId) {
    const post = postQuery.data?.post ?? null;
    if (!post) {
      return (
        <Screen>
          <Stack.Screen options={{ title: 'Edit Post' }} />
          {postQuery.isError || postQuery.isSuccess ? (
            <>
              <StatusBlock tone="danger" title="Could not load this post" body="Nothing has been changed. Check your connection, then try again." />
              <SecondaryButton label={postQuery.isFetching ? 'Loading…' : 'Retry'} disabled={postQuery.isFetching} onPress={() => void postQuery.refetch()} />
            </>
          ) : (
            <AppText variant="bodySm" color="muted">Loading your post…</AppText>
          )}
        </Screen>
      );
    }
    return (
      <PostTogetherForm
        key={post.id}
        editing={{ postId: post.id, shareAfterSave }}
        initialItems={postTogetherItemsFromPost(post.mediaItems)}
        initialTitle={(post.rawTitle ?? post.title ?? '').slice(0, TITLE_MAX_LENGTH)}
        initialStory={postTogetherStory(post).slice(0, BODY_MAX_LENGTH)}
        initialVisibility={shareAfterSave ? 'public' : postTogetherVisibility(post.visibility)}
        initialMature={post.isNsfw === true}
        matureLocked={false}
      />
    );
  }

  if (!generationIds) {
    return (
      <Screen>
        <StatusBlock tone="neutral" title="These creations can’t be posted together" body={MULTI_CREATION_REFUSALS.CREATION_ITEMS_COUNT} />
        <SecondaryButton label="Back to creations" onPress={() => leaveComposer(false)} />
      </Screen>
    );
  }

  // What was read stays: a later read that fails never takes the composer away (finding 14).
  const draftState = postTogetherDraftState({
    hasData: Boolean(draftQuery.data),
    isError: draftQuery.isError,
    errorStatus: draftQuery.error instanceof ApiError ? draftQuery.error.status : null,
  });

  if (draftState === 'refused' || draftState === 'failed') {
    // The publish's own refusal, in its words (a creation archived since, one with a paid recipe).
    const refusal = draftState === 'refused' && draftQuery.error instanceof Error ? draftQuery.error.message : null;
    return (
      <Screen>
        <StatusBlock
          tone={refusal ? 'neutral' : 'danger'}
          title={refusal ? 'These creations can’t be posted together' : 'Could not read these creations'}
          body={refusal ?? 'Check your connection, then try again.'}
        />
        {refusal ? null : (
          <SecondaryButton label={draftQuery.isFetching ? 'Loading…' : 'Retry'} disabled={draftQuery.isFetching} onPress={() => void draftQuery.refetch()} />
        )}
        <SecondaryButton label="Back to creations" onPress={() => leaveComposer(false)} />
      </Screen>
    );
  }

  if (!draftQuery.data) {
    return (
      <Screen>
        <AppText variant="bodySm" color="muted">Reading your creations…</AppText>
      </Screen>
    );
  }

  return (
    <PostTogetherForm
      key={generationIds.join(',')}
      editing={null}
      initialItems={draftQuery.data.items}
      initialTitle={draftQuery.data.suggestedTitle.slice(0, TITLE_MAX_LENGTH)}
      initialStory=""
      initialVisibility="public"
      initialMature={draftQuery.data.isNsfw === true}
      matureLocked={draftQuery.data.isNsfw === true}
    />
  );
}

function PostTogetherForm({
  editing,
  initialItems,
  initialTitle,
  initialStory,
  initialVisibility,
  initialMature,
  matureLocked,
}: {
  /** The post being edited, and whether its link is shared once it is saved; null for a new post. */
  editing: { postId: string; shareAfterSave: boolean } | null;
  initialItems: PostTogetherItem[];
  initialTitle: string;
  initialStory: string;
  initialVisibility: PostVisibilityChoice;
  initialMature: boolean;
  /** One of the creations is mature on its own post: the server marks this post, whatever is sent. */
  matureLocked: boolean;
}) {
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const [items, setItems] = useState(initialItems);
  const [title, setTitle] = useState(initialTitle);
  // The title follows the order while it is still the suggestion; words the creator wrote stay.
  const [titleIsSuggestion, setTitleIsSuggestion] = useState(!editing);
  const [story, setStory] = useState(initialStory);
  const [visibility, setVisibility] = useState<PostVisibilityChoice>(initialVisibility);
  const [isNsfw, setIsNsfw] = useState(initialMature);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // One key per composed post, kept across retries (`lib/post-create-key.ts`).
  const createKey = useRef<string | null>(null);
  // Held from the first press until the request settles, so a second press sends nothing.
  const busy = useRef(false);
  // A request in flight keeps the screen: header Back and Android's back left mid-publish with
  // the picks still chosen, and a second composer then posted them again under a new key. The
  // way out after the request lets itself through (`payout-request` holds its own the same way).
  const leaving = useRef(false);
  useLeaveGuard(submitting, async () => leaving.current);

  const reorder = (next: PostTogetherItem[]) => {
    setItems(next);
    if (titleIsSuggestion) setTitle(suggestPostTogetherTitle(next, TITLE_MAX_LENGTH));
  };

  const canSubmit = !submitting && !titleIsTooShort(title) && items.length >= MULTI_CREATION_MIN_ITEMS;

  const finish = async (send: () => Promise<{ postId?: string | null; savedAsDraft?: boolean; message?: string | null }>) => {
    if (busy.current || !canSubmit) return;
    busy.current = true;
    setSubmitting(true);
    setFailure(null);
    // A public post needs a claimed handle and a display name, which the server checks before
    // anything else. They are asked for here and saved, and the post goes out once more: the
    // refusal used to end here in plain words, with nothing to do about it but leave for Edit
    // profile (finding 12). Null: the sheet was put away.
    // `.then`/`.catch` rather than try…finally, which React Compiler cannot compile.
    await sendWithPublicIdentity(send, visibility === 'public')
      .then((answer) => {
        if (!answer) return;
        haptic.success();
        leaving.current = true;
        void invalidatePostCaches(queryClient, user?.id);
        if (editing) {
          // The screens a saved edit returns to still hold the post as it was.
          void queryClient.invalidateQueries({ queryKey: ['immersive-preview-source'] });
          void queryClient.invalidateQueries({ queryKey: ['showcase-post', editing.postId] });
          // The feed lanes are not read again for an edit: their copy is brought up to date, or
          // leaves if the post is no longer public (`post/new` does the same).
          void applyEditedPostToShowcaseFeedLanes(queryClient, api, editing.postId, visibility);
          // A post saved as "Anyone with the link" has a link too, and Share was pressed for one.
          if (!editing.shareAfterSave || visibility === 'private') {
            leaveComposer(true);
            return;
          }
          // The save has succeeded: a share sheet put away, or one that could not open, is not a
          // failed save, and the sheet is done with before this screen goes.
          const url = buildShareUrl(env.siteUrl, `/showcase/${editing.postId}`, 'my-creations');
          void Share.share(shareLinkContent({ title: title.trim() || 'My creation', url }, Platform.OS))
            // Share visits are counted on public posts alone.
            .then((result) => (result.action === Share.sharedAction && visibility === 'public'
              ? api.shareShowcasePost(editing.postId, { sourceSurface: 'my-creations' }).catch(() => null)
              : null))
            .catch(() => null)
            .then(() => leaveComposer(true));
          return;
        }
        // The post is made: the library's picks, kept for a Back from here, end with it.
        clearPostTogetherSelection();
        // A publish the server ended as a private draft says so, in the server's words.
        if (answer.savedAsDraft) showMessageDialog({ title: 'Saved as a draft', message: answer.message ?? '' });
        router.replace({
          pathname: '/(tabs)/profile',
          params: {
            tab: 'posts',
            ...(answer.postId ? { postId: answer.postId } : {}),
            // Profile offers notifications once, right after a publish; a draft published nothing.
            ...(answer.savedAsDraft ? {} : { published: '1' }),
          },
        } as never);
      })
      .catch((error: unknown) => {
        haptic.error();
        setFailure(error instanceof Error && error.message ? error.message : 'Could not reach the server. Check your connection and try again.');
      });
    busy.current = false;
    setSubmitting(false);
  };

  const publish = () => finish(() => createPostUnderKey(
    api,
    buildPostTogetherFormData({ generationIds: items.map((item) => item.generationId), title, story, visibility, isNsfw }),
    createKey,
  ));

  const save = () => finish(async () => {
    await api.updatePost(editing!.postId, buildPostTogetherUpdate({ title, story, visibility, isNsfw }));
    return { postId: editing!.postId };
  });

  return (
    <Screen keyboardAware>
      {/* iOS 26's back swipe starts anywhere and beats a request in flight. */}
      {editing
        ? <Stack.Screen options={{ title: 'Edit Post', gestureEnabled: !submitting }} />
        : <Stack.Screen options={{ gestureEnabled: !submitting }} />}

      {/* The fields are the post composer's own (`composer-fields`), so this reads as that composer. */}
      <ComposerFieldShell>
        <CompactFieldLabel label={MULTI_CREATION_WORDS.composerHeading} />
        <AppText variant="caption" color="muted">
          {editing ? MULTI_CREATION_WORDS.editOrderHint : MULTI_CREATION_WORDS.composerOrderHint}
        </AppText>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          // The strip runs to the card's edges, so a card going off the side reads as "more".
          style={{ marginHorizontal: -14 }}
          contentContainerStyle={{ gap: 10, paddingHorizontal: 14, paddingVertical: 2 }}
        >
          {items.map((item, index) => (
            <StripCard
              key={item.generationId}
              item={item}
              index={index}
              total={items.length}
              readOnly={Boolean(editing) || submitting}
              canRemove={!editing && items.length > MULTI_CREATION_MIN_ITEMS}
              onMove={(to) => {
                haptic.select();
                reorder(movePostTogetherItem(items, index, to));
              }}
              onRemove={() => reorder(items.filter((candidate) => candidate.generationId !== item.generationId))}
            />
          ))}
        </ScrollView>
      </ComposerFieldShell>

      <TitleField
        value={title}
        onChange={(next) => {
          setTitle(next);
          setTitleIsSuggestion(false);
          setFailure(null);
        }}
        disabled={submitting}
        placeholder="What are these creations about?"
        hint={titleIsSuggestion ? 'Suggested from the models. Make it yours.' : undefined}
      />
      <StoryField value={story} onChange={setStory} disabled={submitting} placeholder="Share the idea, process, or story behind it…" />
      <VisibilityField value={visibility} onChange={setVisibility} disabled={submitting} />
      <MatureField
        value={isNsfw}
        onChange={setIsNsfw}
        disabled={submitting}
        lockedBecause={matureLocked ? MULTI_CREATION_WORDS.matureFromCreation : null}
      />
      <FreeRecipeNote>{MULTI_CREATION_WORDS.recipeLine}</FreeRecipeNote>

      {failure ? <StatusBlock tone="danger" title={editing ? 'Could not save this post' : 'Could not publish this post'} body={failure} /> : null}

      <PrimaryButton
        label={editing ? MULTI_CREATION_WORDS.saveChanges : MULTI_CREATION_WORDS.postTogether}
        loadingLabel={editing ? 'Saving…' : 'Posting…'}
        accent="primary"
        size="roomy"
        loading={submitting}
        disabled={!canSubmit}
        onPress={() => void (editing ? save() : publish())}
      />
    </Screen>
  );
}

/** One creation of the strip: its picture and number, its model and settings, and its moves. */
function StripCard({
  item,
  index,
  total,
  readOnly,
  canRemove,
  onMove,
  onRemove,
}: {
  item: PostTogetherItem;
  index: number;
  total: number;
  /** The editor's strip, and a composer mid-publish: shown as it stands. */
  readOnly: boolean;
  canRemove: boolean;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const theme = useAppTheme();
  const label = creationItemLabel(item.creation);
  const Glyph = item.mediaKind === 'video' ? Play : ImageIcon;
  return (
    <View
      accessible={readOnly}
      accessibilityLabel={`${index + 1}. ${label.spoken}`}
      style={{
        width: STRIP_CARD_WIDTH,
        borderRadius: appTheme.radii.md,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.panel,
        overflow: 'hidden',
      }}
    >
      <View style={{ width: STRIP_CARD_WIDTH, height: Math.round(STRIP_CARD_WIDTH * 1.25), backgroundColor: theme.colors.surfaceInset, alignItems: 'center', justifyContent: 'center' }}>
        {item.previewUrl ? (
          <StableMediaImage
            url={item.previewUrl}
            cacheKey={`post-together:${item.generationId}`}
            contentFit="cover"
            transition={120}
            diagnosticsSurface="post-together"
            style={{ position: 'absolute', inset: 0 }}
          />
        ) : (
          <Glyph size={appTheme.icon.feature} color={theme.colors.faint} />
        )}
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            position: 'absolute',
            top: 8,
            left: 8,
            width: 24,
            height: 24,
            borderRadius: appTheme.radii.pill,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: theme.colors.primaryFill,
          }}
        >
          <Text style={{ color: theme.colors.onPrimary, fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{index + 1}</Text>
        </View>
        {!readOnly && canRemove ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Take ${label.name} out of this post`}
            onPress={onRemove}
            style={({ pressed }) => ({
              position: 'absolute',
              top: 0,
              right: 0,
              width: appTheme.touch.compact,
              height: appTheme.touch.compact,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? appTheme.opacity.pressed : 1,
            })}
          >
            <View style={{ width: 28, height: 28, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.68) }}>
              <X size={appTheme.icon.xs} color={mediaColors.onMedia} />
            </View>
          </Pressable>
        ) : null}
      </View>
      {/* The cards of a strip are one height (the row stretches them), so a model's name takes
          the two lines it may need (it is what the post is about) and the moves keep to the foot. */}
      <View style={{ flex: 1, padding: 10, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
          <SourceToolLogo label={label.name} size={20} />
          <Text numberOfLines={2} style={{ flex: 1, color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '800' }}>{label.name}</Text>
        </View>
        <Text numberOfLines={2} style={{ color: theme.colors.muted, ...appTheme.type.caption, fontVariant: ['tabular-nums'] }}>
          {label.detail}
        </Text>
        {readOnly ? null : (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 'auto' }}>
            <MoveButton label={`Move ${label.name} earlier`} disabled={index === 0} onPress={() => onMove(index - 1)}>
              <ChevronsLeft size={appTheme.icon.sm} color={theme.colors.text} />
            </MoveButton>
            <MoveButton label={`Move ${label.name} later`} disabled={index === total - 1} onPress={() => onMove(index + 1)}>
              <ChevronsRight size={appTheme.icon.sm} color={theme.colors.text} />
            </MoveButton>
          </View>
        )}
      </View>
    </View>
  );
}

function MoveButton({ label, disabled, onPress, children }: { label: string; disabled: boolean; onPress: () => void; children: React.ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: appTheme.touch.compact,
        height: appTheme.touch.compact,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.3 : pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      {children}
    </Pressable>
  );
}
