'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { Button, Surface, Text } from '@/components/DesignSystem';
import { cuesInOrder, LAYOUT_CUE_KINDS, LAYOUT_CUES, type LayoutCue, type LayoutCueKind } from '@/lib/layout-cues';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { subjectName } from '@/lib/layout-studio-controller';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { sceneOf, shotOf } from '@/lib/layout-view-host';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { assetSpec } from '@/vendor/blockout/engine/assets';

import { STUDIO_PAIR_STYLE, STUDIO_REFUSED_STYLE, STUDIO_SECTION_STYLE } from './layout-studio-styles';
import { inOneLine, isEnter, StudioField, StudioNumberField, StudioSectionTitle, StudioSelect, StudioTextField, useHeldField } from './LayoutStudioFields';

const words = LAYOUT_STUDIO_WORDS.sound;

type CueChange = Partial<Omit<NonNullable<Extract<LayoutOp, { op: 'set_cues' }>['cues']>[number], 'cueId'>>;

/**
 * A cue that is not made yet. It is made with Add or Enter and by nothing else: leaving the field, on
 * the way to Cancel or anywhere, keeps what was typed and adds nothing. Words that are turned down
 * stay, with the reason under them.
 */
function NewCue({ kind, onDone }: { kind: LayoutCueKind; onDone: () => void }) {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  const held = useHeldField();
  const field = useRef<HTMLInputElement | null>(null);
  const reasonId = useId();
  const [refused, setRefused] = useState('');
  useEffect(() => field.current?.focus(), []);

  const add = () => {
    const text = inOneLine(field.current?.value ?? '');
    if (text !== '' && controller.addCue(kind, text)) return onDone();
    if (text !== '') setRefused(store.getState().notice?.text ?? '');
    field.current?.focus();
  };
  return (
    <div role="group" aria-label={words.add[kind]} className="flex flex-col gap-2 pt-2" data-layout-studio-cue="">
      <StudioField label={words.write[kind]}>
        {(id) => (
          <input
            ref={field}
            id={id}
            type="text"
            maxLength={LAYOUT_CUES.textLength}
            className="ui-focus-ring"
            {...held}
            aria-invalid={refused !== ''}
            aria-describedby={refused ? reasonId : undefined}
            data-layout-studio-field="cue-new"
            onChange={() => setRefused('')}
            onKeyDown={(event) => {
              if (!isEnter(event)) return;
              event.preventDefault();
              add();
            }}
          />
        )}
      </StudioField>
      {refused ? (
        <Text variant="bodySm" id={reasonId}>
          <span style={STUDIO_REFUSED_STYLE}>{refused}</span>
        </Text>
      ) : null}
      <div style={STUDIO_PAIR_STYLE}>
        <Button variant="secondary" onClick={add}>
          {words.addIt}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          {words.cancel}
        </Button>
      </div>
    </div>
  );
}

/** What is heard in the shot: its lines, sounds and music, in the order they come. */
export default function LayoutSoundCard() {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  const scene = useLayoutStudio(sceneOf);
  const cues = useLayoutStudio((state) => shotOf(state)?.cues ?? null);
  const people = (scene?.entities ?? []).filter((entity) => ['people', 'animals'].includes(assetSpec(entity.assetId).category));
  const speakers = people.map((entity) => ({ value: entity.id, label: subjectName(scene, entity.id) }));
  const list = cuesInOrder(cues ?? []);
  // A new cue is made once it has words: nothing stands in for them, since what is here goes into the prompt.
  const [draft, setDraft] = useState<LayoutCueKind | null>(null);
  // The field of a new cue takes the focus as it opens. As it goes, the focus goes back to the button that opened it.
  const id = useId();
  const opened = useRef<LayoutCueKind | null>(null);
  useEffect(() => {
    if (draft === null && opened.current) document.getElementById(`${id}-${opened.current}`)?.focus();
    opened.current = draft;
  }, [draft, id]);

  const name = (cue: LayoutCue) => words.cue(words.kinds[cue.kind], Math.round(cue.at * 10) / 10);
  return (
    <Surface variant="panel" padding="sm" className="rounded-3xl">
      <StudioSectionTitle>{words.title}</StudioSectionTitle>
      <div style={STUDIO_SECTION_STYLE} data-layout-studio-sound>
        <Text variant="bodySm">{words.about}</Text>
        {list.map((cue) => {
          const change = (fields: CueChange) => controller.setCue(cue.id, fields);
          return (
            <div key={cue.id} role="group" aria-label={name(cue)} className="flex flex-col gap-2 pt-2" data-layout-studio-cue={cue.id}>
              <Text variant="label" as="p">
                {name(cue)}
              </Text>
              <StudioTextField label={cue.kind === 'line' ? words.line : words.heard} value={cue.text} max={LAYOUT_CUES.textLength} onCommit={(text) => change({ text })} dataName="cue-text" />
              {cue.kind === 'line' ? (
                <>
                  <StudioSelect label={words.by} value={cue.by ?? ''} options={speakers} placeholder={words.voiceOver} onChange={(by) => change({ by: by || null })} dataName="cue-by" />
                  <StudioTextField label={words.delivery} value={cue.delivery ?? ''} max={LAYOUT_CUES.deliveryLength} onCommit={(delivery) => change({ delivery })} onClear={() => change({ delivery: null })} dataName="cue-delivery" />
                </>
              ) : null}
              <div style={STUDIO_PAIR_STYLE}>
                <StudioNumberField label={words.at} value={cue.at} min={0} step={0.1} onCommit={(atS) => change({ atS })} dataName="cue-at" />
                {cue.kind === 'line' ? null : <StudioNumberField label={cue.kind === 'music' ? words.musicLength : words.soundLength} value={cue.length ?? 0} min={0} step={0.5} onCommit={(lengthS) => change({ lengthS: lengthS || null })} dataName="cue-length" />}
              </div>
              <div style={STUDIO_PAIR_STYLE}>
                <Button variant="ghost" onClick={() => store.setState({ playing: false, time: cue.at })}>
                  {words.goTo}
                </Button>
                <Button variant="ghost" onClick={() => controller.removeCue(cue.id)}>
                  {words.remove}
                </Button>
              </div>
            </div>
          );
        })}
        {draft ? (
          <NewCue kind={draft} onDone={() => setDraft(null)} />
        ) : list.length < LAYOUT_CUES.perShot ? (
          LAYOUT_CUE_KINDS.map((kind) => (
            <Button key={kind} id={`${id}-${kind}`} variant="secondary" onClick={() => setDraft(kind)}>
              {words.add[kind]}
            </Button>
          ))
        ) : null}
      </div>
    </Surface>
  );
}
