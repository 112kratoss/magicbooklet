'use client';

import { useRef } from 'react';
import { X } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import type { Brought } from '@/lib/video-edit-bring';
import { setShot } from '@/lib/video-edit-ops';
import { asSeen } from '@/lib/video-edit-sources';
import { shotAt } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { fileOfRoom, useEditPlan, useEditPlayer, useEditRoom, useEditSource } from '@/lib/use-video-edit';

import { EditIconButton, useEditWork } from './EditFields';
import { EDIT_REFERENCE_FOOT_STYLE, EDIT_REFERENCE_SEEN_STYLE, EDIT_REFERENCE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS;

/** What a picture or a clip comes to beside the film. A sound has nothing to look at, and is never brought here. */
export type EditCompared = Brought & { media: 'clip' | 'picture' };

/** A picture or a clip beside the film, to look from one to the other. It is no part of the edit, and is gone when the edit is closed. */
export default function EditReference({ reference, onClose }: { reference: EditCompared; onClose: () => void }) {
  const room = useEditRoom();
  const { studio, sources, media } = room;
  const state = asSeen(useEditSource(reference.source));
  const plan = useEditPlan();
  const here = useEditPlayer(({ time }) => shotAt(plan, time)?.index ?? -1);
  const clip = useRef<HTMLVideoElement | null>(null);
  const { busy, run } = useEditWork<'match'>();
  const shot = plan.shots[here]?.shot;
  const failed = () => pushToast({ tone: 'error', message: words.shot.notMatched });
  const match = () => run('match', async () => {
    if (!shot) return;
    const both = await Promise.all([shot.source, reference.source].map((source) => sources.settled(source)));
    const at = clip.current?.currentTime ?? 0;
    const look = both.every((one) => one.state === 'ready') ? await (await media()).lookLike(studio.getState().doc, shot.id, { visual: reference, at }, fileOfRoom(room)) : null;
    if (look) studio.change((doc) => setShot(doc, shot.id, { look: { shadows: 0, middle: 0, highlights: 0, ...look } }), { select: studio.getState().selection });
    else failed();
  }, failed);
  return (
    <section style={EDIT_REFERENCE_STYLE} aria-label={words.stage.compared} data-edit-reference={state.state}>
      {state.state !== 'ready' ? (
        <div role="status" style={{ ...EDIT_REFERENCE_SEEN_STYLE, display: 'grid', placeItems: 'center' }}>
          <Text variant="bodySm">{words.stage.states[state.state]}</Text>
        </div>
      ) : reference.media === 'picture' ? (
        // A file of this browser's own, which the image service cannot fetch.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={state.url} alt={reference.name} style={EDIT_REFERENCE_SEEN_STYLE} />
      ) : (
        <video ref={clip} src={state.url} aria-label={reference.name} style={EDIT_REFERENCE_SEEN_STYLE} controls muted loop playsInline />
      )}
      <div style={EDIT_REFERENCE_FOOT_STYLE}>
        <Button variant="secondary" disabled={!shot || state.state !== 'ready'} pending={busy !== null} onClick={match}>{busy ? words.shot.matching : words.stage.likeIt(here + 1)}</Button>
        <EditIconButton icon={X} label={words.stage.stopComparing} onClick={onClose} />
      </div>
    </section>
  );
}
