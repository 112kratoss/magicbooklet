'use client';

import { Crosshair, X } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { VIDEO_EDIT_LIMITS, VIDEO_EDIT_SOUND_EFFECTS, type VideoEditSoundEffect } from '@/lib/video-edit-doc';
import { clearLevels, dropLevel, dropPlace, levelPart, levelsInFilm, moveLevel, placesInFilm, putLevel, putPlace } from '@/lib/video-edit-moments';
import { editClock } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditDoc, useEditPlayer, useEditRoom } from '@/lib/use-video-edit';

import { EditSelect, EditSlider } from './EditFields';
import { ALONG_CHIP_STYLE, ALONG_CHIPS_STYLE, ALONG_DROP_STYLE, ALONG_LEVEL_STYLE, EDIT_PAIR_STYLE, EDIT_TIGHT_STACK_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS;
const L = VIDEO_EDIT_LIMITS;
/** A chip is of the moment under the playhead when it is this near. */
const HERE_S = 0.02;

const plainPercent = (value: number) => `${Math.round(value * 100)}%`;

/** The moments something was given a place at: each is pressed to go there, or let go. */
export function Moves({ id, about = true }: { id: string; about?: boolean }) {
  const { studio, player } = useEditRoom();
  const doc = useEditDoc();
  const time = useEditPlayer((state) => state.time);
  const places = placesInFilm(doc, id);
  const put = () => void studio.change((now) => putPlace(now, id, player.getState().time), { gesture: undefined });
  return (
    <div style={EDIT_TIGHT_STACK_STYLE} data-edit-moves={places.length}>
      <Text as="h3" variant="label">{words.along.moves}</Text>
      {about && places.length < 2 ? <Text variant="bodySm">{words.along.movesAbout}</Text> : null}
      {places.length > 0 ? (
        <div style={ALONG_CHIPS_STYLE}>
          {places.map((at, index) => {
            const clock = editClock(at);
            const here = Math.abs(at - time) < HERE_S;
            return (
              <span key={index} style={{ ...ALONG_CHIP_STYLE, borderColor: here ? 'var(--ui-primary)' : 'var(--ui-border-default)' }}>
                <button
                  type="button"
                  className="ui-focus-ring"
                  aria-label={words.along.place(clock)}
                  aria-pressed={here}
                  onClick={() => {
                    player.pause();
                    player.seek(at);
                  }}
                >
                  {clock}
                </button>
                <button type="button" className="ui-focus-ring" style={ALONG_DROP_STYLE} aria-label={words.along.dropPlace(clock)} title={words.along.dropPlace(clock)} onClick={() => void studio.change((now) => dropPlace(now, id, player.getState().time, index))}>
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
      <div style={places.length > 0 ? EDIT_PAIR_STYLE : EDIT_TIGHT_STACK_STYLE}>
        <Button variant="secondary" icon={Crosshair} iconPosition="start" onClick={put}>{places.length > 0 ? words.along.another : words.along.start}</Button>
        {places.length > 0 ? <Button variant="secondary" onClick={() => void studio.change((now) => dropPlace(now, id, player.getState().time))}>{words.along.stop}</Button> : null}
      </div>
    </div>
  );
}

/** How long a part is that one press turns down or up. */
const PART_S = 1;

/** The volumes along a sound, beside the line that is drawn on its strip. */
export function Levels({ id, disabled = false }: { id: string; disabled?: boolean }) {
  const { studio, player } = useEditRoom();
  const doc = useEditDoc();
  const levels = levelsInFilm(doc, id);
  const part = (volume: number) => {
    const { time } = player.getState();
    studio.change((now) => levelPart(now, id, time, time + PART_S, volume), { select: studio.getState().selection });
  };
  return (
    <div style={EDIT_TIGHT_STACK_STYLE} data-edit-levels={levels.length}>
      <Text as="h3" variant="label">{words.along.volumes}</Text>
      {levels.map(({ time, volume }, index) => {
        const clock = editClock(time);
        return (
          <div key={index} style={ALONG_LEVEL_STYLE}>
            <button type="button" className="ui-focus-ring" style={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.8125rem', color: 'var(--ui-text-secondary)' }} aria-label={words.along.at(clock)} onClick={() => player.seek(time)}>{clock}</button>
            <input
              type="range"
              min={0}
              max={2}
              step={0.01}
              value={Math.min(2, volume)}
              aria-label={words.along.at(clock)}
              aria-valuetext={plainPercent(volume)}
              className="ui-focus-ring w-full"
              style={{ accentColor: 'var(--ui-primary)', height: '1.5rem' }}
              onChange={(event) => {
                const next = Number(event.currentTarget.value);
                studio.change((now) => moveLevel(now, id, index, { volume: next }), { gesture: `level-${id}-${index}`, select: studio.getState().selection });
              }}
              onPointerUp={() => studio.settle()}
              onKeyUp={() => studio.settle()}
            />
            <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.8125rem', textAlign: 'right' }}>{plainPercent(volume)}</span>
            <button type="button" className="ui-focus-ring" style={ALONG_DROP_STYLE} aria-label={words.along.dropPoint(clock)} title={words.along.dropPoint(clock)} onClick={() => void studio.change((now) => dropLevel(now, id, index), { select: studio.getState().selection })}>
              <X className="h-3 w-3" aria-hidden />
            </button>
          </div>
        );
      })}
      <div style={EDIT_PAIR_STYLE}>
        <Button variant="secondary" disabled={disabled} onClick={() => part(0.25)}>{words.along.quieter}</Button>
        <Button variant="secondary" disabled={disabled} onClick={() => part(1.8)}>{words.along.louder}</Button>
        <Button variant="secondary" disabled={disabled} onClick={() => void studio.change((now) => putLevel(now, id, player.getState().time), { select: studio.getState().selection })}>{words.along.point}</Button>
        {levels.length > 0 ? <Button variant="secondary" onClick={() => void studio.change((now) => clearLevels(now, id), { select: studio.getState().selection })}>{words.along.even}</Button> : null}
      </div>
    </div>
  );
}

/** Higher or lower, and what it sounds like: the same for a clip's own sound and for one by itself. */
export function VoiceFields({ long, pitch = 0, effect, onPitch, onEffect, onDone }: { long: number; pitch?: number; effect?: VideoEditSoundEffect; onPitch: (pitch: number) => void; onEffect: (effect: VideoEditSoundEffect | null) => void; onDone: () => void }) {
  return (
    <>
      <EditSlider label={words.shot.pitch} value={pitch} min={-L.pitchMax} max={L.pitchMax} step={1} show={words.shot.halfTones} disabled={long > L.copiedS && pitch === 0} onChange={onPitch} onDone={onDone} />
      {long > L.copiedS ? <Text variant="bodySm">{words.shot.pitchTooLong}</Text> : null}
      <EditSelect<VideoEditSoundEffect | 'none'>
        label={words.shot.effect}
        value={effect ?? 'none'}
        options={[{ value: 'none', label: words.shot.noEffect }, ...VIDEO_EDIT_SOUND_EFFECTS.map((value) => ({ value, label: words.shot.effects[value] }))]}
        onChange={(value) => onEffect(value === 'none' ? null : value)}
      />
    </>
  );
}
