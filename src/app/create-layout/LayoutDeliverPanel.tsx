'use client';

import { useEffect, useMemo, useRef } from 'react';

import { Button, Surface, Text } from '@/components/DesignSystem';
import { useWebGenerationModelCatalog } from '@/lib/generation-model-client';
import { filmEffectPromptWordsInSteps, shotEffectPromptWords } from '@/lib/layout-effects-moments';
import { layoutClipModelsFromCatalog } from '@/lib/layout-deliver-catalog';
import { chosenLayoutClipModel, LAYOUT_CLIP_MODEL_IDS, runLengthsInWords, type LayoutClipModel } from '@/lib/layout-deliver-models';
import { layoutClipProblems, planLayoutExport, type LayoutClipProblem } from '@/lib/layout-export-plan';
import { filmOfLength } from '@/lib/layout-film-edit';
import { layoutFilmById, planLayoutFilm } from '@/lib/layout-film-frames';
import { filmInput } from '@/lib/layout-film-ops';
import { planLayoutFilmExport } from '@/lib/layout-film-source';
import type { InSteps } from '@/lib/layout-in-steps';
import { layoutHandOffAddress } from '@/lib/layout-studio-deliver';
import { agentClipIsDrawing } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { useLayoutWork } from '@/lib/use-layout-work';
import { shotOf } from '@/lib/layout-view-host';

import { layoutModelLine } from '../../../ugc-mobile/lib/layout-reference/layout-reference';

import {
  STUDIO_ACTIONS_STACK_STYLE,
  STUDIO_CLIP_PLAYER_STYLE,
  STUDIO_COPY_WHOLE_STYLE,
  STUDIO_PAIR_STYLE,
  STUDIO_PROGRESS_STYLE,
  STUDIO_REFUSED_STYLE,
  STUDIO_SECTION_STYLE,
  STUDIO_SPLIT_ACTIONS_STYLE,
  STUDIO_SPLIT_CARDS_STYLE,
} from './layout-studio-styles';
import LayoutPromptCard from './LayoutPromptCard';
import { StudioSectionTitle, StudioSelect } from './LayoutStudioFields';

const MODEL_IDS = [...LAYOUT_CLIP_MODEL_IDS];
const words = LAYOUT_STUDIO_WORDS.deliver;

/**
 * The models a layout clip can be made for, each with what it asks of one, read off the catalog's
 * own descriptors (`layout-deliver-catalog.ts`): the same published facts the video creator reads,
 * less the lengths a run with a clip cannot have. The ids asked about are the ones the layout lines
 * have words for; whether each is offered is the catalog's to say. `standing` is
 * `ready` once every one of them is either described or said to be gone. A catalog that cannot be
 * read offers no list: the app's built-in table may hold a model the catalog has withdrawn.
 */
function useLayoutClipModels(): { models: LayoutClipModel[]; standing: 'loading' | 'ready' | 'failed'; retry: () => void } {
  const catalog = useWebGenerationModelCatalog({ kind: 'video', selectedIds: MODEL_IDS });
  const descriptors = catalog.catalog?.models;
  const missing = catalog.missingIds;
  const settled = descriptors !== undefined && MODEL_IDS.every((id) => missing.includes(id) || descriptors.some((model) => model.id === id));
  const models = useMemo(() => (settled && descriptors ? layoutClipModelsFromCatalog(descriptors) : []), [settled, descriptors]);
  return { models, standing: settled ? 'ready' : catalog.error ? 'failed' : 'loading', retry: catalog.refetch };
}

function problemWords(problem: LayoutClipProblem, model: LayoutClipModel, what: 'shot' | 'film'): string {
  if (problem.kind === 'shape') {
    return problem.setTo ? words.problems.shape(model.name, problem.shotAspect) : words.problems.shapeNone(model.name);
  }
  const seconds = Math.round(problem.shotSeconds * 100) / 100;
  if (problem.why === 'clipTooLong') return words.problems.clipTooLong(model.name, seconds, model.maxClipSeconds ?? problem.setTo, what);
  if (problem.why === 'clipTooShort') return words.problems.clipTooShort(model.name, seconds, model.minClipSeconds ?? problem.setTo, what);
  return words.problems.notARunLength(model.name, runLengthsInWords(model.runLengths), seconds, what);
}

