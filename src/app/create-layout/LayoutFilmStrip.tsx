'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Clapperboard, Pause, Play, Plus } from 'lucide-react';

import { Button, IconButton } from '@/components/DesignSystem';
import { LAYOUT_LIMITS } from '@/lib/layout-doc-limits';
import { filmOfEveryShot, nextLayoutId, nextShotName, trimmedCut, withCutAdded, withCutChanged, withCutMoved } from '@/lib/layout-film-edit';
import { layoutFilmById } from '@/lib/layout-film-frames';
import { filmOnScreen, layoutFilmPlanOf } from '@/lib/layout-film-player';
import { leaveFilmCut, openLayoutShot, removeFilmCut, runLayoutStudioCommand, selectFilmCut, showLayoutFilm } from '@/lib/layout-studio-commands';
import { agentClipIsDrawing } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { shotOf } from '@/lib/layout-view-host';

import {
  filmCutStyle,
  STUDIO_CUT_EDGE_STYLE,
  STUDIO_CUT_FACE_STYLE,
  STUDIO_FIELD_STYLE,
  STUDIO_FILM_PLAYHEAD_STYLE,
  STUDIO_SHOT_CHIP_ON_STYLE,
  STUDIO_SHOT_CHIP_STYLE,
  STUDIO_STRIP_ROW_STYLE,
  STUDIO_STRIP_SCROLL_STYLE,
  STUDIO_STRIP_STYLE,
} from './layout-studio-styles';

const words = LAYOUT_STUDIO_WORDS.film;
const seconds = (time: number): string => String(Math.round(time * 100) / 100);
/** The pointer travels this far before a press on a cut becomes a drag of it. */
const DRAG_PX = 6;

/**
 * Follows a press until it is let go of (`up`), taken from the page (`lost`, a finger that scrolls)
 * or given up with Escape, which is this press's alone and puts nothing else down.
 */
function followPress(target: HTMLElement, move: (at: PointerEvent) => void, end: (how: 'up' | 'lost' | 'escape') => void): void {
  const until = new AbortController();
  const { signal } = until;
  const ends = (how: 'up' | 'lost' | 'escape') => {
    until.abort();
    end(how);
  };
  target.addEventListener('pointermove', move, { signal });
  target.addEventListener('pointerup', () => ends('up'), { signal });
  target.addEventListener('pointercancel', () => ends('lost'), { signal });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      ends('escape');
    },
    { signal, capture: true },
  );
}

/** A number still being typed is written as its field is left: before a press reads the film, not after. */
const finishTyping = (): void => (document.activeElement as HTMLElement | null)?.blur?.();

/**
 * The layout's shots, and the film cut from them, under the timeline in Shoot. A shot is opened by
 * its chip. A cut is a block as wide as it lasts: a press opens its shot where the cut starts and
 * puts the cut's settings in the side column, a drag moves it, and its edges trim it. Everything a
 * drag does the side column does by fields and buttons (LayoutCutPanel), so none of it needs a mouse.
 */
