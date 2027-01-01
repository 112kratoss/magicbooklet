'use client';

import { createContext, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { ArrowRight, Check, Plus, RefreshCw, Sparkles, X, type LucideIcon } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { Button, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { openCreditTopUp } from '@/lib/credit-top-up';
import type { CatalogGenerationRequestPayload } from '@/lib/generation-model-adapters';
import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';
import { useWebGenerationModelCatalog, webCatalogStartRequest } from '@/lib/generation-model-client';
import { useCreatorQuote } from '@/lib/use-creator-quote';
import type { VideoEditAspect, VideoEditDoc, VideoEditShot } from '@/lib/video-edit-doc';
import { FILM_MODEL_FIRST, filmModels, filmRun, nearestLength, takeNote, type FilmAsk, type FilmKind, type FilmModel } from '@/lib/video-edit-filming';
import { sameFilmPlace, type FilmPlace, type FilmState } from '@/lib/video-edit-filming-run';
import { nearestAspect } from '@/lib/video-edit-frame';
import { chooseTake, dropTake } from '@/lib/video-edit-ops';
import type { StartState, StartTrouble } from '@/lib/video-edit-starts';
import type { PlacedShot, VideoEditPlan } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditDoc, useEditFilming, useEditListed, useEditRoom, useEditSource } from '@/lib/use-video-edit';
import { catalogRunQuoteInput, GENERATION_PROMPT_CEILING } from '../../../ugc-mobile/lib/model-catalog/protocol';

import { EditIconButton, EditSelect, EditSwitch, EditTrouble, stayInPanel } from './EditFields';
import { EDIT_BETWEEN_STYLE, EDIT_PAIR_STYLE, EDIT_STACK_STYLE, EDIT_TEXT_AREA_STYLE, EDIT_TIGHT_STACK_STYLE, FILM_CARD_STYLE, FILM_CHIP_STYLE, FILM_EDGE_STYLE, FILM_NEW_STYLE, FILM_PRESS_STYLE, FILM_ROW_STYLE, FILM_TRIO_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.ai;
const NEXT_SECONDS = 5;
const GAP_SECONDS = 6;

/** What was typed and chosen for a place, kept while the edit is open: choosing another shot loses nothing. */
interface Draft {
  words: string | null;
  modelId: string | null;
  seconds: number | null;
  quality: string | null;
  fromPicture: boolean;
}
const EMPTY_DRAFT: Draft = { words: null, modelId: null, seconds: null, quality: null, fromPicture: true };

interface FilmDesk {
  models: readonly GenerationModelDescriptor[];
  revision: string | null;
  /** Reads every model the site has, for the list to choose from. */
  readAll(): void;
  /** Reads one model beside those already here. */
  readOne(id: string): void;
  failed: boolean;
  retry(): void;
  /** The form that is open, and where its shot would go. */
  open: FilmPlace | null;
  setOpen: Dispatch<SetStateAction<FilmPlace | null>>;
  /** Remembers what the form for this place says as it is sent. */
  sending(place: FilmPlace): void;
  /**
   * Puts the form for this place away, and no other that was opened since: what was asked for in it is on
   * its way. Where somebody wrote on in it, or has their hand in its words, it stays with them.
   */
  done(place: FilmPlace): void;
  /** What is drawn says here what becomes of a shot, until the answer is called. */
  tells(isHere: (place: FilmPlace) => boolean): () => void;
  /** Whether what became of this shot is read on the screen now. */
  isTold(place: FilmPlace): boolean;
  draftOf(place: FilmPlace): Draft;
  keepDraft(place: FilmPlace, draft: Draft): void;
  /** What a shot after the last one costs as it is first offered. Null until it is known. */
  nextCost: number | null;
}

/** One that is filmed in place of another keeps its words, whatever stands beside it by now. */
const draftKey = ({ kind, shotId, insteadOf }: FilmPlace): string => insteadOf ?? `${kind}-${shotId}`;

/** Whether the form between two shots is open, by the second of the two: what is filmed there comes to stand before that one, in place of the first. */
export const gapFormIsOpen = (open: FilmPlace | null, nextId: string | null): boolean => open?.kind === 'gap' && open.insteadOf === undefined && open.nextId === nextId;
/** Where a form that stays open goes on once its shot has come. Between two shots that is behind the new one, which stands right behind the first of them. */
const placeBehind = (place: FilmPlace, { shots }: VideoEditDoc): FilmPlace => {
  const at = place.kind === 'gap' && place.insteadOf === undefined ? shots.findIndex(({ id }) => id === place.shotId) : -1;
  return at < 0 ? place : { ...place, shotId: shots[at + 1].id };
};

/** Somebody is writing what is to be filmed. Only one form is ever drawn, and it is the one that is open. */
const isHandInForm = (): boolean => document.activeElement?.matches('[data-edit-film] textarea') ?? false;

const DeskContext = createContext<FilmDesk | null>(null);
export function useFilmDesk(): FilmDesk {
  const desk = useContext(DeskContext);
  if (!desk) throw new Error('useFilmDesk is used outside an open edit.');
  return desk;
}
function useTells(isHere: (place: FilmPlace) => boolean): void {
  const { tells } = useFilmDesk();
  useEffect(() => tells(isHere));
}

const pick = (models: readonly FilmModel[], wanted: string | null): FilmModel | null => (
  models.find(({ id }) => id === wanted) ?? models.find(({ id }) => id === FILM_MODEL_FIRST) ?? models[0] ?? null
);

/** The price of what is asked, and of nothing while it cannot be asked yet. */
function useFilmPrice(ask: FilmAsk | null, readModelsAgain: () => void) {
  const { session } = useAuth();
  const request = useMemo(() => {
    if (!ask) return null;
    const run = filmRun(ask, null, null);
    return catalogRunQuoteInput({ ...run, inputs: run.inputs ?? [] });
  }, [ask]);
  const price = useCreatorQuote(request, session?.access_token);
  const { error } = price;
  useEffect(() => {
    // A new list of models went live while this page was open: read here, and the price is asked anew.
    if (error?.code === 'CATALOG_CHANGED' || error?.code === 'MODEL_UNAVAILABLE') readModelsAgain();
  }, [error, readModelsAgain]);
  // What a model does not do with these settings, in its own words. Asking again would not change it.
  const rule = error?.code === 'INVALID_MODEL_SETTINGS' ? Object.values(error.fieldErrors)[0] ?? null : null;
  return { ...price, rule };
}

export function EditFilmDesk({ children }: { children: ReactNode }) {
  const [all, setAll] = useState(false);
  const [one, setOne] = useState<string | null>(null);
  const catalog = useWebGenerationModelCatalog({ kind: 'video', selectedIds: one && one !== FILM_MODEL_FIRST ? [FILM_MODEL_FIRST, one] : [FILM_MODEL_FIRST], pickerOpen: all });
  const { ensureDetails, summaries } = catalog;
  const listed = summaries.filter(({ kind }) => kind === 'video').map(({ id }) => id).join();
  useEffect(() => {
    if (all && listed) ensureDetails(listed.split(','));
  }, [all, listed, ensureDetails]);
  const [open, setOpen] = useState<FilmPlace | null>(null);
  // For what is heard long after the press, from a form that is no longer drawn.
  const openNow = useRef(open);
  useEffect(() => {
    openNow.current = open;
  }, [open]);
  const [tellers] = useState(() => new Set<(place: FilmPlace) => boolean>());
  const [drafts] = useState(() => new Map<string, Draft>());
  const [sent] = useState(() => new Map<string, Draft | undefined>());
  const { studio } = useEditRoom();
  const { aspect } = useEditDoc();
  const models = useMemo(() => catalog.catalog?.models ?? [], [catalog.catalog]);
  const revision = catalog.catalog?.revision ?? null;
  const first = useMemo<FilmAsk | null>(() => {
    const model = pick(filmModels(models, 'next'), null);
    return model && revision ? { kind: 'next', model, revision, words: '', seconds: NEXT_SECONDS, quality: model.quality, aspect, fromPicture: true } : null;
  }, [models, revision, aspect]);
  const price = useFilmPrice(first, catalog.refetch);
  const desk: FilmDesk = {
    models,
    revision,
    readAll: () => setAll(true),
    readOne: setOne,
    failed: Boolean(catalog.error),
    retry: catalog.refetch,
    open,
    setOpen,
    sending: (place) => void sent.set(draftKey(place), drafts.get(draftKey(place))),
    done(place) {
      const key = draftKey(place);
      const draft = drafts.get(key);
      drafts.delete(key);
      if (draft === sent.get(key) && !(sameFilmPlace(openNow.current, place) && isHandInForm())) {
        setOpen((now) => (sameFilmPlace(now, place) ? null : now));
        return;
      }
      pushToast({ tone: 'success', message: words.goesOn });
      const { shotId } = placeBehind(place, studio.getState().doc);
      if (draft) drafts.set(draftKey({ ...place, shotId }), draft);
      setOpen((now) => (now && sameFilmPlace(now, place) ? { ...now, shotId } : now));
    },
    tells(isHere) {
      tellers.add(isHere);
      return () => void tellers.delete(isHere);
    },
    isTold: (place) => [...tellers].some((isHere) => isHere(place)),
    draftOf: (place) => drafts.get(draftKey(place)) ?? EMPTY_DRAFT,
    keepDraft: (place, draft) => void drafts.set(draftKey(place), draft),
    nextCost: price.status === 'ready' ? price.quote?.costCredits ?? null : null,
  };
  return <DeskContext.Provider value={desk}>{children}</DeskContext.Provider>;
}

/** One way to film with AI, or another thing to choose beside it: what it does, and what it costs as it is first offered. */
export function FilmRow({ icon: Icon, label, about, cost = null, onOpen }: { icon?: LucideIcon; label: string; about: string; cost?: number | null; onOpen: () => void }) {
  return (
    <button type="button" className="ui-focus-ring w-full" style={FILM_ROW_STYLE} onClick={onOpen}>
      {Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden /> : null}
      <span className="min-w-0 flex-1">
        <Text as="span" variant="label" className="block">{label}</Text>
        <Text as="span" variant="bodySm" className="block">{about}</Text>
      </span>
      {cost === null ? <ArrowRight className="h-4 w-4 shrink-0" aria-hidden /> : (
        <Text as="span" variant="bodySm" className="shrink-0"><span style={{ color: 'var(--ui-primary-strong)' }}>{VIDEO_EDIT_WORDS.credits(cost)}</span></Text>
      )}
    </button>
  );
}

/** Another take of a shot, priced as it would be filmed by what filmed it first. */
export function TakeRow({ shot, onOpen }: { shot: VideoEditShot; onOpen: () => void }) {
  const desk = useFilmDesk();
  const doc = useEditDoc();
  const creation = useEditListedOf(shot);
  const aspect = useClipShape(shot, doc.aspect);
  const madeBy = creation?.model || null;
  const { readOne, models, revision } = desk;
  useEffect(() => {
    if (madeBy) readOne(madeBy);
  }, [madeBy, readOne]);
  const ask = useMemo<FilmAsk | null>(() => {
    const model = creation === undefined ? null : pick(filmModels(models, 'take'), madeBy);
    return model && revision ? { kind: 'take', model, revision, words: '', seconds: shot.long > 0 ? shot.long : NEXT_SECONDS, quality: model.quality, aspect, fromPicture: true } : null;
  }, [creation, models, madeBy, revision, shot.long, aspect]);
  const price = useFilmPrice(ask, desk.retry);
  const seconds = ask ? nearestLength(ask.model, ask.seconds) : shot.long;
  const note = ask ? takeNote(shot, seconds) : null;
  const about = note === 'shorter' ? words.newTakeShorter(seconds, shot.long) : note === 'whole' ? words.newTakeWhole(shot.long) : words.newTakeAbout;
  return <FilmRow label={words.newTake} about={about} cost={price.status === 'ready' ? price.quote?.costCredits ?? null : null} onOpen={onOpen} />;
}

/** The part between two shots, priced as its form will open: with what was chosen in it before, where it was open before. */
export function GapRow({ icon, place, shot, next, onOpen }: { icon: LucideIcon; place: FilmPlace; shot: VideoEditShot; next: VideoEditShot; onOpen: () => void }) {
  const { models, revision, draftOf, retry } = useFilmDesk();
  const { aspect } = useEditDoc();
  const [starts, ends] = [useEditSource(shot.source), useEditSource(next.source)];
  const { modelId, seconds, quality } = draftOf(place);
  const ask = useMemo<FilmAsk | null>(() => {
    const model = pick(filmModels(models, 'gap'), modelId);
    if (!model || !revision) return null;
    const chosen = model.qualities.find(({ value }) => value === quality)?.value ?? model.quality;
    return { kind: 'gap', model, revision, words: '', seconds: nearestLength(model, seconds ?? GAP_SECONDS), quality: chosen, aspect, fromPicture: true };
  }, [models, revision, modelId, seconds, quality, aspect]);
  const price = useFilmPrice(ask, retry);
  return (
    <FilmRow
      icon={icon}
      label={VIDEO_EDIT_WORDS.shot.film}
      about={canStartOn(starts) && canStartOn(ends) ? words.gapRow : words.notReady}
      cost={price.status === 'ready' ? price.quote?.costCredits ?? null : null}
      onOpen={onOpen}
    />
  );
}

/** Why a shot was not filmed. */
const whyNot = (trouble: Exclude<NonNullable<FilmState['trouble']>, { why: 'unsure' }>): string => {
  switch (trouble.why) {
    case 'picture': return words.trouble.picture;
    case 'room': return VIDEO_EDIT_WORDS.refused[trouble.refusal];
    case 'price': return words.trouble.priced;
    case 'models': return words.trouble.models;
    default: return trouble.message;
  }
};

/** What became of a press whose form was put away before there was an answer: it is still being sent, or it was not filmed, and why. */
export function FilmNews({ isHere }: { isHere: (place: FilmPlace) => boolean }) {
  const { starting, trouble } = useEditFilming();
  useTells(isHere);
  if (starting && isHere(starting)) return <span role="status"><Text as="span" variant="bodySm">{words.sending}</Text></span>;
  return trouble && trouble.why !== 'unsure' && isHere(trouble.place) ? <EditTrouble>{whyNot(trouble)}</EditTrouble> : null;
}

/** The picture one of the two shots beside a gap has at that edge, drawn from the clip itself. */
function EdgePicture({ shot, edge, label }: { shot: VideoEditShot; edge: 'first' | 'last'; label: string }) {
  const state = useEditSource(shot.source);
  // A held picture is one moment of its clip, whichever edge it is looked at from.
  const at = shot.of ?? (edge === 'first' ? shot.in : Math.max(shot.in, shot.out - 0.04));
  return (
    <div style={FILM_EDGE_STYLE} role="img" aria-label={label} title={label}>
      {(shot.media === 'clip' || shot.of !== undefined) && state.state === 'ready' ? (
        <video key={`${state.url}-${at}`} src={`${state.url}#t=${at.toFixed(3)}`} muted playsInline preload="auto" aria-hidden className="h-full w-full object-cover" />
      ) : state.state === 'ready' || state.poster ? (
        // eslint-disable-next-line @next/next/no-img-element -- a file held in this page, which no image service can read
        <img src={state.state === 'ready' ? state.url : state.poster ?? ''} alt="" className="h-full w-full object-cover" />
      ) : null}
    </div>
  );
}

const useClipShape = (shot: VideoEditShot, aspect: VideoEditAspect): VideoEditAspect => {
  const state = useEditSource(shot.source);
  return state.state === 'ready' && state.width > 0 ? nearestAspect(state) : aspect;
};

/** There, or on its way to this page: a picture can be taken of it. */
const canStartOn = ({ state }: { state: string }): boolean => state === 'ready' || state === 'loading';

/** What to film, with what and for how much. One form for the three ways: again, next, and in between. */
export function FilmForm({ place, shot, next, instead = null }: { place: FilmPlace; shot: VideoEditShot; next: VideoEditShot | null; instead?: VideoEditShot | null }) {
  const { kind } = place;
  const desk = useFilmDesk();
  const { filming } = useEditRoom();
  const { credits: balance } = useAuth();
  const doc = useEditDoc();
  const { starting, trouble } = useEditFilming();
  const own = useClipShape(shot, doc.aspect);
  // What was asked for before: of this shot, or of the one that was never made.
  const before = kind === 'take' ? shot : instead;
  const creation = useEditListedOf(before ?? shot);
  const starts = useEditSource(shot.source);
  const ends = useEditSource((next ?? shot).source);
  const [draft, setDraft] = useState(() => desk.draftOf(place));
  const [showSettings, setShowSettings] = useState(false);
  const [asked, setAsked] = useState(false);
  const field = useRef<HTMLTextAreaElement | null>(null);
  // A start with no answer is settled before anything else is sent, whichever shot is being asked for now.
  const here = trouble && (trouble.why === 'unsure' || sameFilmPlace(trouble.place, place)) ? trouble : null;
  const change = (patch: Partial<Draft>) => {
    const now = { ...draft, ...patch };
    setDraft(now);
    desk.keepDraft(place, now);
    if (here) filming.forget();
  };
  useTells((other) => sameFilmPlace(other, place));
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);
  // A shot is filmed again by what filmed it first, where that can start on a picture.
  const madeBy = before ? creation?.model || null : null;
  const { readOne } = desk;
  useEffect(() => {
    if (madeBy) readOne(madeBy);
  }, [madeBy, readOne]);

  const { models: descriptors, revision } = desk;
  const models = useMemo(() => filmModels(descriptors, kind), [descriptors, kind]);
  const model = pick(models, draft.modelId ?? madeBy);
  const said = draft.words ?? (before ? creation?.prompt ?? '' : '');
  const seconds = model ? nearestLength(model, draft.seconds ?? (before && before.long > 0 ? before.long : kind === 'gap' ? GAP_SECONDS : NEXT_SECONDS)) : NEXT_SECONDS;
  const quality = model ? (model.qualities.some(({ value }) => value === draft.quality) ? draft.quality ?? '' : model.quality) : '';
  const fromPicture = kind !== 'take' || draft.fromPicture || !model?.needsNoPicture;
  const aspect = kind === 'take' ? own : doc.aspect;
  const ask = useMemo<FilmAsk | null>(() => (
    model && revision ? { kind, model, revision, words: said, seconds, quality, aspect, fromPicture } : null
  ), [kind, model, revision, said, seconds, quality, aspect, fromPicture]);
  // The words are no part of a price: typing asks for none.
  const priced = useMemo<FilmAsk | null>(() => (
    model && revision ? { kind, model, revision, words: '', seconds, quality, aspect, fromPicture } : null
  ), [kind, model, revision, seconds, quality, aspect, fromPicture]);
  const price = useFilmPrice(priced, desk.retry);
  const cost = price.status === 'ready' ? price.quote?.costCredits ?? null : null;
  const short = cost !== null && balance !== null && balance < cost;
  const busy = starting !== null;
  const mine = sameFilmPlace(starting, place);
  const blocked = fromPicture && !(canStartOn(starts) && canStartOn(ends));
  const wordless = said.trim() === '';
  const note = kind === 'take' && model ? takeNote(shot, seconds) : null;
  const longest = model?.lengths[model.lengths.length - 1] ?? 0;

  const start = async () => {
    if (!ask || cost === null) return;
    if (wordless) {
      setAsked(true);
      field.current?.focus();
      return;
    }
    let sent: CatalogGenerationRequestPayload | null = null;
    desk.sending(place);
    const placed = await filming.film(place, ask, (run) => (sent = webCatalogStartRequest(run, price)));
    if (placed) {
      desk.done(place);
      return;
    }
    const { trouble: left } = filming.getState();
    if (left?.why === 'price' && sent) price.costChanged(sent);
    if (left?.why === 'models') desk.retry();
    // Gone on to another place meanwhile, or this one is no more: the next shot that is asked for would wipe it unread.
    if (left && left.why !== 'unsure' && !desk.isTold(place)) pushToast({ tone: 'error', message: words.trouble.elsewhere(whyNot(left)), durationMs: 8000 });
  };

  const title = kind === 'gap' ? words.gapTitle : kind === 'next' ? words.nextTitle : words.takeTitle;
  const what = kind === 'gap' ? words.gapWhat : kind === 'next' ? words.nextWhat : words.takeWhat;
  const press = kind === 'gap' ? words.fill : words.film;
  return (
    <section style={EDIT_STACK_STYLE} aria-label={title} data-edit-film={kind}>
      <div style={EDIT_BETWEEN_STYLE}>
        <Text as="h2" variant="cardTitle">{title}</Text>
        <EditIconButton
          icon={X}
          label={words.cancel}
          small
          onClick={() => {
            // What went wrong was read here, and is not said again where the form was opened. Of another shot it is still to be read.
            if (here) filming.forget();
            desk.setOpen(null);
            stayInPanel();
          }}
        />
      </div>
      <Text variant="bodySm">{kind === 'gap' ? words.gapAbout : kind === 'next' ? words.nextAbout : words.takeAbout}</Text>
      {kind === 'gap' && next ? (
        <div style={FILM_TRIO_STYLE}>
          <EdgePicture shot={shot} edge="last" label={words.before} />
          <div style={FILM_NEW_STYLE}><Plus className="h-4 w-4" aria-hidden />{words.fresh}</div>
          <EdgePicture shot={next} edge="first" label={words.after} />
        </div>
      ) : null}
      <label style={EDIT_TIGHT_STACK_STYLE}>
        <Text as="span" variant="label">{what}</Text>
        <textarea
          ref={field}
          value={said}
          rows={3}
          maxLength={GENERATION_PROMPT_CEILING}
          placeholder={kind === 'gap' ? words.gapExample : kind === 'next' ? words.nextExample : undefined}
          aria-invalid={asked && wordless}
          className="ui-focus-ring"
          style={EDIT_TEXT_AREA_STYLE}
          onChange={(event) => change({ words: event.currentTarget.value })}
        />
        {asked && wordless ? <EditTrouble>{words.needsWords}</EditTrouble> : null}
        {kind === 'next' && shot.media === 'clip' ? <Text as="span" variant="bodySm">{words.nextMoving}</Text> : null}
      </label>
      {kind === 'take' && model?.needsNoPicture ? (
        <EditSwitch label={words.keepFirst} about={words.keepFirstAbout} value={draft.fromPicture} onChange={(value) => change({ fromPicture: value })} />
      ) : null}
      {model ? (
        <button
          type="button"
          className="ui-focus-ring"
          style={FILM_CHIP_STYLE}
          aria-expanded={showSettings}
          title={words.settings}
          onClick={() => {
            desk.readAll();
            setShowSettings(!showSettings);
          }}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden />
          {words.chip(model.name, model.qualities.find(({ value }) => value === quality)?.label ?? '', seconds)}
        </button>
      ) : null}
      {model && showSettings ? (
        <div style={EDIT_STACK_STYLE}>
          <EditSelect label={words.model} value={model.id} options={models.map(({ id, name }) => ({ value: id, label: name }))} onChange={(modelId) => change({ modelId, quality: null })} />
          <div style={EDIT_PAIR_STYLE}>
            <EditSelect label={words.longFor} value={String(seconds)} options={model.lengths.map((value) => ({ value: String(value), label: VIDEO_EDIT_WORDS.seconds(value) }))} onChange={(value) => change({ seconds: Number(value) })} />
            {model.qualities.length > 1 ? <EditSelect label={words.quality} value={quality} options={model.qualities} onChange={(value) => change({ quality: value })} /> : null}
          </div>
        </div>
      ) : null}

      <div style={FILM_PRESS_STYLE}>
      {here?.why === 'unsure' ? (
        // Before everything else: it may be paid for, whether or not a price can be had for another.
        <Unanswered place={place} />
      ) : !model && desk.failed ? (
        <div style={EDIT_BETWEEN_STYLE} role="alert">
          <Text variant="bodySm">{words.noModels}</Text>
          <Button variant="secondary" onClick={desk.retry}>{words.askAgain}</Button>
        </div>
      ) : price.pageOutOfDate ? (
        <div style={EDIT_STACK_STYLE} role="alert">
          <Text variant="bodySm">{words.oldPage}</Text>
          <Button variant="secondary" onClick={() => window.location.reload()}>{words.loadPage}</Button>
        </div>
      ) : price.rule ? (
        <EditTrouble>{price.rule}</EditTrouble>
      ) : price.status === 'error' ? (
        <div style={EDIT_BETWEEN_STYLE} role="alert">
          <Text variant="bodySm">{words.noPrice}</Text>
          <Button variant="secondary" icon={RefreshCw} iconPosition="start" onClick={price.retry}>{words.askAgain}</Button>
        </div>
      ) : (
        <>
          {here ? <EditTrouble>{whyNot(here)}</EditTrouble> : null}
          {short ? <Text variant="bodySm">{words.short(cost, balance)}</Text> : null}
          {short || here?.why === 'credits' ? (
            <Button variant={short ? 'primary' : 'secondary'} onClick={() => openCreditTopUp(cost !== null && balance !== null ? { cost, balance } : null)}>{words.topUp}</Button>
          ) : null}
          {blocked ? <Text variant="bodySm">{words.notReady}</Text> : null}
          {note === 'shorter' ? <Text variant="bodySm">{[words.takeShorter(seconds, shot.long), model && takeNote(shot, longest) === 'shorter' ? words.takeLongest(model.name, longest) : null].filter(Boolean).join(' ')}</Text> : null}
          {note === 'whole' ? <Text variant="bodySm">{words.takeWhole(shot.out - shot.in, shot.long)}</Text> : null}
          {short ? null : (
            <Button variant="primary" pending={mine} disabled={cost === null || busy || blocked} onClick={() => void start()}>
              {mine ? words.pictures : cost === null ? words.asking : press(cost)}
            </Button>
          )}
          {short ? null : <Text variant="bodySm">{words.back}</Text>}
        </>
      )}
      </div>
    </section>
  );
}

/** Asks again about a start that nobody answered, or stops asking once that was tried and there still is no answer. */
export function AskAgain({ state: { starting, trouble }, onCheck, onLeave }: { state: StartState<unknown, StartTrouble | { why: 'picture' }>; onCheck: () => void; onLeave: () => void }) {
  return (
    <>
      <Button variant="secondary" pending={starting !== null} onClick={onCheck}>{words.check}</Button>
      {trouble?.why === 'unsure' && trouble.asked && !starting ? (
        <Button
          variant="ghost"
          onClick={() => {
            onLeave();
            pushToast({ tone: 'info', message: VIDEO_EDIT_WORDS.starts.left });
          }}
        >
          {VIDEO_EDIT_WORDS.starts.leave}
        </Button>
      ) : null}
    </>
  );
}

/** A shot that may be on its way already: until that is known no other is sent. `place`: the form this stands in, where it stands in one. */
export function Unanswered({ place = null }: { place?: FilmPlace | null }) {
  const { filming } = useEditRoom();
  const desk = useFilmDesk();
  const state = useEditFilming();
  const check = async () => {
    const asked = filming.getState().trouble?.place;
    const placed = await filming.again();
    const left = filming.getState().trouble;
    if (placed && asked) desk.done(asked);
    // What came of a shot asked for in another form has no place to stand here.
    if (!placed && left && left.why !== 'unsure' && !(place && sameFilmPlace(left.place, place))) {
      pushToast({ tone: 'error', message: 'message' in left && left.message ? left.message : words.trouble.notStarted });
      filming.forget();
    }
  };
  return (
    <div style={EDIT_STACK_STYLE} role="alert" data-edit-unanswered="shot">
      <Text variant="bodySm">{words.trouble.unsure}</Text>
      <AskAgain state={state} onCheck={() => void check()} onLeave={filming.leave} />
    </div>
  );
}

/** The creation a shot is made of, or undefined for a file of the person's own: the library knows nothing of one. */
const useEditListedOf = ({ source }: VideoEditShot) => useEditListed(source.kind === 'creation' ? source.id : null);

/** A take nobody has chosen for or against yet: said while it is filmed, and both side by side once it is there. */
export function FreshTake({ shot }: { shot: VideoEditShot }) {
  const { filming, studio, sources } = useEditRoom();
  const { fresh } = useEditFilming();
  const takeId = fresh.get(shot.id);
  if (!takeId || !shot.takes.includes(takeId) || shot.source.id === takeId) return null;
  return (
    <FreshTakeCard
      key={takeId}
      shot={shot}
      takeId={takeId}
      onKeep={() => filming.decided(shot.id)}
      onRetry={() => sources.retry({ kind: 'creation', id: takeId })}
      onUse={(seconds) => {
        if (studio.change((doc) => chooseTake(doc, shot.id, takeId, seconds))) filming.decided(shot.id);
      }}
      onDrop={() => {
        filming.decided(shot.id);
        studio.correct((doc) => {
          const change = dropTake(doc, shot.id, takeId);
          return change.ok ? change.doc : doc;
        });
      }}
    />
  );
}

function FreshTakeCard({ shot, takeId, onKeep, onRetry, onUse, onDrop }: { shot: VideoEditShot; takeId: string; onKeep: () => void; onRetry: () => void; onUse: (seconds: number) => void; onDrop: () => void }) {
  const now = useEditSource(shot.source);
  const taken = useEditSource({ kind: 'creation', id: takeId });
  const [old, made] = [shot.takes.indexOf(shot.source.id) + 1, shot.takes.indexOf(takeId) + 1];
  if (taken.state === 'failed') {
    return (
      <div style={FILM_CARD_STYLE} role="status" data-edit-fresh="failed">
        <Text variant="bodySm">{words.failedTake}</Text>
        <Button variant="secondary" onClick={onDrop}>{words.understood}</Button>
      </div>
    );
  }
  if (taken.state === 'gone' || taken.state === 'broken' || taken.state === 'offline' || taken.state === 'loading') {
    // It was filmed, and paid for: it stays among the takes, whatever stops it from being seen here.
    return (
      <div style={FILM_CARD_STYLE} role="status" data-edit-fresh={taken.state}>
        <Text variant="bodySm">{words.takeStates[taken.state]}</Text>
        {taken.state === 'offline' ? <Button variant="secondary" icon={RefreshCw} iconPosition="start" onClick={onRetry}>{words.askAgain}</Button> : null}
        {taken.state === 'gone' || taken.state === 'broken' ? <Button variant="secondary" onClick={onKeep}>{words.understood}</Button> : null}
      </div>
    );
  }
  if (taken.state !== 'ready') {
    return (
      <div style={FILM_CARD_STYLE} role="status" data-edit-fresh="filming">
        <Text variant="label" className="animate-pulse motion-reduce:animate-none">{words.waiting(made)}</Text>
        <Text variant="bodySm">{words.going}</Text>
      </div>
    );
  }
  return (
    <div style={FILM_CARD_STYLE} role="status" data-edit-fresh="ready">
      <Text variant="label">{words.ready}</Text>
      <Text variant="bodySm">{words.readyAbout}</Text>
      <div style={EDIT_PAIR_STYLE}>
        {[{ n: old, url: now.state === 'ready' ? now.url : null }, { n: made, url: taken.url }].map(({ n, url }) => (
          <div key={n} style={EDIT_TIGHT_STACK_STYLE}>
            {url ? <video src={url} controls muted loop playsInline preload="auto" aria-label={VIDEO_EDIT_WORDS.shot.take(n)} style={{ width: '100%', borderRadius: 'var(--ui-radius-md)', backgroundColor: '#000' }} /> : null}
          </div>
        ))}
        <Button variant="secondary" onClick={onKeep}>{words.keep(old)}</Button>
        <Button variant="secondary" icon={Check} iconPosition="start" onClick={() => onUse(taken.seconds)}>{words.use(made)}</Button>
      </div>
    </div>
  );
}

export const filmPlace = (kind: FilmKind, shotId: string, nextId: string | null = null, insteadOf?: string): FilmPlace => ({ kind, shotId, nextId, ...(insteadOf ? { insteadOf } : {}) });

/** The form that is open for a shot, with what stands beside the shot now: a shot filmed again starts from the one that is before it today, and what is shown is what is sent. */
export function filmFormOf(open: FilmPlace | null, { shot, index }: PlacedShot, { shots }: Pick<VideoEditPlan, 'shots'>): { place: FilmPlace; from: VideoEditShot; next: VideoEditShot | null; instead: VideoEditShot | null } | null {
  if (!open) return null;
  if (open.insteadOf === undefined) return open.kind !== 'gap' && open.shotId === shot.id ? { place: open, from: shot, next: null, instead: null } : null;
  const earlier = shots[index - 1]?.shot;
  if (open.insteadOf !== shot.id || !earlier) return null;
  // Asked for to meet the shot after it, where there still is one.
  const next = open.kind === 'gap' ? shots[index + 1]?.shot ?? null : null;
  return { place: filmPlace(next ? 'gap' : 'next', earlier.id, next?.id ?? null, shot.id), from: earlier, next, instead: shot };
}
