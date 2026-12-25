'use client';

import { useState } from 'react';

import { Button, Surface, Text } from '@/components/DesignSystem';
import { cuesInOrder, LAYOUT_CUE_KINDS, LAYOUT_CUES, type LayoutCue, type LayoutCueKind } from '@/lib/layout-cues';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { subjectName } from '@/lib/layout-studio-controller';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { sceneOf, shotOf } from '@/lib/layout-view-host';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { assetSpec } from '@/vendor/blockout/engine/assets';

import { STUDIO_PAIR_STYLE, STUDIO_SECTION_STYLE } from './layout-studio-styles';
import { StudioNumberField, StudioSectionTitle, StudioSelect, StudioTextField } from './LayoutStudioFields';

const words = LAYOUT_STUDIO_WORDS.sound;

type CueChange = Partial<Omit<NonNullable<Extract<LayoutOp, { op: 'set_cues' }>['cues']>[number], 'cueId'>>;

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
          <div role="group" aria-label={words.add[draft]} className="flex flex-col gap-2 pt-2" data-layout-studio-cue="">
            <StudioTextField
              label={words.write[draft]}
              value=""
              max={LAYOUT_CUES.textLength}
              onCommit={(text) => {
                controller.addCue(draft, text);
                setDraft(null);
              }}
              dataName="cue-new"
            />
            <Button variant="ghost" onClick={() => setDraft(null)}>
              {words.cancel}
            </Button>
          </div>
        ) : list.length < LAYOUT_CUES.perShot ? (
          LAYOUT_CUE_KINDS.map((kind) => (
            <Button key={kind} variant="secondary" onClick={() => setDraft(kind)}>
              {words.add[kind]}
            </Button>
          ))
        ) : null}
      </div>
    </Surface>
  );
}
