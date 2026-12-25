'use client';

import { useState } from 'react';

import { Button, Surface, Text } from '@/components/DesignSystem';
import { LAYOUT_LOOK_WORDS_LENGTH, type LayoutFinishedLook } from '@/lib/layout-look';
import { subjectName } from '@/lib/layout-studio-controller';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { isKitAsset, sceneOf, selectionSubjectIds } from '@/lib/layout-view-host';
import { useLayoutPictures } from '@/lib/use-layout-pictures';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';

import { STUDIO_PAIR_STYLE, STUDIO_PICTURE_STYLE, STUDIO_SECTION_STYLE } from './layout-studio-styles';
import LayoutPicture from './LayoutPicture';
import LayoutPicturePicker from './LayoutPicturePicker';
import { StudioSectionTitle, StudioTextField } from './LayoutStudioFields';

const words = LAYOUT_STUDIO_WORDS.looks;

/** One look: a few words, and one of the creator's own pictures. With no `entityId` it is the place's. */
function Look({ entityId, title, name, look }: { entityId: string | null; title: string; name: string; look: LayoutFinishedLook | undefined }) {
  const { controller, pictures } = useLayoutStudioActions();
  const [choosing, setChoosing] = useState(false);
  const generationId = look?.generationId;
  const { found, readAgain } = useLayoutPictures(generationId ? [generationId] : []);
  const picture = found.get(generationId ?? '');

  return (
    <div role="group" aria-label={title} className="flex flex-col gap-2" data-layout-studio-look={entityId ?? ''}>
      <Text variant="label" as="p">
        {title}
      </Text>
      <StudioTextField
        label={words.inWords}
        value={look?.words ?? ''}
        max={LAYOUT_LOOK_WORDS_LENGTH}
        rows={2}
        placeholder={entityId ? words.hint : words.placeHint}
        onCommit={(text) => controller.setLook(entityId, { words: text })}
        onClear={() => controller.setLook(entityId, { words: null })}
        dataName="look-words"
      />
      {generationId ? (
        <>
          <LayoutPicture picture={picture} alt={words.pictureOf(name)} sizes="320px" style={STUDIO_PICTURE_STYLE} onLost={readAgain} />
          <div role="status">{picture === null ? <Text variant="bodySm">{words.notThere}</Text> : null}</div>
        </>
      ) : null}
      <div style={generationId ? STUDIO_PAIR_STYLE : undefined} className="flex flex-col">
        {pictures ? (
          <Button variant="secondary" onClick={() => setChoosing(true)}>
            {generationId ? words.change : words.choose}
          </Button>
        ) : null}
        {generationId ? (
          <Button variant="ghost" onClick={() => controller.setLook(entityId, { generationId: null })}>
            {words.takeOut}
          </Button>
        ) : null}
      </div>
      {choosing && pictures ? (
        <LayoutPicturePicker
          title={words.picker.title(name)}
          chosenId={generationId ?? null}
          pictures={pictures}
          onChoose={(id) => {
            setChoosing(false);
            if (id !== generationId) controller.setLook(entityId, { generationId: id });
          }}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * How the one selected subject, and the place, are to look in the finished video. Nothing here is
 * drawn in the scene: it goes into the prompt, and the pictures beside it.
 */
export default function LayoutLookCard() {
  const scene = useLayoutStudio(sceneOf);
  const entity = useLayoutStudio((state) => {
    const ids = selectionSubjectIds(state.selection);
    const one = ids.length === 1 ? sceneOf(state)?.entities.find((candidate) => candidate.id === ids[0]) : undefined;
    return one && !isKitAsset(one.assetId) ? one : null;
  });
  if (!scene) return null;
  const name = entity ? subjectName(scene, entity.id) : '';

  return (
    <Surface variant="panel" padding="sm" className="rounded-3xl">
      <StudioSectionTitle>{words.title}</StudioSectionTitle>
      <div style={{ ...STUDIO_SECTION_STYLE, gap: '0.75rem' }} data-layout-studio-looks>
        <Text variant="bodySm">{words.about}</Text>
        {entity ? <Look key={entity.id} entityId={entity.id} title={name} name={name} look={entity.look} /> : <Text variant="bodySm">{words.select}</Text>}
        <Look key="" entityId={null} title={words.place} name={words.thePlace} look={scene.look} />
      </div>
    </Surface>
  );
}
