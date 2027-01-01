import { useQueryClient } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { ArrowDownUp, Layers, Plus } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, Share, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  FreeRecipeNote,
  MatureField,
  StoryField,
  TitleField,
  titleIsTooShort,
  VisibilityField,
} from '@/components/creations-composer-parts';
import { KeyboardAvoidingArea, KeyboardInsetScrollView } from '@/components/keyboard-aware';
import { ProjectFinalCut } from '@/components/project-final-cut';
import { ProjectShotList, useShotListPage } from '@/components/project-shot-list';
import { ProjectShotPicker } from '@/components/project-shot-picker';
import { SideInsetArea } from '@/components/side-inset-area';
import { AppText, IconButton, PrimaryButton, SecondaryButton, StatusBlock } from '@/components/ui';
import { UndoBar } from '@/components/undo-bar';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { invalidateEditedPostCaches, invalidatePostCaches } from '@/lib/creation-publish';
import { showConfirmDialog, showMessageDialog } from '@/lib/dialog';
import { env } from '@/lib/env';
import { haptic } from '@/lib/haptics';
import { useLeaveGuard } from '@/lib/leave-guard';
import { useIsFocused } from '@/lib/navigation-hooks';
import { CloseGlyph } from '@/lib/platform-glyphs';
import { createPostUnderKey } from '@/lib/post-create-key';
import { BODY_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/lib/post-new-view-model';
import {
  moveShot,
  PROJECT_CODES,
  PROJECT_MAX_SHOTS,
  PROJECT_WORDS,
  projectCreateFields,
  shotCountLabel,
  shotName,
  type ProjectBaseItem,
} from '@/lib/post-project-policy/post-project-policy';
import {
  creationRefusalLine,
  draftShot,
  isSameShots,
  LEAVE_PROJECT,
  LEAVE_WHILE_SAVING,
  leftOutLines,
  projectEditBody,
  projectMissing,
  projectSubmitLabel,
  type LeftOutCreation,
  type ProjectDraftShot,
} from '@/lib/post-project-policy/project-draft';
import { POST_VISIBILITY_WORDS, type PostVisibilityChoice } from '@/lib/post-publish-policy/post-visibility';
import { endPostTogetherSelectionOf } from '@/lib/post-together-selection';
import { sendWithPublicIdentity } from '@/lib/public-identity-prompt';
import { resolvedBottomInset } from '@/lib/safe-area';
import { shareLinkContent } from '@/lib/share-sheet-content';
import { applyEditedPostToShowcaseFeedLanes } from '@/lib/showcase-feed-lane-refresh';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { finalCutOfSave, useFinalCut, type SavedFinalCut } from '@/lib/use-final-cut';
import { useReadableColumn } from '@/lib/use-readable-column';
import { buildShareUrl } from '@/lib/viewer-actions';

/**
 * The editor of a project in the app (owner, 2026-12-23), for making one and for changing it
 * later, as the web's `ProjectComposer`: its name, the final cut, the shots in play order with
 * their titles, then who can see it. A project can be saved private with one shot and grow over
 * days.
 *
 * It sends the creations' ids, their order and titles, the final cut's staged file and the words,
 * all in one request: a project is never half saved. What a shot shows, Made with and the recipe
 * are the server's, from the creations. Its checks are the authority, and a refusal is said in its
 * own words.
 */

/** The project being changed; null while one is made. */
export interface ProjectEditing {
  postId: string;
  title: string;
  story: string;
  visibility: PostVisibilityChoice;
  isNsfw: boolean;
  finalCut: SavedFinalCut | null;
  /** Its rows as the screen read them, which a save is made on (`ProjectEditBody`). */
  base: ProjectBaseItem[];
  /** Share was pressed on it before anyone could see it: it opens on Public, and its link is shared once saved. */
  shareAfterSave: boolean;
}

type ShotsChange = (current: ProjectDraftShot[]) => ProjectDraftShot[];
type Words = Pick<ProjectEditing, 'title' | 'story' | 'visibility' | 'isNsfw'>;
type SaveAnswer = { postId?: string | null; isNsfw?: boolean; savedAsDraft?: boolean; message?: string | null };
type Failure = { title?: string; message: string; reload?: boolean };

const NOT_SAVED = 'Your project was not saved';

const sameWords = (left: Words, right: Words) => (
  left.title.trim() === right.title.trim()
  && left.story.trim() === right.story.trim()
  && left.visibility === right.visibility
  && left.isNsfw === right.isNsfw
);

const PADDING = appTheme.spacing.screen;
const messageOf = (error: unknown) => (
  error instanceof Error && error.message ? error.message : 'Could not reach the server. Check your connection and try again.'
);

export function leaveProjectComposer(isEdit: boolean) {
  if (router.canGoBack()) router.back();
  else router.replace((isEdit ? '/(tabs)/profile?tab=posts' : '/(tabs)/profile?tab=creations') as never);
}

export function ProjectComposer({ initialShots, initialLeftOut = [], chosen = [], editing, address, onReload }: {
  initialShots: ProjectDraftShot[];
  /** The creations chosen in the library that a project cannot hold. */
  initialLeftOut?: LeftOutCreation[];
  /** The creations it was opened on, in the order chosen. */
  chosen?: readonly string[];
  editing: ProjectEditing | null;
  /** The address it was opened on: a sign-in made over it comes back to it. */
  address: string;
  /** Reads the project again and opens the editor on that; answers whether it could. */
  onReload?: () => Promise<boolean>;
}) {
  const theme = useAppTheme();
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const bottomInset = resolvedBottomInset(insets.bottom);
  const column = useReadableColumn();
  const page = useShotListPage();

  const [shots, setShots] = useState(initialShots);
  // The project as this editor opened on it, whatever is read later: a save is made on what its
  // creator was shown.
  const [opened] = useState(() => ({
    shots: initialShots,
    base: editing?.base ?? [],
    words: {
      title: (editing?.title ?? '').slice(0, TITLE_MAX_LENGTH),
      story: (editing?.story ?? '').slice(0, BODY_MAX_LENGTH),
      visibility: editing?.visibility ?? 'public',
      isNsfw: editing?.isNsfw ?? false,
    } satisfies Words,
  }));
  const [words, setWords] = useState<Words>(() => (editing?.shareAfterSave ? { ...opened.words, visibility: 'public' } : opened.words));
  const finalCut = useFinalCut(editing?.finalCut ?? null);
  // The last change to the list that takes back in one press: shots added, one taken out, or the
  // order turned round. Taken back from the list as it is by then, so a title written since stays.
  const [lastChange, setLastChange] = useState<{ said: string; undo: ShotsChange } | null>(null);
  const [addedKey, setAddedKey] = useState<string | null>(null);
  const [leftOut, setLeftOut] = useState(initialLeftOut);
  const [isPicking, setIsPicking] = useState(false);
  // Counts the sheet's openings and closings: an add answers to the sheet it was pressed in.
  const pickerTurn = useRef(0);
  const showPicker = (shows: boolean) => {
    pickerTurn.current += 1;
    setIsPicking(shows);
  };
  const [isHeld, setIsHeld] = useState(false);
  const [saving, setSaving] = useState(false);
  // Saved, and on the way to the next screen: the button stays held.
  const [landed, setLanded] = useState<SaveAnswer | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  // One key per project made, kept across retries (`lib/post-create-key.ts`).
  const createKey = useRef<string | null>(null);
  // False once its creator has gone elsewhere, which a save of minutes leaves time for: its answer
  // must not take them off the screen they are on.
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => { isHere.current = false; };
  }, []);

  const done = landed !== null;
  const busy = saving || done;
  // Signed out under it: the work stays as it is until its account is back.
  const locked = busy || !user;
  const write = (change: Partial<Words>) => setWords((current) => ({ ...current, ...change }));
  const isDirty = finalCut.changed || !isSameShots(shots, opened.shots) || !sameWords(words, opened.words);
  const leaving = useRef(false);
  const asked = useRef<Promise<boolean>>(Promise.resolve(false));
  useLeaveGuard(isDirty && !done, () => {
    if (leaving.current) return Promise.resolve(true);
    // The dialog's two buttons share its width: the website's "Leave without saving" was cut short in it.
    const answer = showConfirmDialog(saving ? LEAVE_WHILE_SAVING : { ...LEAVE_PROJECT, confirmLabel: 'Leave', destructive: true });
    asked.current = answer;
    return answer;
  });
  /**
   * Whether its creator has gone, or chose to just now: a question still up is answered first, and
   * one asked in its place since (a session that ends moves the app on, which asks again).
   */
  const hasLeft = async (): Promise<boolean> => {
    const question = asked.current;
    if (await question) return true;
    return question === asked.current ? !isHere.current : hasLeft();
  };

  // ─── The shots ─────────────────────────────────────────────────────────────
  const change = useCallback((said: string, now: ShotsChange, undo: ShotsChange) => {
    // Under the keyboard on iOS, the offer to take it back would not be seen.
    if (Platform.OS === 'ios') Keyboard.dismiss();
    setShots(now);
    setLastChange({ said, undo });
  }, []);
  const onMove = useCallback((key: string, to: number) => {
    setLastChange(null);
    setShots((current) => moveShot(current, current.findIndex((shot) => shot.key === key), to));
  }, []);
  const onTitle = useCallback((key: string, title: string) => {
    setShots((current) => current.map((shot) => (shot.key === key ? { ...shot, title } : shot)));
  }, []);
  // Read from here, so the list's callbacks stay the same through a title being typed: a row is
  // drawn for its own changes.
  const latestShots = useRef(shots);
  useLayoutEffect(() => { latestShots.current = shots; }, [shots]);
  const onRemove = useCallback((key: string) => {
    const index = latestShots.current.findIndex((shot) => shot.key === key);
    const shot = latestShots.current[index];
    if (!shot) return;
    change(
      `${PROJECT_WORDS.removedShot} ${shotName(shot.title, index)}`,
      (current) => current.filter((candidate) => candidate.key !== key),
      (current) => [...current.slice(0, index), shot, ...current.slice(index)],
    );
  }, [change]);
  const reverse = () => {
    const turn: ShotsChange = (current) => [...current].reverse();
    haptic.select();
    change(PROJECT_WORDS.orderReversed, turn, turn);
  };

  const inProject = useMemo(() => new Set(shots.flatMap((shot) => shot.generationId ?? [])), [shots]);
  const onAdd = (generationIds: string[]): Promise<string | null> => {
    const turn = pickerTurn.current;
    // Closed meanwhile, the sheet took the add with it.
    const isLetGo = () => pickerTurn.current !== turn;
    return api.getPostCreationDraft(generationIds, { project: true }).then((draft) => {
      if (isLetGo()) return null;
      const refused = draft.leftOut ?? [];
      // None of them can go in: said where they were chosen, to choose others.
      if (draft.items.length === 0) return leftOutLines(refused).join(' ');
      setLeftOut(refused);
      // One taken out here comes back as it was, with its title.
      const known = new Map(opened.shots.map((shot) => [shot.generationId, shot]));
      const added = draft.items.map((item) => ({ ...draftShot(item), ...known.get(item.generationId) }));
      const addedKeys = new Set(added.map((shot) => shot.key));
      change(
        `${shotCountLabel(added.length)} added`,
        (current) => [...current, ...added].slice(0, PROJECT_MAX_SHOTS),
        (current) => current.filter((shot) => !addedKeys.has(shot.key)),
      );
      setAddedKey(added[0]?.key ?? null);
      showPicker(false);
      return null;
    }).catch((error: unknown) => (isLetGo() ? null : messageOf(error)));
  };

  // ─── The save ──────────────────────────────────────────────────────────────
  const cutOfSave = finalCutOfSave(finalCut.cut);
  const missing = projectMissing({
    shotCount: shots.length,
    isNamed: !titleIsTooShort(words.title),
    uploaded: finalCut.isPicking ? 0 : finalCut.cut?.status === 'uploading' ? finalCut.cut.percent : null,
    cutFailed: cutOfSave === undefined,
  });
  // One of the creations is marked mature on its own post: the project is while it holds it, whatever is sent.
  const matureShots = shots.some((shot) => shot.isMature);
  const isMature = words.isNsfw || matureShots;
  const canSave = missing === null && !locked && (!editing || isDirty);

  const fail = async (next: Failure) => {
    const left = await hasLeft();
    haptic.error();
    if (left) showMessageDialog({ title: NOT_SAVED, message: next.message });
    else setFailure(next);
  };

  const refuse = (error: unknown): Promise<void> => {
    // The server's word for a session it no longer takes is "Unauthorized".
    const said = error instanceof ApiError && error.status === 401 ? 'Your session ended before it was saved.' : messageOf(error);
    const { field, generationId } = (error instanceof ApiError && error.details && typeof error.details === 'object'
      ? error.details
      : {}) as { field?: unknown; generationId?: unknown };
    const code = error instanceof ApiError ? error.code : undefined;
    if (field === 'finalCut') finalCut.refuse(said);
    // One creation of up to fifty is refused by its shot, or its creator has fifty to look through.
    const index = shots.findIndex((shot) => shot.generationId !== null && shot.generationId === generationId);
    return fail({
      message: index < 0 ? said : creationRefusalLine(shotName(shots[index]!.title, index), { code, error: said }),
      reload: code === PROJECT_CODES.changed,
    });
  };

  const finish = async (answer: SaveAnswer) => {
    void invalidatePostCaches(queryClient, user?.id);
    if (editing) {
      void invalidateEditedPostCaches(queryClient, user?.id, editing.postId);
      // The feed lanes are not read again for an edit: their copy is brought up to date, or leaves
      // if the project is no longer public.
      void applyEditedPostToShowcaseFeedLanes(queryClient, api, editing.postId, words.visibility);
    } else {
      // The library's choice stays for a Back from here, and for a save that fails after one. It ends
      // with the project made of it: chosen still, it would make a second.
      endPostTogetherSelectionOf(chosen);
    }
    const left = await hasLeft();
    // Said wherever its creator is by now: it did not end as they asked.
    const covered = answer.isNsfw === true && !isMature;
    if (answer.savedAsDraft) showMessageDialog({ title: 'Saved as a draft', message: answer.message ?? '' });
    else if (covered) showMessageDialog({ title: 'Marked as mature', message: PROJECT_WORDS.coveredBySave });
    // They chose Leave: there is nothing left to do here.
    if (left) return;
    haptic.success();
    leaving.current = true;
    setLanded(answer);
  };

  const goOn = async (answer: SaveAnswer) => {
    if (!editing) {
      router.replace({
        pathname: '/(tabs)/profile',
        params: {
          tab: 'posts',
          ...(answer.postId ? { postId: answer.postId } : {}),
          // Profile offers notifications once, right after a publish; a draft published nothing.
          ...(answer.savedAsDraft ? {} : { published: '1' }),
        },
      } as never);
      return;
    }
    if (editing.shareAfterSave && words.visibility !== 'private') {
      // The save has succeeded: a share sheet put away, or one that could not open, is not a
      // failed save, and the sheet is done with before this screen goes.
      const url = buildShareUrl(env.siteUrl, `/showcase/${editing.postId}`, 'my-creations');
      await Share.share(shareLinkContent({ title: words.title.trim(), url }, Platform.OS))
        // Share visits are counted on public posts alone.
        .then((result) => (result.action === Share.sharedAction && words.visibility === 'public'
          ? api.shareShowcasePost(editing.postId, { sourceSurface: 'my-creations' })
          : null))
        .catch(() => null);
    }
    leaveProjectComposer(true);
  };
  // Once nothing stands over the editor. A save of many shots leaves time to open another page, from a
  // notification, and going on or back acts on the page in front.
  const isFocused = useIsFocused();
  const wentOn = useRef(false);
  useEffect(() => {
    if (!landed || !isFocused || wentOn.current) return;
    wentOn.current = true;
    void goOn(landed);
  });

  const send = (cut: Exclude<typeof cutOfSave, undefined>): Promise<SaveAnswer> => {
    if (editing) {
      return api.saveProject(editing.postId, projectEditBody({ base: opened.base, shots, finalCut: cut, ...words, isNsfw: isMature }));
    }
    const body = new FormData();
    const fields = projectCreateFields({
      shots: shots.map((shot) => ({ generationId: shot.generationId ?? '', title: shot.title })),
      // A project being made has no final cut of its own to keep.
      finalCut: cut && 'storagePath' in cut ? cut : null,
      title: words.title,
      story: words.story,
      visibility: words.visibility,
      isNsfw: isMature,
    });
    for (const [name, value] of Object.entries(fields)) body.append(name, value);
    return createPostUnderKey(api, body, createKey);
  };

  const save = () => {
    if (!canSave || cutOfSave === undefined) return;
    Keyboard.dismiss();
    setFailure(null);
    setLastChange(null);
    setSaving(true);
    // An answer given before this save says nothing of it.
    asked.current = Promise.resolve(false);
    void sendWithPublicIdentity(() => send(cutOfSave), words.visibility === 'public')
      .then(async (answer) => {
        if (answer) return finish(answer);
        // The name and handle a public post needs were not given. Here, it is as it was, to send again.
        if (await hasLeft()) showMessageDialog({ title: NOT_SAVED, message: 'A project everyone can see needs your name and handle.' });
      }, refuse)
      .then(() => setSaving(false));
  };

  const reload = async () => {
    const isAgreed = await showConfirmDialog({ ...LEAVE_PROJECT, title: 'Reload this project?', confirmLabel: 'Reload', destructive: true });
    if (!isAgreed || !onReload) return;
    setIsReloading(true);
    // Read, the editor is built anew on it.
    if (await onReload()) return;
    setIsReloading(false);
    setFailure({ title: 'Could not reload this project', message: 'Check your connection, then try again.', reload: true });
  };

  const signIn = () => router.push({ pathname: '/auth', params: { returnTo: address } } as never);

  // iOS 26's back swipe completes before the leave question can hold the screen, so it does not
  // start while there is something to lose (as in `post/new`), or with a shot in the hand.
  const canSwipeBack = !isHeld && (done || !isDirty);
  const isFull = shots.length >= PROJECT_MAX_SHOTS;
  const label = projectSubmitLabel(editing ? opened.words.visibility : null, words.visibility);
  const width = Math.min(column.width, windowWidth - insets.left - insets.right) - PADDING * 2;
  return (
    <SideInsetArea style={{ flex: 1, backgroundColor: theme.colors.background }}>
      {editing
        ? <Stack.Screen options={{ title: 'Edit Project', gestureEnabled: canSwipeBack }} />
        : <Stack.Screen options={{ title: 'New Project', gestureEnabled: canSwipeBack }} />}
      {/* The page gives way to the keyboard as the post composer's does: on Android the area
          shortens and the footer rides above the keys, on iOS the scroll view's insets make room. */}
      <KeyboardAvoidingArea iosScrollViewAdjustsInsets reservedBottomInset={bottomInset} testID="project-keyboard-area">
        <KeyboardInsetScrollView
          {...page.scrollProps}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          scrollEventThrottle={1}
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 24, paddingHorizontal: PADDING + column.inset, paddingTop: 12, paddingBottom: 32 }}
        >
          <View style={{ gap: 14 }}>
            {editing ? null : <AppText variant="bodySm" color="muted">{PROJECT_WORDS.editorHint}</AppText>}
            <TitleField
              value={words.title}
              onChange={(title) => write({ title })}
              disabled={locked}
              placeholder={PROJECT_WORDS.titlePlaceholder}
              asksWhenEmpty={false}
            />
            <StoryField value={words.story} onChange={(story) => write({ story })} disabled={locked} placeholder={PROJECT_WORDS.storyPlaceholder} />
          </View>

          <ProjectFinalCut finalCut={finalCut} disabled={locked} width={width} />

          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <AppText accessibilityRole="header" variant="label">
                  {PROJECT_WORDS.shots}
                  {shots.length > 0 ? <AppText variant="label" color="muted" style={{ fontVariant: ['tabular-nums'] }}>{`  ${shots.length}`}</AppText> : null}
                </AppText>
                {shots.length > 0 ? (
                  <AppText variant="caption" color="muted">{finalCut.cut ? PROJECT_WORDS.shotsHint : PROJECT_WORDS.shotsHintCover}</AppText>
                ) : null}
              </View>
              {shots.length > 1 ? (
                <IconButton icon={ArrowDownUp} label={PROJECT_WORDS.reverseOrder} variant="plain" disabled={locked} onPress={reverse} testID="project-reverse" />
              ) : null}
              {shots.length > 0 ? (
                <SecondaryButton
                  label={PROJECT_WORDS.addShots}
                  icon={Plus}
                  accessibilityHint={isFull ? PROJECT_WORDS.selectFull : undefined}
                  disabled={locked || isFull}
                  onPress={() => showPicker(true)}
                />
              ) : null}
            </View>
            {leftOut.length > 0 ? (
              <View
                accessibilityRole="alert"
                testID="project-left-out"
                style={{
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  paddingLeft: 14,
                  paddingVertical: 4,
                  borderRadius: appTheme.radii.md,
                  borderCurve: 'continuous',
                  borderWidth: 1,
                  borderColor: theme.colors.borderSubtle,
                  backgroundColor: theme.colors.surface,
                }}
              >
                <View style={{ flex: 1, minWidth: 0, gap: 4, paddingVertical: 8 }}>
                  <AppText variant="label">{PROJECT_WORDS.leftOut}</AppText>
                  {leftOutLines(leftOut).map((line, index) => (
                    <AppText key={leftOut[index]!.generationId} variant="bodySm" color="muted">{line}</AppText>
                  ))}
                </View>
                <IconButton icon={CloseGlyph} label="Close" variant="plain" onPress={() => setLeftOut([])} />
              </View>
            ) : null}
            {shots.length > 0 ? (
              <ProjectShotList
                shots={shots}
                disabled={locked}
                page={page}
                reveal={addedKey}
                onMove={onMove}
                onTitle={onTitle}
                onRemove={onRemove}
                onHeld={setIsHeld}
              />
            ) : (
              <View
                style={{
                  alignItems: 'center',
                  gap: 12,
                  padding: appTheme.spacing.panel,
                  borderRadius: appTheme.radii.lg,
                  borderCurve: 'continuous',
                  borderWidth: 1,
                  borderStyle: 'dashed',
                  borderColor: theme.colors.border,
                }}
              >
                <Layers size={appTheme.icon.feature} color={theme.colors.muted} />
                <AppText variant="bodySm" color="muted" style={{ textAlign: 'center' }}>{PROJECT_WORDS.noShots}</AppText>
                <SecondaryButton label={PROJECT_WORDS.addShots} icon={Plus} disabled={locked} onPress={() => showPicker(true)} />
              </View>
            )}
          </View>

          <View style={{ gap: 14 }}>
            <VisibilityField value={words.visibility} onChange={(visibility) => write({ visibility })} disabled={locked} note={PROJECT_WORDS.keepPrivateHint} />
            <MatureField
              value={words.isNsfw}
              onChange={(isNsfw) => write({ isNsfw })}
              disabled={locked}
              lockedBecause={matureShots ? PROJECT_WORDS.matureFromShot : null}
            />
            <FreeRecipeNote>{PROJECT_WORDS.recipeLine}</FreeRecipeNote>
          </View>
        </KeyboardInsetScrollView>

        {/* Above the footer, not under the list: the row it speaks of may be thirty rows from the end. */}
        {lastChange && !locked ? (
          <UndoBar
            said={lastChange.said}
            undoLabel={`${PROJECT_WORDS.undo}: ${lastChange.said}`}
            columnInset={column.inset}
            onUndo={() => {
              setShots(lastChange.undo);
              setLastChange(null);
            }}
            onDismiss={() => setLastChange(null)}
          />
        ) : null}
        <View
          style={{
            gap: 10,
            paddingHorizontal: PADDING + column.inset,
            paddingTop: 10,
            paddingBottom: bottomInset + 10,
            borderTopWidth: 1,
            borderTopColor: theme.colors.borderSubtle,
            backgroundColor: theme.colors.background,
            boxShadow: theme.shadow.dock.boxShadow,
          }}
        >
          {failure ? <StatusBlock tone="danger" title={failure.title ?? (editing ? 'Could not save this project' : 'Could not publish this project')} body={failure.message} /> : null}
          {failure?.reload ? (
            <SecondaryButton label="Reload" loading={isReloading} loadingLabel="Reloading…" disabled={locked} onPress={() => void reload()} />
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AppText
              accessibilityLiveRegion="polite"
              testID="project-standing"
              variant="bodySm"
              color="muted"
              numberOfLines={2}
              style={{ flex: 1, minWidth: 0, fontVariant: ['tabular-nums'] }}
            >
              {user ? missing ?? `${shotCountLabel(shots.length)} · ${POST_VISIBILITY_WORDS[words.visibility].shortLabel}` : 'You were signed out'}
            </AppText>
            <PrimaryButton
              label={user ? label : 'Sign in'}
              loadingLabel={label === PROJECT_WORDS.publish ? PROJECT_WORDS.publishing : PROJECT_WORDS.saving}
              loading={busy}
              disabled={Boolean(user) && !canSave}
              onPress={user ? save : signIn}
            />
          </View>
        </View>
      </KeyboardAvoidingArea>
      <ProjectShotPicker
        visible={isPicking}
        inProject={inProject}
        room={PROJECT_MAX_SHOTS - shots.length}
        onAdd={onAdd}
        onClose={() => showPicker(false)}
      />
    </SideInsetArea>
  );
}
