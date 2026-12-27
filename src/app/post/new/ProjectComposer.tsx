'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, ArrowLeft, Layers, Loader2, Plus, X } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { pushToast } from '@/components/feedback-state';
import { forgetCreationsWorkspaceCache, isStudioPath } from '@/lib/creations-workspace-cache';
import type { CreationPostDraftItem } from '@/lib/multi-creation-post-draft';
import { FILM_DID_NOT_COME, takeHandedFilm } from '@/lib/post-film-handover';
import { TITLE_MAX_LENGTH } from '@/lib/post-limits';
import { readPostTogetherCreateOutcome } from '@/lib/post-together-submit';
import type { PublicIdentityProfile } from '@/lib/public-identity';
import { readJsonResponse } from '@/lib/read-json-response';
import { useLeaveGuard } from '@/lib/use-leave-guard';

import { MULTI_CREATION_WORDS } from '../../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
  moveShot,
  PROJECT_CODES,
  PROJECT_MAX_SHOTS,
  PROJECT_WORDS,
  projectCreateFields,
  shotCountLabel,
  shotName,
  type ProjectBaseItem,
} from '../../../../ugc-mobile/lib/post-project-policy/post-project-policy';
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
} from '../../../../ugc-mobile/lib/post-project-policy/project-draft';
import { POST_VISIBILITY_WORDS, type PostVisibilityChoice } from '../../../../ugc-mobile/lib/post-publish-policy/post-visibility';

