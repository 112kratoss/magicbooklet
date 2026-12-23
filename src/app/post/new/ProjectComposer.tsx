'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, ArrowLeft, Layers, Loader2, Plus } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { pushToast, type ConfirmationRequest } from '@/components/feedback-state';
import { forgetCreationsWorkspaceCache, isStudioPath } from '@/lib/creations-workspace-cache';
import type { CreationPostDraftItem } from '@/lib/multi-creation-post-draft';
import { TITLE_MAX_LENGTH } from '@/lib/post-limits';
import { readPostTogetherCreateOutcome } from '@/lib/post-together-submit';
import type { PublicIdentityProfile } from '@/lib/public-identity';
import { readJsonResponse } from '@/lib/read-json-response';
import { useLeaveGuard } from '@/lib/use-leave-guard';

import { MULTI_CREATION_WORDS, multiCreationUpdateBody } from '../../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
  moveShot,
  PROJECT_CODES,
  PROJECT_MAX_SHOTS,
  PROJECT_WORDS,
  projectCreateFields,
  shotCountLabel,
  shotName,
  type ProjectEditBody,
} from '../../../../ugc-mobile/lib/post-project-policy/post-project-policy';
import {
  isSameShots,
  projectSaveSteps,
  projectShotEdits,
  projectSubmitLabel,
  shotsAfterSave,
  type ProjectDraftShot,
} from '../../../../ugc-mobile/lib/post-project-policy/project-draft';
import { POST_VISIBILITY_WORDS, type PostVisibilityChoice } from '../../../../ugc-mobile/lib/post-publish-policy/post-visibility';

import {
  FreeRecipeLine,
  MatureField,
  PublishFailureNote,
  STORY_MAX_LENGTH,
  StoryField,
  TitleField,
  titleIsTooShort,
  usePublishIdentity,
  VisibilityField,
  type PublishFailure,
} from './composer-parts';
import ProjectFinalCut from './ProjectFinalCut';
import ProjectShotList from './ProjectShotList';
import { draftShot } from './project-shot-drafts';
import { finalCutOfSave, useFinalCut, type FinalCutView } from './useFinalCut';

/**
 * The editor of a project (owner, 2026-12-23), for making one and for changing it later: the final
 * cut, the shots in play order with their titles, then the work's words and who can see it. A
 * project can be saved private with one shot and grow over days.
 *
 * It sends the creations' ids, their order and titles, the final cut's staged file and the words;
 * what a shot shows, Made with and the recipe are the server's, from the creations. Its checks are
 * the authority, and a refusal is said in its own words.
 */

const ProjectShotPicker = dynamic(() => import('./ProjectShotPicker'), { ssr: false });

/** The project being changed; absent while one is made. */
export type ProjectEditing = {
  postId: string;
  title: string;
  story: string;
  visibility: PostVisibilityChoice;
  isNsfw: boolean;
  finalCut: FinalCutView | null;
  /** Its media rows as the page read them (`ProjectEditBody`). */
  mediaIds: string[];
};

type ShotsChange = (current: ProjectDraftShot[]) => ProjectDraftShot[];

type Words = { title: string; story: string; visibility: PostVisibilityChoice; isNsfw: boolean };

const sameWords = (left: Words, right: Words) => (
  left.title.trim() === right.title.trim()
  && left.story.trim() === right.story.trim()
  && left.visibility === right.visibility
  && left.isNsfw === right.isNsfw
);

const LEAVE_PROJECT: ConfirmationRequest = {
  title: 'Leave this project?',
  message: 'Your changes haven’t been saved and will be lost.',
  confirmLabel: 'Leave without saving',
  cancelLabel: 'Keep editing',
  tone: 'danger',
};

const UNREACHED = 'Could not reach the server. Check your connection and try again.';

type ServerAnswer = Record<string, unknown> & { success?: boolean; error?: string; code?: string; field?: string };