export default function LayoutFilmStrip() {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  const doc = useLayoutStudio((state) => state.doc);
  const openShotId = useLayoutStudio((state) => state.shotId);
  const chosen = useLayoutStudio((state) => state.stripFilmId);
  const cut = useLayoutStudio((state) => state.filmCut);
  const playing = useLayoutStudio((state) => state.filmView?.playing ?? false);
  const onScreen = useLayoutStudio((state) => state.filmView !== null);
  const held = useLayoutStudio(agentClipIsDrawing);
  const shots = useMemo(() => (doc?.scenes ?? []).flatMap((scene) => scene.shots.map(({ id, name }) => ({ id, name }))), [doc]);
  const film = layoutFilmById(doc, chosen ?? '') ?? doc?.films?.[0] ?? null;
  const plan = layoutFilmPlanOf(doc, film?.id);
  const selected = film && cut?.filmId === film.id && cut.index < film.cuts.length ? cut.index : null;

  /** Where a dragged cut would land, while one is. */
  const [landing, setLanding] = useState<{ index: number; to: number } | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const blocks = () => [...(rowRef.current?.querySelectorAll<HTMLElement>('[data-layout-studio-cut]') ?? [])];
  /** The click that ends a drag is not a press on the cut. */
  const dragged = useRef(false);
  /** A film was just made: the focus goes to its first cut, and the rest of a double press adds none. */
  const justMade = useRef(false);
  const filmId = film?.id;
  useEffect(() => {
    if (justMade.current && filmId !== undefined) blocks()[0]?.querySelector('button')?.focus();
  }, [filmId]);
  // A long film's cuts scroll: the one that is selected is brought into sight.
  useEffect(() => {
    if (selected !== null) blocks()[selected]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  // Written straight to the element, as the timeline's playhead is: the film's clock moves every frame.
  useEffect(() => {
    const draw = () => {
      const state = store.getState();
      const shown = filmOnScreen(state);
      const line = playheadRef.current;
      if (!line) return;
      line.style.display = shown && shown.filmId === plan?.filmId ? '' : 'none';
      if (!shown || !state.filmView || shown.filmId !== plan?.filmId) return;
      const { time } = state.filmView;
      const at = [...shown.cuts].reverse().find((each) => each.startS <= time + 1e-6) ?? shown.cuts[0]!;
      const block = blocks()[at.number - 1];
      if (block) line.style.transform = `translateX(${block.offsetLeft + block.offsetWidth * Math.min(1, (time - at.startS) / at.lengthS)}px)`;
    };
    draw();
    return store.subscribe(draw);
  }, [store, plan]);

  if (!doc) return null;

  const addShot = () => {
    const { sceneId } = store.getState();
    const open = shotOf(store.getState());
    const scene = doc.scenes.find((candidate) => candidate.id === sceneId);
    if (!open || !scene) return;
    const shotId = nextLayoutId(doc, 'shot');
    const name = nextShotName(scene);
    const made = controller.commit(words.edits.newShot(name), [
      { op: 'create_shot', sceneId: scene.id, shotId, name, durationS: open.duration, copyCameraFrom: open.id },
    ]);
    if (made) openLayoutShot(store, shotId, store.getState().time);
  };
  const addToFilm = () => {
    const open = shotOf(store.getState());
    if (!film || !open) return;
    const at = selected === null ? film.cuts.length : selected + 1;
    const added = withCutAdded(doc, film, open, selected ?? undefined);
    if (!added) return controller.announce(words.full(LAYOUT_LIMITS.filmMaxS, LAYOUT_LIMITS.cutsPerFilm), 'refused');
    if (controller.commit(added.cutShort ? words.edits.addedInPart(open.name) : words.edits.added(open.name), [added.op])) selectFilmCut(store, film.id, at);
  };
  const makeFilm = () => {
    const { op, cutShort, leftOut } = filmOfEveryShot(doc, words.name);
    if (!controller.commit(words.edits.made, [op])) return;
    justMade.current = true;
    if (cutShort || leftOut.length > 0) controller.announce(words.edits.madeInPart(LAYOUT_LIMITS.filmMaxS, LAYOUT_LIMITS.cutsPerFilm, cutShort, leftOut));
  };

  const openCut = (index: number) => {
    if (!film) return;
    const { shotId, from } = film.cuts[index]!;
    openLayoutShot(store, shotId, from);
    selectFilmCut(store, film.id, index);
  };
  /** The key on a cut's own button is about that cut, selected or not, and never about who is selected in the shot. */
  const cutKey = (event: ReactKeyboardEvent, index: number) => {
    if (!film || !['Delete', 'Backspace', 'x', 'X'].includes(event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (event.repeat) return;
    leaveFilmCut(index);
    removeFilmCut({ store, controller }, film.id, index);
  };

  const dragCut = (event: ReactPointerEvent<HTMLElement>, index: number) => {
    dragged.current = false;
    if (event.button !== 0 || !film || held) return;
    finishTyping();
    const face = event.currentTarget;
    const pressed = store.getState().doc;
    const startX = event.clientX;
    let to = index;
    const move = (at: PointerEvent) => {
      if (!dragged.current && Math.abs(at.clientX - startX) < DRAG_PX) return;
      if (!dragged.current) face.setPointerCapture(at.pointerId);
      dragged.current = true;
      // Its new place: after every other cut whose middle the pointer has passed.
      to = blocks().filter((block, other) => {
        const box = block.getBoundingClientRect();
        return other !== index && at.clientX > box.left + box.width / 2;
      }).length;
      setLanding({ index, to });
    };
    followPress(face, move, (how) => {
      setLanding(null);
      const moved = dragged.current && to !== index;
      // No click follows a press that was taken from the page: the next one is a press of its own.
      if (how === 'lost') dragged.current = false;
      // The film as it is now, and only while it is the one that was pressed: an undo or an agent's
      // change under the drag has its cuts in other places.
      const now = store.getState().doc;
      const current = now === pressed ? layoutFilmById(now, film.id) : null;
      if (how !== 'up' || !moved || !current) return;
      if (controller.commit(words.edits.moved(to + 1), [withCutMoved(current, index, to)])) selectFilmCut(store, film.id, to);
    });
  };

  const trimCut = (event: ReactPointerEvent<HTMLElement>, index: number, edge: 'from' | 'to') => {
    if (event.button !== 0 || !film || held) return;
    event.preventDefault();
    finishTyping();
    // As the field just left it, which may not be on the page yet.
    let last = store.getState().doc;
    const pressed = layoutFilmById(last, film.id);
    const cut = pressed?.cuts[index];
    const lasts = layoutFilmPlanOf(last, film.id)?.cuts[index]?.lengthS;
    if (!last || !pressed || !cut || lasts === undefined) return;
    const from = last;
    const handle = event.currentTarget;
    const width = handle.parentElement?.offsetWidth ?? 0;
    if (width === 0) return;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const perPixel = lasts / width;
    selectFilmCut(store, film.id, index);
    store.setState({ filmView: null });
    const move = (at: PointerEvent) => {
      // Something else changed the layout under the drag: it is not written back over that.
      if (store.getState().doc !== last) return;
      const window = trimmedCut(from, cut, edge, (at.clientX - startX) * perPixel);
      controller.live(`trim-${film.id}-${index}-${edge}`, words.edits.changed(index + 1), [withCutChanged(pressed, index, window)]);
      last = store.getState().doc;
    };
    followPress(handle, move, (how) => {
      controller.endLive();
      if (how === 'escape' && last !== from && store.getState().doc === last) controller.takeBack();
    });
  };

  return (
    <div role="group" aria-label={words.region} style={STUDIO_STRIP_STYLE} data-layout-studio-strip>
      <div style={STUDIO_STRIP_ROW_STYLE}>
        <div role="group" aria-label={words.shots} style={STUDIO_STRIP_SCROLL_STYLE}>
          {shots.map((shot) => {
            const open = shot.id === openShotId && !onScreen;
            return (
              <button
                key={shot.id}
                type="button"
                className="ui-focus-ring"
                style={open ? STUDIO_SHOT_CHIP_ON_STYLE : STUDIO_SHOT_CHIP_STYLE}
                aria-label={words.openShot(shot.name)}
                aria-pressed={open}
                data-layout-studio-shot-chip={shot.id}
                onClick={() => {
                  // The same action from another side: the playhead stays where it is.
                  openLayoutShot(store, shot.id, store.getState().time);
                  store.setState({ filmCut: null });
                }}
              >
                {shot.name}
              </button>
            );
          })}
          <span title={words.newShotHint}>
            <Button variant="ghost" icon={Plus} iconPosition="start" onClick={addShot}>
              {words.newShot}
            </Button>
          </span>
        </div>
        {film ? (
          <span
            key="add"
            title={words.addShotHint}
            onClickCapture={(event) => {
              const restOfMake = justMade.current && event.detail > 1;
              justMade.current = false;
              if (restOfMake) event.stopPropagation();
            }}
          >
            <Button variant="ghost" icon={Plus} iconPosition="start" onClick={addToFilm} disabled={film.cuts.length >= LAYOUT_LIMITS.cutsPerFilm}>
              {words.addShot}
            </Button>
          </span>
        ) : (
          <span key="make" title={words.makeHint}>
            <Button variant="secondary" icon={Clapperboard} iconPosition="start" onClick={makeFilm}>
              {words.make}
            </Button>
          </span>
        )}
      </div>
      {film && plan ? (
        <div style={STUDIO_STRIP_ROW_STYLE}>
          <IconButton
            label={playing ? words.pause : words.play}
            icon={playing ? Pause : Play}
            onClick={() => {
              if (onScreen) runLayoutStudioCommand(store, { kind: 'togglePlay' });
              else showLayoutFilm(store, film.id, true, selected === null ? 0 : plan.cuts[selected]!.startS);
            }}
          />
          {(doc.films?.length ?? 0) > 1 ? (
            <select
              aria-label={words.which}
              className="ui-focus-ring"
              style={{ ...STUDIO_FIELD_STYLE, width: '9rem', flex: 'none' }}
              value={film.id}
              data-layout-studio-field="strip-film"
              onChange={(event) => store.setState({ stripFilmId: event.currentTarget.value, filmView: null, filmCut: null })}
            >
              {doc.films!.map((each) => (
                <option key={each.id} value={each.id}>
                  {each.name}
                </option>
              ))}
            </select>
          ) : null}
          <div ref={rowRef} role="group" aria-label={words.cuts(film.name)} style={STUDIO_STRIP_SCROLL_STYLE} data-layout-studio-film={film.id}>
            {plan.cuts.map(({ number, shotId, lengthS }, index) => {
              const name = shots.find((shot) => shot.id === shotId)?.name ?? shotId;
              const lands = landing !== null && landing.index !== landing.to && landing.to === index;
              return (
                <div
                  // By its place: two cuts can be the same window of the same shot.
                  key={index}
                  style={{
                    ...filmCutStyle(lengthS, selected === index),
                    ...(landing?.index === index ? { opacity: 0.5 } : null),
                    ...(lands ? { boxShadow: `inset ${landing!.to > landing!.index ? '-' : ''}3px 0 0 var(--ui-primary)` } : null),
                  }}
                  data-layout-studio-cut={number}
                >
                  <button
                    type="button"
                    className="ui-focus-ring"
                    style={STUDIO_CUT_FACE_STYLE}
                    aria-label={words.cut(number, name, seconds(lengthS))}
                    aria-pressed={selected === index}
                    onPointerDown={(event) => dragCut(event, index)}
                    onKeyDown={(event) => cutKey(event, index)}
                    onClick={() => {
                      if (!dragged.current) openCut(index);
                      dragged.current = false;
                    }}
                  >
                    <strong>{name}</strong>
                    <span className="tabular-nums text-[var(--ui-text-muted)]">{words.seconds(seconds(lengthS))}</span>
                  </button>
                  <span aria-hidden title={words.trimStart} style={{ ...STUDIO_CUT_EDGE_STYLE, left: 0 }} data-layout-studio-trim="from" onPointerDown={(event) => trimCut(event, index, 'from')} />
                  <span aria-hidden title={words.trimEnd} style={{ ...STUDIO_CUT_EDGE_STYLE, right: 0 }} data-layout-studio-trim="to" onPointerDown={(event) => trimCut(event, index, 'to')} />
                </div>
              );
            })}
            <div ref={playheadRef} aria-hidden style={STUDIO_FILM_PLAYHEAD_STYLE} data-layout-studio-film-playhead />
          </div>
        </div>
      ) : null}
    </div>
  );
}
