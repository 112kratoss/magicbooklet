'use client';

import { useEffect, useMemo, useRef } from 'react';

import { Button, Surface, Text } from '@/components/DesignSystem';
import { LAYOUT_LIMITS } from '@/lib/layout-doc-limits';
import { FILM_SPEEDS, filmSpeed, filmSpeedOf, withCutChanged, withCutMoved, type FilmSpeed } from '@/lib/layout-film-edit';
import { layoutFilmById, layoutShotById } from '@/lib/layout-film-frames';
import { filmInput } from '@/lib/layout-film-ops';
import { buildLayoutFilmReport } from '@/lib/layout-film-report';
import { leaveFilmCut, removeFilmCut, selectFilmCut } from '@/lib/layout-studio-commands';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import type { AspectId } from '@/vendor/blockout/engine/types';

import { STUDIO_PAIR_STYLE, STUDIO_SECTION_STYLE } from './layout-studio-styles';
import { StudioNumberField, StudioSectionTitle, StudioSelect, StudioStepButton } from './LayoutStudioFields';

const words = LAYOUT_STUDIO_WORDS.film;
/** A dissolve or a fade as it is first asked for. */
const TRANSITION_S = 0.5;
const MOST_NOTES = 3;

/** The cut selected on the film strip: its window of the shot, how it comes in, its speed and its place. */
export default function LayoutCutPanel() {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  const doc = useLayoutStudio((state) => state.doc);
  const at = useLayoutStudio((state) => state.filmCut);
  const film = at ? layoutFilmById(doc, at.filmId) : null;
  // What an editor would say of the film as it is now, the lines that name this cut first.
  const { notes, filmShape } = useMemo(() => {
    const report = doc && at ? buildLayoutFilmReport(doc, at.filmId) : null;
    if (!report || !at) return { notes: [], filmShape: null };
    const own = new RegExp(`\\bcut ${at.index + 1}\\b`);
    // Shots of two shapes are put right by a press, not by reading.
    const said = report.problems.filter((problem) => problem.kind !== 'film_shape').map((problem) => problem.message);
    return {
      notes: [...said.filter((message) => own.test(message)), ...said.filter((message) => !own.test(message))].slice(0, MOST_NOTES),
      filmShape: said.length < report.problems.length ? (report.aspect as AspectId) : null,
    };
  }, [doc, at]);
  const cut = at ? film?.cuts[at.index] : undefined;
  // A press on the strip puts these settings at the top of the side column, which may be scrolled past it.
  const cardRef = useRef<HTMLDivElement | null>(null);
  const selected = at ? `${at.filmId} ${at.index}` : null;
  useEffect(() => {
    if (selected !== null) cardRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' });
  }, [selected]);
  if (!doc || !at || !film || !cut) return null;

  const { index } = at;
  const shot = layoutShotById(doc, cut.shotId)?.shot;
  const change = (what: Parameters<typeof withCutChanged>[2]) => controller.commit(words.edits.changed(index + 1), [withCutChanged(film, index, what)]);
  const move = (to: number) => {
    if (controller.commit(words.edits.moved(to + 1), [withCutMoved(film, index, to)])) selectFilmCut(store, film.id, to);
  };
  const speed = filmSpeedOf(cut);
  // The first cut has nothing before it to dissolve from.
  const transitions = (['cut', 'dissolve', 'fade'] as const).filter((kind) => index > 0 || kind !== 'dissolve');

  return (
    <Surface variant="panel" padding="sm" className="rounded-3xl">
      <div ref={cardRef}>
        <StudioSectionTitle>{words.panelTitle(index + 1, shot?.name ?? cut.shotId)}</StudioSectionTitle>
      </div>
      <div style={STUDIO_SECTION_STYLE} data-layout-studio-cut-panel={index + 1}>
        <div style={STUDIO_PAIR_STYLE}>
          <StudioNumberField label={words.from} value={cut.from} min={0} max={cut.to} step={0.1} onCommit={(fromS) => change({ fromS })} dataName="cut-from" />
          <StudioNumberField label={words.to} value={cut.to} min={cut.from} max={shot?.duration} step={0.1} onCommit={(toS) => change({ toS })} dataName="cut-to" />
        </div>
        <StudioSelect
          label={words.comesIn}
          value={cut.in?.kind ?? 'cut'}
          options={transitions.map((kind) => ({ value: kind, label: words.transitions[kind] }))}
          onChange={(kind) => change({ in: kind === 'cut' ? null : { kind: kind as 'dissolve' | 'fade', s: cut.in?.s ?? TRANSITION_S } })}
          dataName="cut-in"
        />
        {cut.in ? (
          <StudioNumberField
            label={words.transitionLength}
            value={cut.in.s}
            min={LAYOUT_LIMITS.transitionMinS}
            max={LAYOUT_LIMITS.transitionMaxS}
            step={0.1}
            onCommit={(s) => change({ in: { kind: cut.in!.kind, s } })}
            dataName="cut-in-length"
          />
        ) : null}
        <StudioSelect
          label={words.speed}
          value={speed}
          options={[...FILM_SPEEDS, ...(speed === 'own' ? (['own'] as const) : [])].map((name) => ({ value: name, label: words.speeds[name] }))}
          onChange={(name) => {
            if (name !== 'own') change({ speed: filmSpeed(name as FilmSpeed, cut) });
          }}
          dataName="cut-speed"
        />
        <div style={STUDIO_PAIR_STYLE}>
          <StudioStepButton disabled={index === 0} onClick={() => move(index - 1)}>
            {words.earlier}
          </StudioStepButton>
          <StudioStepButton disabled={index === film.cuts.length - 1} onClick={() => move(index + 1)}>
            {words.later}
          </StudioStepButton>
        </div>
        {index === film.cuts.length - 1 ? (
          <StudioNumberField
            label={words.fadeOut}
            value={film.fadeOut ?? 0}
            min={0}
            max={LAYOUT_LIMITS.transitionMaxS}
            step={0.1}
            onCommit={(s) => {
              const op = filmInput(film);
              if (s > 0) op.fadeOutS = s;
              else delete op.fadeOutS;
              controller.commit(words.edits.fadeOut, [op]);
            }}
            dataName="film-fade-out"
          />
        ) : null}
        <Button
          variant="ghost"
          onClick={() => {
            leaveFilmCut(index);
            removeFilmCut({ store, controller }, film.id, index);
          }}
        >
          {words.remove}
        </Button>
        {filmShape ? (
          <Button variant="secondary" onClick={() => controller.commit(words.edits.shape(filmShape), [{ ...filmInput(film), aspect: filmShape }])}>
            {words.oneShape(filmShape)}
          </Button>
        ) : null}
        {notes.length > 0 ? (
          <div data-layout-studio-film-notes>
            <Text variant="label" as="p">
              {words.notes}
            </Text>
            {notes.map((note) => (
              <Text key={note} variant="bodySm">
                {note.charAt(0).toUpperCase() + note.slice(1)}
              </Text>
            ))}
          </div>
        ) : null}
      </div>
    </Surface>
  );
}