/**
 * Deliver: which model the clip is for and what that model asks of it, what the clip will be, what
 * about the shot does not fit with the one press that fixes it, and the export itself.
 */
export default function LayoutDeliverPanel() {
  const store = useLayoutStudioStore();
  const { controller, deliver } = useLayoutStudioActions();
  const { models, standing, retry } = useLayoutClipModels();
  const chosenId = useLayoutStudio((state) => state.deliverModelId);
  const duration = useLayoutStudio((state) => shotOf(state)?.duration ?? 0);
  const fps = useLayoutStudio((state) => shotOf(state)?.fps ?? 24);
  const aspect = useLayoutStudio((state) => shotOf(state)?.aspect ?? '16:9');
  const doc = useLayoutStudio((state) => state.doc);
  const shotId = useLayoutStudio((state) => state.shotId);
  const state = useLayoutStudio((studio) => studio.deliver);
  // An agent's clip is being drawn: the layout is held, and a second export cannot begin beside it.
  const held = useLayoutStudio(agentClipIsDrawing);
  const agentChangeWaits = useLayoutStudio(({ agentChange, layoutId: open, docVersion }) => agentChange !== null && agentChange.layoutId === open && agentChange.docVersion > docVersion);
  const model = chosenLayoutClipModel(models, chosenId);
  const documented = models.find((candidate) => candidate.documented) ?? null;

  const films = doc?.films;
  const askedFilmId = useLayoutStudio((studio) => studio.deliverFilmId);
  // A film that was undone, or removed by an agent, leaves the shot to be delivered.
  const film = askedFilmId ? layoutFilmById(doc, askedFilmId) : null;
  const sayEffects = useMemo((): (() => InSteps<string>) | null => {
    if (!doc) return null;
    if (film) return () => filmEffectPromptWordsInSteps(doc, film);
    if (!shotId) return null;
    return function* () {
      return shotEffectPromptWords(doc, shotId);
    };
  }, [doc, film, shotId]);
  const { value: effectWords } = useLayoutWork(sayEffects);
  const filmPlan = useMemo(() => (doc && film ? planLayoutFilm(doc, film) : null), [doc, film]);
  const filmId = filmPlan ? filmPlan.filmId : null;
  const what = filmId ? 'film' : 'shot';
  const shot = useMemo(
    () => (filmPlan ? { duration: filmPlan.durationS, fps: filmPlan.fps, aspect: filmPlan.aspect } : { duration, fps, aspect }),
    [filmPlan, duration, fps, aspect],
  );
  const plan = useMemo(() => (filmPlan ? planLayoutFilmExport(filmPlan) : planLayoutExport(shot)), [filmPlan, shot]);
  const problems = model ? layoutClipProblems(shot, model) : [];

  // The nearest length the model runs that the film's last cut can make up by itself.
  const wrongLength = problems.find((problem) => problem.kind === 'length');
  let filmFit: { seconds: number; op: NonNullable<ReturnType<typeof filmOfLength>> } | null = null;
  if (doc && film && model && wrongLength) {
    const offered = model.runLengths
      .filter((length) => length <= (model.maxClipSeconds ?? Infinity) && length >= (model.minClipSeconds ?? 0))
      .sort((a, b) => Math.abs(a - shot.duration) - Math.abs(b - shot.duration));
    for (const seconds of [wrongLength.setTo, ...offered]) {
      const op = filmOfLength(doc, film, seconds);
      if (!op) continue;
      filmFit = { seconds, op };
      break;
    }
  }

  // What the clip will be is what the view shows: the film, or the open shot. A film that comes up
  // from black is shown from where it has: black would read as nothing there.
  useEffect(() => {
    const { doc: now } = store.getState();
    const opens = filmId && now ? layoutFilmById(now, filmId) : null;
    const first = opens && now ? planLayoutFilm(now, opens) : null;
    store.setState({ filmView: first ? { id: first.filmId, time: first.cuts[0]!.inFrames / first.fps, playing: false } : null });
  }, [store, filmId]);

  // The encoder is fetched as Deliver opens, so the press on Export does not wait for it.
  useEffect(() => deliver.warm(), [deliver]);
  // Said once, as the drawing ends, in the studio's live region.
  const { phase } = state;
  const frames = state.clip?.frames ?? 0;
  useEffect(() => {
    if (phase === 'ready') controller.announce(words.finished(frames));
    if (phase === 'cancelled') controller.announce(words.cancelled);
    if (phase === 'failed') controller.announce(words.failed, 'refused');
  }, [phase, frames, controller]);
  // And how storing ended: the sentence and the button that appear then are in no live region of
  // their own (the "Saving" line, which is, has just been taken away). The first time it is said
  // of a clip it follows "Export finished" by a moment and takes its place in the one notice, so
  // it says that too: the clip was made, and it is saved (or was not). A later try says its own
  // outcome alone.
  const { storing, storeProblem } = state;
  const clipUrl = state.clip?.url ?? null;
  const outcomeSaidOf = useRef<string | null>(null);
  const storingSeen = useRef<string | null>(null);
  useEffect(() => {
    // Said when storing changes, not when anything else here does: a second export beginning
    // beside a stored clip is not that clip being saved again.
    const seen = `${clipUrl} ${storing} ${storeProblem}`;
    if (storingSeen.current === seen) return;
    storingSeen.current = seen;
    if (storing !== 'stored' && storing !== 'failed') return;
    const first = clipUrl !== null && outcomeSaidOf.current !== clipUrl && phase === 'ready';
    outcomeSaidOf.current = clipUrl;
    // In the bar's one line: the sentence with the reason and what to do is with the actions.
    const outcome = first
      ? storing === 'stored'
        ? words.finishedStored(frames)
        : words.finishedNotStored(frames)
      : storing === 'stored'
        ? words.stored
        : storeProblem === 'clipInUse'
          ? words.clipInUseNotice
          : words.notStored;
    controller.announce(outcome, storing === 'stored' ? 'done' : 'refused');
  }, [storing, storeProblem, controller, clipUrl, phase, frames]);

  const busy = phase === 'checking' || phase === 'drawing';
  const clip = state.clip;
  // Of the layout as it was, or of the film while the shot is asked for, or the other way round.
  const stale = clip !== null && clip.doc !== doc;
  const ofAnother = clip !== null && (clip.filmId ?? null) !== filmId;
  /** A clip of the layout as it stands. */
  const current = clip !== null && !stale && !ofAnother;
  // A clip is made for the chosen model and held to its limits, so one that does not fit is not
  // made: what is wrong and the press that fixes it are in the card above. Until the models are
  // here there is nothing to hold it to; when they cannot be read, the clip is made for none.
  const fitsModel = model !== null && problems.length === 0;
  const canExport = !held && standing !== 'loading' && (model === null || fitsModel);
  const madeOf = filmId ? { model, filmId } : { model };
  const madeFor = clip?.modelId ? (models.find((candidate) => candidate.id === clip.modelId)?.name ?? null) : null;
  /** The clip stands, and was made for another model than the one chosen now. */
  const forAnotherModel = current && model !== null && clip !== null && clip.modelId !== model.id;

  const saveStoryboard = async (id: string): Promise<void> => {
    const board = await deliver.storyboard(id, getComputedStyle(document.body).fontFamily);
    if (!board) return void controller.announce(words.storyboardFailed, 'refused');
    const url = URL.createObjectURL(board.picture);
    const link = document.createElement('a');
    link.href = url;
    link.download = board.fileName;
    link.click();
    // The browser has the file's bytes once the press is over.
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
    controller.announce(words.storyboardSaved);
  };

  // The cards scroll as one column, over the actions. A finished clip's card is brought into sight
  // as it arrives.
  const clipRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (clipUrl) clipRef.current?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
  }, [clipUrl]);

  // The button that was pressed goes away as the export starts, as the clip arrives, and as a
  // clip that was not stored is tried again. The focus would fall to the page's body, outside the
  // studio, where its keys are not heard and a screen reader is nowhere: it is kept with the actions.
  const cardRef = useRef<HTMLDivElement | null>(null);
  const actionsBefore = useRef(`${phase} ${storing}`);
  useEffect(() => {
    const now = `${phase} ${storing}`;
    if (actionsBefore.current === now) return;
    actionsBefore.current = now;
    const focused = document.activeElement;
    if (!focused || focused === document.body) cardRef.current?.focus({ preventScroll: true });
  }, [phase, storing]);

  // The player and the stills hold their shape before their pictures load, so the card is its
  // full height when it is scrolled to and nothing moves after.
  const clipBoxStyle = useMemo(
    () => (clip ? { ...STUDIO_CLIP_PLAYER_STYLE, aspectRatio: `${clip.width} / ${clip.height}` } : STUDIO_CLIP_PLAYER_STYLE),
    [clip],
  );

  return (
    <>
      <div style={STUDIO_SPLIT_CARDS_STYLE} data-layout-studio-deliver-cards>
        <Surface variant="panel" padding="sm" className="rounded-3xl">
          {standing !== 'ready' || models.length === 0 ? <StudioSectionTitle>{words.modelTitle}</StudioSectionTitle> : null}
          {standing === 'loading' ? (
            <div style={STUDIO_SECTION_STYLE} role="status">
              <Text variant="bodySm">{words.modelsLoading}</Text>
            </div>
          ) : standing === 'failed' ? (
            <div style={STUDIO_SECTION_STYLE} role="status">
              <Text variant="bodySm">{words.modelsFailed}</Text>
              <Button variant="secondary" onClick={retry}>
                {words.modelsRetry}
              </Button>
            </div>
          ) : models.length === 0 ? (
            <div style={STUDIO_SECTION_STYLE}>
              <Text variant="bodySm">{words.noModels}</Text>
            </div>
          ) : (
            // A select, not a row for each model: the column is short, and the clip and its Export
            // stay in sight under it. The label is the card's title.
            <div style={STUDIO_SECTION_STYLE} data-layout-studio-models>
              <StudioSelect
                label={words.modelTitle}
                value={model?.id ?? ''}
                options={models.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
                onChange={(id) => store.setState({ deliverModelId: id })}
                dataName="deliver-model"
              />
              {model ? (
                <>
                  <Text variant="bodySm" className="tabular-nums">
                    {[
                      words.modelRuns(runLengthsInWords(model.runLengths)),
                      model.maxClipSeconds !== null ? words.modelClipUpTo(model.maxClipSeconds) : null,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  </Text>
                  {/* The video creator's own sentence for what this model does with a layout. */}
                  <Text variant="bodySm">{layoutModelLine(model, documented?.name ?? model.name)}</Text>
                </>
              ) : null}
            </div>
          )}
        </Surface>

        <Surface variant="panel" padding="sm" className="rounded-3xl">
          <StudioSectionTitle>{words.clipTitle}</StudioSectionTitle>
          <div style={STUDIO_SECTION_STYLE} data-layout-studio-clip-plan>
            {films?.length ? (
              <StudioSelect
                label={words.clipOf}
                value={filmId ?? ''}
                options={[{ value: '', label: words.thisShot }, ...films.map((each) => ({ value: each.id, label: words.wholeFilm(each.name) }))]}
                onChange={(id) => store.setState({ deliverFilmId: id || null })}
                dataName="deliver-film"
              />
            ) : null}
            <Text variant="label" as="p" className="tabular-nums">
              {words.clipLine({ seconds: plan.durationS, width: plan.width, height: plan.height, aspect: plan.aspect, frames: plan.frameCount })}
            </Text>
            <Text variant="bodySm">{words.clipLook}</Text>
            {filmPlan ? (
              <>
                <Text variant="bodySm">{words.filmCuts(filmPlan.cuts.length)}</Text>
                <Button variant="secondary" disabled={busy || held} onClick={() => void saveStoryboard(filmPlan.filmId)}>
                  {words.storyboard}
                </Button>
                <Text variant="bodySm">{words.storyboardWhat}</Text>
              </>
            ) : null}
            {effectWords ? (
              <div style={STUDIO_SECTION_STYLE} data-layout-studio-effect-words>
                <Text variant="bodySm">{words.effectWords}</Text>
                <Text variant="bodySm">
                  {/* One press takes the whole sentence. */}
                  <span style={STUDIO_COPY_WHOLE_STYLE}>{effectWords}</span>
                </Text>
              </div>
            ) : null}
            {model && problems.length === 0 ? <Text variant="bodySm">{words.fits(model.name)}</Text> : null}
            {model
              ? problems.map((problem) => (
                  <div key={problem.kind} style={STUDIO_SECTION_STYLE} data-layout-studio-problem={problem.kind}>
                    <Text variant="bodySm">
                      <span style={STUDIO_REFUSED_STYLE}>{problemWords(problem, model, what)}</span>
                    </Text>
                    {/* A film is as long as its cuts are: the last one gives, where it has enough. */}
                    {problem.kind === 'length' && film ? (
                      filmFit ? (
                        <>
                          <Button variant="secondary" disabled={busy || held} onClick={() => controller.commit(words.setFilmLength(filmFit.seconds), [filmFit.op])}>
                            {words.setFilmLength(filmFit.seconds)}
                          </Button>
                          <Text variant="bodySm">{words.setFilmLengthHow}</Text>
                        </>
                      ) : (
                        <Text variant="bodySm">{words.filmLength}</Text>
                      )
                    ) : problem.kind === 'length' ? (
                      <Button variant="secondary" disabled={busy || held} onClick={() => controller.setShot({ durationS: problem.setTo })}>
                        {words.setLength(problem.setTo)}
                      </Button>
                    ) : problem.setTo ? (
                      <Button
                        variant="secondary"
                        disabled={busy || held}
                        onClick={() => {
                          if (!problem.setTo) return;
                          if (film) controller.commit(words.setShape(problem.setTo), [{ ...filmInput(film), aspect: problem.setTo }]);
                          else controller.setShot({ aspect: problem.setTo });
                        }}
                      >
                        {words.setShape(problem.setTo)}
                      </Button>
                    ) : null}
                  </div>
                ))
              : null}
          </div>
        </Surface>

        {clip && !busy ? (
          <Surface variant="panel" padding="sm" className="rounded-3xl">
            <StudioSectionTitle>{words.exportTitle}</StudioSectionTitle>
            <div ref={clipRef} style={STUDIO_SECTION_STYLE} data-layout-studio-clip>
              {/* A layout clip has no sound, so there is nothing to mute or caption. */}
              <video src={clip.url} controls loop playsInline muted aria-label={words.player} style={clipBoxStyle} />
              <div style={STUDIO_PAIR_STYLE}>
                {clip.firstFrameUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- an object URL of a frame just drawn: nothing for the image optimizer to fetch
                  <img src={clip.firstFrameUrl} alt={words.firstFrame} title={words.firstFrame} style={clipBoxStyle} />
                ) : null}
                {clip.lastFrameUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- as above
                  <img src={clip.lastFrameUrl} alt={words.lastFrame} title={words.lastFrame} style={clipBoxStyle} />
                ) : null}
              </div>
              <Text variant="bodySm" className="tabular-nums text-[var(--ui-text-muted)]">
                {words.clipLine({ seconds: clip.durationS, width: clip.width, height: clip.height, aspect: clip.aspect, frames: clip.frames })}
                {'. '}
                {words.madeIn({ megabytes: (clip.bytes / 1_000_000).toFixed(2), seconds: (clip.ms / 1000).toFixed(1) })}
                {madeFor ? `. ${words.madeFor(madeFor)}` : ''}
              </Text>
            </div>
          </Surface>
        ) : null}

        <LayoutPromptCard clipModelId={model?.id ?? null} filmId={filmId} />
      </div>

      {/*
        What can be done, under the cards and outside what scrolls: in sight whatever is above it.
        Where the column has no room for all of it and eight rems of cards (a short window, very
        large text), it scrolls by itself, so no action is cut with no way to reach it.
      */}
      <div style={STUDIO_SPLIT_ACTIONS_STYLE} data-layout-studio-actions>
        <Surface variant="panel" padding="sm" className="rounded-3xl">
          <div
            ref={cardRef}
            tabIndex={-1}
            role="group"
            aria-label={words.exportTitle}
            className="outline-none"
            style={STUDIO_ACTIONS_STACK_STYLE}
            data-layout-studio-export={phase}
          >
            {phase === 'unsupported' ? (
              <div role="alert">
                <Text variant="label" as="p">
                  {LAYOUT_STUDIO_WORDS.noEncoder.title}
                </Text>
                <Text variant="bodySm">{LAYOUT_STUDIO_WORDS.noEncoder.body}</Text>
              </div>
            ) : busy ? (
              <>
                <progress
                  value={state.done}
                  max={Math.max(1, state.total)}
                  aria-label={words.exportTitle}
                  style={STUDIO_PROGRESS_STYLE}
                />
                <Text variant="bodySm" className="tabular-nums">
                  {phase === 'checking' ? words.checking : words.progress(state.done, state.total)}
                </Text>
                <Button variant="secondary" onClick={() => deliver.cancel()}>
                  {words.cancel}
                </Button>
              </>
            ) : current && clip ? (
              // A clip of the layout as it stands: what to do with it. Making it again would make
              // the same file, so Export comes back when the layout has changed.
              <>
                {state.storing === 'failed' ? (
                  <>
                    <Text variant="bodySm">
                      <span style={STUDIO_REFUSED_STYLE}>{state.storeProblem === 'clipInUse' ? words.storeClipInUse : words.storeFailed}</span>
                    </Text>
                    <Button variant="primary" onClick={() => void deliver.store()}>
                      {words.storeAgain}
                    </Button>
                    <div role="status">{agentChangeWaits ? <Text variant="bodySm">{words.agentChangeWaits}</Text> : null}</div>
                  </>
                ) : state.storing === 'stored' && state.exportId && state.exportLayoutId ? (
                  <Button
                    variant="primary"
                    // The model the clip was made for and held to, whichever is chosen now. And the
                    // layout the export was recorded for, which after a copy is not the one open.
                    href={layoutHandOffAddress({ exportId: state.exportId, layoutId: state.exportLayoutId, modelId: clip.modelId, aspect: clip.aspect, film: Boolean(clip.filmId) })}
                    prefetch={false}
                  >
                    {words.useInCreator}
                  </Button>
                ) : (
                  <div role="status">
                    <Text variant="bodySm">{words.storing}</Text>
                  </div>
                )}
                <a href={clip.url} download={clip.fileName} className="ui-button ui-button-secondary ui-focus-ring" data-layout-studio-download>
                  {words.download}
                </a>
                {/* Another model chosen since: the same shot is made again for it, held to its limits. */}
                {forAnotherModel && model ? (
                  <>
                    <Button variant="secondary" disabled={!canExport} onClick={() => void deliver.start(plan, madeOf)}>
                      {words.exportFor(model.name)}
                    </Button>
                    {!fitsModel ? <Text variant="bodySm">{words.exportNeedsFit(model.name, what)}</Text> : null}
                  </>
                ) : null}
              </>
            ) : (
              <>
                {phase === 'cancelled' ? <Text variant="bodySm">{words.cancelled}</Text> : null}
                {phase === 'failed' ? (
                  <Text variant="bodySm">
                    <span style={STUDIO_REFUSED_STYLE}>{words.failed}</span>
                  </Text>
                ) : null}
                {stale ? (
                  <Text variant="bodySm">
                    <span style={STUDIO_REFUSED_STYLE}>{words.stale}</span>
                  </Text>
                ) : null}
                <Button variant="primary" disabled={!canExport} onClick={() => void deliver.start(plan, madeOf)}>
                  {clip && !ofAnother ? words.exportAgain : filmId ? words.exportFilm : words.export}
                </Button>
                {model && !fitsModel ? <Text variant="bodySm">{words.exportNeedsFit(model.name, what)}</Text> : null}
                {/* The clip made before the change can still be played above, and kept. */}
                {clip ? (
                  <a href={clip.url} download={clip.fileName} className="ui-button ui-button-secondary ui-focus-ring" data-layout-studio-download>
                    {words.download}
                  </a>
                ) : null}
              </>
            )}
          </div>
        </Surface>
      </div>
    </>
  );
}