export default function ProjectComposer({
  initialShots,
  returnTo,
  editing,
  initialPublicIdentity = null,
}: {
  initialShots: ProjectDraftShot[];
  /** Where Back goes, and a saved edit: the place the editor was opened from. */
  returnTo: string;
  editing?: ProjectEditing;
  initialPublicIdentity?: PublicIdentityProfile | null;
}) {
  const router = useRouter();
  const { session } = useAuth();
  const [shots, setShots] = useState(initialShots);
  const [words, setWords] = useState<Words>(() => ({
    title: (editing?.title ?? '').slice(0, TITLE_MAX_LENGTH),
    story: (editing?.story ?? '').slice(0, STORY_MAX_LENGTH),
    visibility: editing?.visibility ?? 'public',
    isNsfw: editing?.isNsfw ?? false,
  }));
  // The project as it is stored: a half that was saved is not sent again.
  const [stored, setStored] = useState({ shots: initialShots, words, mediaIds: editing?.mediaIds ?? [] });
  const finalCut = useFinalCut({ initial: editing?.finalCut ?? null, userId: session?.user?.id });
  // The last change to the list that takes back in one press: shots added, one taken out, or the
  // order turned round. Taken back from the list as it is by then, so a title written since stays.
  const [lastChange, setLastChange] = useState<{ said: string; undo: ShotsChange } | null>(null);
  // The first of the shots last added, which the list brings into view.
  const [addedKey, setAddedKey] = useState<string | null>(null);
  const [isPicking, setIsPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  // Saved, and on the way to the next page: the button stays held, as the post composers hold theirs.
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<(PublishFailure & { reload?: boolean }) | null>(null);
  // One key per project made, kept across retries (`createPost.idempotency`).
  const idempotencyKey = useRef<string | null>(null);

  const publishIdentity = usePublishIdentity({
    idPrefix: 'project-identity',
    initial: initialPublicIdentity,
    visibility: words.visibility,
    disabled: saving || done,
  });
  const barRef = useRef<HTMLDivElement | null>(null);
  const write = useCallback((change: Partial<Words>) => setWords((current) => ({ ...current, ...change })), []);

  const shotsChanged = !isSameShots(shots, stored.shots);
  const mediaChanged = shotsChanged || finalCut.changed;
  const wordsChanged = !sameWords(words, stored.words);
  const isDirty = mediaChanged || wordsChanged;
  const { leave } = useLeaveGuard({ isDirty: isDirty && !done, question: LEAVE_PROJECT, historyKey: 'projectComposerLeaveGuard' });

  // ─── The shots ─────────────────────────────────────────────────────────────
  const changeShots = useCallback((change: ShotsChange) => {
    setLastChange(null);
    setShots(change);
  }, []);
  const onMove = useCallback((key: string, to: number) => {
    changeShots((current) => moveShot(current, current.findIndex((shot) => shot.key === key), to));
  }, [changeShots]);
  const onTitle = useCallback((key: string, title: string) => {
    setShots((current) => current.map((shot) => (shot.key === key ? { ...shot, title } : shot)));
  }, []);
  const onRemove = useCallback((key: string) => {
    const index = shots.findIndex((shot) => shot.key === key);
    const shot = shots[index];
    if (!shot) return;
    setShots(shots.filter((candidate) => candidate !== shot));
    setLastChange({
      said: `${PROJECT_WORDS.removedShot} ${shotName(shot.title, index)}`,
      undo: (current) => [...current.slice(0, index), shot, ...current.slice(index)],
    });
  }, [shots]);
  const reverse = () => {
    const turn: ShotsChange = (current) => [...current].reverse();
    setShots(turn);
    setLastChange({ said: PROJECT_WORDS.orderReversed, undo: turn });
  };

  const inProject = useMemo(() => new Set(shots.flatMap((shot) => shot.generationId ?? [])), [shots]);
  const onAdd = async (generationIds: string[]): Promise<string | null> => {
    try {
      const query = new URLSearchParams({ project: '1', generationIds: generationIds.join(',') });
      const response = await fetch(`/api/posts/creation-draft?${query.toString()}`, {
        headers: { Authorization: `Bearer ${session?.access_token ?? ''}` },
      });
      const data = await readJsonResponse<{ items?: CreationPostDraftItem[]; error?: string }>(response);
      if (!response.ok || !Array.isArray(data.items)) return data.error || 'These creations could not be read. Try again.';
      // One taken out since the last save comes back as it was, with its title.
      const known = new Map(stored.shots.map((shot) => [shot.generationId, shot]));
      const added = data.items.map((item) => ({ ...draftShot(item), ...known.get(item.generationId) }));
      const addedKeys = new Set(added.map((shot) => shot.key));
      setShots((current) => [...current, ...added].slice(0, PROJECT_MAX_SHOTS));
      setLastChange({
        said: `${shotCountLabel(added.length)} added`,
        undo: (current) => current.filter((shot) => !addedKeys.has(shot.key)),
      });
      setAddedKey(added[0]?.key ?? null);
      setIsPicking(false);
      return null;
    } catch {
      return UNREACHED;
    }
  };

  // ─── The save ──────────────────────────────────────────────────────────────
  const cutOfSave = finalCutOfSave(finalCut.cut);
  const uploaded = finalCut.isReading ? 0 : finalCut.cut?.status === 'uploading' ? finalCut.cut.percent : null;
  const missing = shots.length === 0
    ? 'Add at least one shot'
    : titleIsTooShort(words.title)
      ? 'Give it a title'
      : uploaded !== null
        ? `Uploading the final cut · ${uploaded}%`
        : cutOfSave === undefined
          ? 'The final cut did not upload'
          : null;
  // One of the creations is marked mature on its own post: the project is while it holds it, whatever is sent.
  const matureShots = shots.some((shot) => shot.isMature);
  const isMature = words.isNsfw || matureShots;
  const canSave = missing === null && !saving && !done && (!editing || isDirty);

  const refuse = (answer: ServerAnswer, action: Omit<PublishFailure, 'message'> = {}) => {
    const message = typeof answer.error === 'string' && answer.error ? answer.error : 'Could not save this project. Try again.';
    if (answer.field === 'finalCut') finalCut.refuse(message);
    // The name and handle are asked for in place; the server's link to the profile is not offered.
    if (answer.field === 'profile') {
      publishIdentity.ask();
      setFailure({ message });
      return;
    }
    setFailure({ message, ...action, ...(answer.code === PROJECT_CODES.changed ? { reload: true } : {}) });
  };

  const create = async (accessToken: string) => {
    if (cutOfSave === undefined || cutOfSave === 'keep') return;
    idempotencyKey.current ??= crypto.randomUUID();
    const formData = new FormData();
    const fields = projectCreateFields({
      shots: shots.map((shot) => ({ generationId: shot.generationId ?? '', title: shot.title })),
      finalCut: cutOfSave,
      title: words.title,
      story: words.story,
      visibility: words.visibility,
      isNsfw: isMature,
    });
    for (const [name, value] of Object.entries(fields)) formData.set(name, value);
    const response = await fetch('/api/posts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': idempotencyKey.current },
      body: formData,
    });
    const answer = await readJsonResponse<ServerAnswer>(response);
    const outcome = readPostTogetherCreateOutcome(response.status, answer);
    if (outcome.kind === 'refused') {
      if (outcome.dropKey) idempotencyKey.current = null;
      refuse(answer, { actionHref: outcome.actionHref, actionLabel: outcome.actionLabel });
      return;
    }
    idempotencyKey.current = null;
    setDone(true);
    forgetCreationsWorkspaceCache(session?.user?.id);
    if (outcome.notice) pushToast({ tone: 'info', message: outcome.notice });
    leave(() => router.replace(outcome.path));
  };

  const saveMedia = async (postId: string, accessToken: string): Promise<{ isNsfw: boolean } | null> => {
    if (cutOfSave === undefined) return null;
    const body: ProjectEditBody = { baseMediaIds: stored.mediaIds, shots: projectShotEdits(shots), finalCut: cutOfSave };
    const response = await fetch(`/api/posts/${postId}/project`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(body),
    });
    const answer = await readJsonResponse<ServerAnswer>(response);
    if (!response.ok || !answer.success) {
      refuse(answer);
      return null;
    }
    // Kept as they now stand, so that a save whose other half fails goes on from here.
    const saved = shotsAfterSave(shots, answer.mediaIds) ?? shots;
    setShots(saved);
    // A shot taken out is gone from the project now: it would come back as a file it no longer has.
    setLastChange(null);
    setStored((current) => ({ ...current, shots: saved, mediaIds: Array.isArray(answer.mediaIds) ? answer.mediaIds as string[] : [] }));
    finalCut.settle();
    // The new shots covered it: the words, saved now or on a later try, must not take the cover off.
    if (answer.isNsfw === true) write({ isNsfw: true });
    return { isNsfw: answer.isNsfw === true };
  };

  const saveWords = async (postId: string, accessToken: string, next: Words): Promise<boolean> => {
    const response = await fetch(`/api/posts/${postId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(multiCreationUpdateBody(next)),
    });
    const answer = await readJsonResponse<ServerAnswer>(response);
    if (!response.ok || !answer.success) {
      refuse(answer);
      return false;
    }
    setStored((current) => ({ ...current, words: next }));
    return true;
  };

  const save = async () => {
    if (!canSave) return;
    const accessToken = session?.access_token;
    if (!accessToken) {
      leave(() => router.push(`/login?returnUrl=${encodeURIComponent('/creations?view=posts')}`));
      return;
    }
    setFailure(null);
    setSaving(true);
    try {
      const unnamed = await publishIdentity.settle(accessToken);
      if (unnamed) {
        setFailure({ message: unnamed });
        return;
      }
      if (!editing) {
        await create(accessToken);
        return;
      }
      let next: Words = { ...words, isNsfw: isMature };
      const steps = projectSaveSteps({
        media: mediaChanged,
        words: !sameWords(next, stored.words),
        from: stored.words.visibility,
        to: next.visibility,
      });
      for (const step of steps) {
        if (step === 'words') {
          if (!await saveWords(editing.postId, accessToken, next)) return;
          continue;
        }
        const saved = await saveMedia(editing.postId, accessToken);
        if (!saved) return;
        if (saved.isNsfw) next = { ...next, isNsfw: true };
      }
      setDone(true);
      forgetCreationsWorkspaceCache(session.user?.id);
      // A project no longer shown has no page to go back to: Studio's posts hold it.
      const target = next.visibility === 'private' && returnTo.startsWith('/showcase/') ? '/creations?view=posts' : returnTo;
      leave(() => {
        router.replace(target);
        router.refresh();
      });
    } catch {
      setFailure({ message: UNREACHED });
    } finally {
      setSaving(false);
    }
  };

  const busy = saving || done;
  const label = projectSubmitLabel(editing ? stored.words.visibility : null, words.visibility);
  const busyLabel = label === PROJECT_WORDS.publish ? PROJECT_WORDS.publishing : PROJECT_WORDS.saving;

  return (
    <div className="ui-page ui-page-ambient px-4 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-5xl">
        <Link
          href={returnTo}
          className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full pr-3 text-sm font-semibold text-[var(--ui-text-muted)] transition hover:text-[var(--ui-text-primary)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {returnTo.startsWith('/showcase/') ? 'Back to project' : isStudioPath(returnTo) ? 'Back to Studio' : 'Back'}
        </Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--ui-text-primary)] sm:text-3xl">
          {editing ? PROJECT_WORDS.editProject : PROJECT_WORDS.newProject}
        </h1>
        <p className="mt-1 text-sm text-[var(--ui-text-muted)]">{PROJECT_WORDS.editorHint}</p>

        {/* Beside each other from 1024px, the work on the left; on a phone its name, the work, then
            who sees it. The second row takes what the work's height leaves. */}
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]" style={{ gridTemplateRows: 'auto 1fr' }}>
          <div className="space-y-4 lg:col-start-2">
            <TitleField
              id="project-title"
              value={words.title}
              placeholder={PROJECT_WORDS.titlePlaceholder}
              emptyHint=""
              onChange={(title) => write({ title })}
            />
            <StoryField
              id="project-story"
              value={words.story}
              placeholder={PROJECT_WORDS.storyPlaceholder}
              onChange={(story) => write({ story })}
            />
          </div>

          <div className="min-w-0 space-y-8 lg:row-span-2 lg:row-start-1">
            <ProjectFinalCut finalCut={finalCut} disabled={busy} />

            <section aria-labelledby="project-shots-title">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h2 id="project-shots-title" className="text-sm font-semibold text-[var(--ui-text-primary)]">
                    {PROJECT_WORDS.shots}
                    {shots.length > 0 ? <span className="font-normal tabular-nums text-[var(--ui-text-faint)]">{` ${shots.length}`}</span> : null}
                  </h2>
                  {shots.length > 0 ? (
                    <p className="mt-1 text-xs text-[var(--ui-text-muted)]">{finalCut.cut ? PROJECT_WORDS.shotsHint : PROJECT_WORDS.shotsHintCover}</p>
                  ) : null}
                </div>
                {shots.length > 0 ? (
                  <div className="flex shrink-0 items-center gap-2">
                    {shots.length > 1 ? (
                      <button
                        type="button"
                        onClick={reverse}
                        disabled={busy}
                        aria-label={PROJECT_WORDS.reverseOrder}
                        title={PROJECT_WORDS.reverseOrder}
                        data-testid="project-reverse"
                        className="ui-icon-button ui-focus-ring disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <ArrowDownUp className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setIsPicking(true)}
                      disabled={busy || shots.length >= PROJECT_MAX_SHOTS}
                      title={shots.length >= PROJECT_MAX_SHOTS ? PROJECT_WORDS.selectFull : undefined}
                      data-testid="project-add-shots"
                      className="ui-button ui-button-secondary ui-focus-ring disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      {PROJECT_WORDS.addShots}
                    </button>
                  </div>
                ) : null}
              </div>
              {shots.length > 0 ? (
                <ProjectShotList shots={shots} disabled={busy} footRef={barRef} reveal={addedKey} onMove={onMove} onTitle={onTitle} onRemove={onRemove} />
              ) : (
                <div className="mt-2 flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[var(--ui-border-default)] p-6 text-center">
                  <Layers className="h-6 w-6 text-[var(--ui-text-muted)]" aria-hidden="true" />
                  <p className="text-balance text-sm text-[var(--ui-text-muted)]">{PROJECT_WORDS.noShots}</p>
                  <button
                    type="button"
                    onClick={() => setIsPicking(true)}
                    disabled={busy}
                    data-testid="project-add-shots"
                    className="ui-button ui-button-secondary ui-focus-ring"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {PROJECT_WORDS.addShots}
                  </button>
                </div>
              )}
            </section>
          </div>

          {/* Beside a list longer than the window, who sees it stays in view. */}
          <div className="space-y-4 self-start lg:sticky lg:top-24 lg:col-start-2">
            <VisibilityField name="project-visibility" value={words.visibility} onChange={(visibility) => write({ visibility })} stacked />
            <p className="text-xs leading-5 text-[var(--ui-text-muted)]">{PROJECT_WORDS.keepPrivateHint}</p>
            <MatureField
              checked={words.isNsfw}
              lockedBecause={matureShots ? PROJECT_WORDS.matureFromShot : null}
              disabled={busy}
              onChange={(isNsfw) => write({ isNsfw })}
            />
            <FreeRecipeLine>{PROJECT_WORDS.recipeLine}</FreeRecipeLine>
            {publishIdentity.fields}
          </div>
        </div>

        {/* Within reach however long the list is, above a phone's bottom navigation. */}
        <div ref={barRef} className="sticky bottom-[calc(var(--app-shell-bottom-nav-space,0px)+0.75rem)] z-40 mt-6">
          {/* With the bar, not under the list: the row it speaks of may be thirty rows from the end. */}
          <div aria-live="polite">
            {lastChange && !busy ? (
              <p data-testid="project-last-change" className="mb-2 flex w-fit max-w-full items-center rounded-full border border-[var(--ui-border-default)] bg-[var(--ui-surface-raised)] pl-5 pr-1 text-sm text-[var(--ui-text-secondary)] shadow-ui-panel">
                <span className="truncate">{`${lastChange.said}.`}</span>
                <button
                  type="button"
                  onClick={() => changeShots(lastChange.undo)}
                  className="ui-focus-ring min-h-11 shrink-0 rounded-full px-3 font-semibold text-[var(--ui-text-primary)] underline"
                >
                  {PROJECT_WORDS.undo}
                </button>
              </p>
            ) : null}
          </div>
          {failure ? (
            <div className="mb-2 rounded-2xl bg-[var(--ui-bg-app)]">
              <PublishFailureNote failure={failure}>
                {failure.reload ? (
                  <>
                    {' '}
                    <button type="button" onClick={() => leave(() => window.location.reload())} className="ui-focus-ring rounded-lg font-semibold underline">
                      Reload
                    </button>
                  </>
                ) : null}
              </PublishFailureNote>
            </div>
          ) : null}
          <div className="flex items-center gap-2 rounded-4xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-raised)] p-2 shadow-ui-panel">
            <p data-testid="project-standing" className="line-clamp-2 min-w-0 flex-1 pl-3 text-[13px] font-medium leading-4 tabular-nums text-[var(--ui-text-secondary)] sm:text-sm">
              {missing ?? `${shotCountLabel(shots.length)} · ${POST_VISIBILITY_WORDS[words.visibility].shortLabel}`}
            </p>
            <Link href={returnTo} className="ui-focus-ring inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm font-semibold text-[var(--ui-text-muted)] transition hover:text-[var(--ui-text-primary)]">
              {MULTI_CREATION_WORDS.cancel}
            </Link>
            <button
              type="button"
              onClick={() => void save()}
              disabled={!canSave}
              aria-busy={busy || undefined}
              data-testid="project-save"
              className="ui-button ui-button-primary ui-focus-ring shrink-0 font-extrabold disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {busy ? busyLabel : label}
            </button>
          </div>
        </div>
      </div>
      {isPicking && session?.access_token ? (
        <ProjectShotPicker
          accessToken={session.access_token}
          inProject={inProject}
          room={PROJECT_MAX_SHOTS - shots.length}
          onAdd={onAdd}
          onClose={() => setIsPicking(false)}
        />
      ) : null}
    </div>
  );
}