import {
  FreeRecipeLine,
  MatureField,
  PublishFailureNote,
  SESSION_ENDED,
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
import { finalCutOfSave, useFinalCut, type SavedFinalCut } from './useFinalCut';

/**
 * The editor of a project (owner, 2026-12-23), for making one and for changing it later: the final
 * cut, the shots in play order with their titles, then the work's words and who can see it. A
 * project can be saved private with one shot and grow over days.
 *
 * It sends the creations' ids, their order and titles, the final cut's staged file and the words,
 * all in one request: a project is never half saved. What a shot shows, Made with and the recipe
 * are the server's, from the creations. Its checks are the authority, and a refusal is said in its
 * own words.
 */

const ProjectShotPicker = dynamic(() => import('./ProjectShotPicker'), { ssr: false });

/** The project being changed; absent while one is made. */
export type ProjectEditing = {
  postId: string;
  title: string;
  story: string;
  visibility: PostVisibilityChoice;
  isNsfw: boolean;
  finalCut: SavedFinalCut | null;
  /** Its rows as the page read them, which a save is made on (`ProjectEditBody`). */
  base: ProjectBaseItem[];
};

type ShotsChange = (current: ProjectDraftShot[]) => ProjectDraftShot[];

type Words = { title: string; story: string; visibility: PostVisibilityChoice; isNsfw: boolean };

const sameWords = (left: Words, right: Words) => (
  left.title.trim() === right.title.trim()
  && left.story.trim() === right.story.trim()
  && left.visibility === right.visibility
  && left.isNsfw === right.isNsfw
);

const UNREACHED = 'Could not reach the server. Check your connection and try again.';
const POSTS_IN_STUDIO = '/creations?view=posts';

type ServerAnswer = Record<string, unknown> & { success?: boolean; error?: string; code?: string; field?: string };

export default function ProjectComposer({
  initialShots,
  initialLeftOut = [],
  film: filmName,
  returnTo,
  editing,
  initialPublicIdentity = null,
}: {
  initialShots: ProjectDraftShot[];
  /** The creations chosen in Studio that a project cannot hold. */
  initialLeftOut?: LeftOutCreation[];
  /** The film the video editor sent here, by the name its address gives it (`handOverFilm`). */
  film?: string;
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
  // The project as this editor opened on it, whatever the page is drawn with later: a save is made
  // on what its creator was shown.
  const [opened] = useState({ shots: initialShots, words, base: editing?.base ?? [] });
  const finalCut = useFinalCut({ initial: editing?.finalCut ?? null, userId: session?.user?.id });
  // A film just made in the video editor comes with the page that was opened for it, as if it were chosen here.
  const { choose: chooseCut, say: sayOfCut } = finalCut;
  const filmCame = useRef(false);
  const filmOwnerId = session?.user?.id;
  useEffect(() => {
    if (!filmOwnerId) return;
    const film = takeHandedFilm(filmName, filmOwnerId);
    if (film === 'lost') {
      // Asked again after it came, which is no loss.
      if (!filmCame.current) sayOfCut(FILM_DID_NOT_COME);
      return;
    }
    if (!film) return;
    filmCame.current = true;
    setWords((current) => (current.title || !film.title ? current : { ...current, title: film.title.slice(0, TITLE_MAX_LENGTH) }));
    void chooseCut(film.file);
  }, [filmName, filmOwnerId, chooseCut, sayOfCut]);
  // The last change to the list that takes back in one press: shots added, one taken out, or the
  // order turned round. Taken back from the list as it is by then, so a title written since stays.
  const [lastChange, setLastChange] = useState<{ said: string; undo: ShotsChange } | null>(null);
  // The first of the shots last added, which the list brings into view.
  const [addedKey, setAddedKey] = useState<string | null>(null);
  const [leftOut, setLeftOut] = useState(initialLeftOut);
  const [isPicking, setIsPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  // Saved, and on the way to the next page: the button stays held, as the post composers hold theirs.
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<(PublishFailure & { reload?: boolean }) | null>(null);
  // One key per project made, kept across retries (`createPost.idempotency`).
  const idempotencyKey = useRef<string | null>(null);
  // False once its creator has gone elsewhere, which a save of minutes leaves time for: its answer
  // must not take them off the page they are on.
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => { isHere.current = false; };
  }, []);

  const busy = saving || done;
  const publishIdentity = usePublishIdentity({
    idPrefix: 'project-identity',
    initial: initialPublicIdentity,
    visibility: words.visibility,
    disabled: busy,
  });
  const barRef = useRef<HTMLDivElement | null>(null);
  const write = useCallback((change: Partial<Words>) => setWords((current) => ({ ...current, ...change })), []);

  const isDirty = finalCut.changed || !isSameShots(shots, opened.shots) || !sameWords(words, opened.words);
  const { leave } = useLeaveGuard({
    isDirty: isDirty && !done,
    question: saving ? LEAVE_WHILE_SAVING : { ...LEAVE_PROJECT, tone: 'danger' },
    historyKey: 'projectComposerLeaveGuard',
  });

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
  const pick = () => {
    if (session?.access_token) setIsPicking(true);
    else setFailure(SESSION_ENDED);
  };
  const onAdd = async (generationIds: string[]): Promise<string | null> => {
    try {
      const query = new URLSearchParams({ project: '1', generationIds: generationIds.join(',') });
      const response = await fetch(`/api/posts/creation-draft?${query.toString()}`, {
        headers: { Authorization: `Bearer ${session?.access_token ?? ''}` },
      });
      const data = await readJsonResponse<{ items?: CreationPostDraftItem[]; leftOut?: LeftOutCreation[]; error?: string }>(response);
      if (!response.ok || !Array.isArray(data.items)) return data.error || 'These creations could not be read. Try again.';
      const refused = data.leftOut ?? [];
      // None of them can go in: said where they were chosen, to choose others.
      if (data.items.length === 0) return leftOutLines(refused).join(' ');
      setLeftOut(refused);
      // One taken out here comes back as it was, with its title.
      const known = new Map(opened.shots.map((shot) => [shot.generationId, shot]));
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
  const missing = projectMissing({
    shotCount: shots.length,
    isNamed: !titleIsTooShort(words.title),
    uploaded: finalCut.isReading ? 0 : finalCut.cut?.status === 'uploading' ? finalCut.cut.percent : null,
    cutFailed: cutOfSave === undefined,
  });
  // One of the creations is marked mature on its own post: the project is while it holds it, whatever is sent.
  const matureShots = shots.some((shot) => shot.isMature);
  const isMature = words.isNsfw || matureShots;
  const canSave = missing === null && !busy && (!editing || isDirty);

  const fail = (next: PublishFailure & { reload?: boolean }) => {
    if (isHere.current) setFailure(next);
    else pushToast({ tone: 'error', message: `${PROJECT_WORDS.notSaved} ${next.message}`, durationMs: 8000 });
  };

  const refuse = (status: number, answer: ServerAnswer, action: Omit<PublishFailure, 'message'> = {}) => {
    if (status === 401) {
      fail(SESSION_ENDED);
      return;
    }
    const error = typeof answer.error === 'string' && answer.error ? answer.error : 'Could not save this project. Try again.';
    if (answer.field === 'finalCut') finalCut.refuse(error);
    // The name and handle are asked for in place; the server's link to the profile is not offered.
    if (answer.field === 'profile') {
      publishIdentity.ask();
      fail({ message: error });
      return;
    }
    // One creation of up to fifty is refused by its shot, or its creator has fifty to look through.
    const index = shots.findIndex((shot) => shot.generationId !== null && shot.generationId === answer.generationId);
    const message = index < 0 ? error : creationRefusalLine(shotName(shots[index]!.title, index), { code: answer.code, error });
    fail({ message, ...action, ...(answer.code === PROJECT_CODES.changed ? { reload: true } : {}) });
  };

  const finish = (path: string, notice: string | null, isNsfw: unknown) => {
    // Studio's kept pages hold the project as it was.
    forgetCreationsWorkspaceCache(session?.user?.id);
    const said = notice ?? (isNsfw === true && !isMature ? PROJECT_WORDS.coveredBySave : null);
    if (!isHere.current) {
      pushToast({ tone: 'success', message: said ?? PROJECT_WORDS.saved });
      return;
    }
    setDone(true);
    if (said) pushToast({ tone: 'info', message: said });
    leave(() => {
      router.replace(path);
      if (editing) router.refresh();
    });
  };

  const create = async (accessToken: string, cut: Exclude<typeof cutOfSave, undefined>) => {
    // A project being made has no final cut of its own to keep.
    if (cut && 'mediaId' in cut) return;
    idempotencyKey.current ??= crypto.randomUUID();
    const formData = new FormData();
    const fields = projectCreateFields({
      shots: shots.map((shot) => ({ generationId: shot.generationId ?? '', title: shot.title })),
      finalCut: cut,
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
      refuse(response.status, answer, { actionHref: outcome.actionHref, actionLabel: outcome.actionLabel });
      return;
    }
    idempotencyKey.current = null;
    finish(outcome.path, outcome.notice, answer.isNsfw);
  };

  const change = async (postId: string, accessToken: string, cut: Exclude<typeof cutOfSave, undefined>) => {
    const response = await fetch(`/api/posts/${postId}/project`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(projectEditBody({ base: opened.base, shots, finalCut: cut, ...words, isNsfw: isMature })),
    });
    const answer = await readJsonResponse<ServerAnswer>(response);
    if (!response.ok || !answer.success) {
      refuse(response.status, answer);
      return;
    }
    // A project no longer shown has no page to go back to: Studio's posts hold it.
    const isClosed = answer.visibility === 'private' && returnTo.startsWith('/showcase/');
    finish(isClosed ? POSTS_IN_STUDIO : returnTo, null, answer.isNsfw);
  };

  const save = async () => {
    if (!canSave || cutOfSave === undefined) return;
    const accessToken = session?.access_token;
    if (!accessToken) {
      setFailure(SESSION_ENDED);
      return;
    }
    setFailure(null);
    setSaving(true);
    try {
      const unnamed = await publishIdentity.settle(accessToken);
      if (unnamed) fail({ message: unnamed });
      else if (editing) await change(editing.postId, accessToken, cutOfSave);
      else await create(accessToken, cutOfSave);
    } catch {
      fail({ message: UNREACHED });
    } finally {
      setSaving(false);
    }
  };

  const label = projectSubmitLabel(editing ? opened.words.visibility : null, words.visibility);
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
              disabled={busy}
              placeholder={PROJECT_WORDS.titlePlaceholder}
              emptyHint=""
              onChange={(title) => write({ title })}
            />
            <StoryField
              id="project-story"
              value={words.story}
              disabled={busy}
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
                      onClick={pick}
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
              {leftOut.length > 0 ? (
                <div role="status" data-testid="project-left-out" className="mt-2 flex items-start gap-2 rounded-2xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] p-3 pr-1 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[var(--ui-text-primary)]">{PROJECT_WORDS.leftOut}</p>
                    <ul className="mt-1 space-y-1 text-[var(--ui-text-muted)]">
                      {leftOutLines(leftOut).map((line, index) => <li key={leftOut[index]!.generationId}>{line}</li>)}
                    </ul>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLeftOut([])}
                    aria-label="Close"
                    className="ui-focus-ring -mt-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--ui-text-muted)] transition hover:text-[var(--ui-text-primary)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ) : null}
              {shots.length > 0 ? (
                <ProjectShotList shots={shots} disabled={busy} footRef={barRef} reveal={addedKey} onMove={onMove} onTitle={onTitle} onRemove={onRemove} />
              ) : (
                <div className="mt-2 flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[var(--ui-border-default)] p-6 text-center">
                  <Layers className="h-6 w-6 text-[var(--ui-text-muted)]" aria-hidden="true" />
                  <p className="text-balance text-sm text-[var(--ui-text-muted)]">{PROJECT_WORDS.noShots}</p>
                  <button
                    type="button"
                    onClick={pick}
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
            <VisibilityField name="project-visibility" value={words.visibility} disabled={busy} onChange={(visibility) => write({ visibility })} stacked />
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
