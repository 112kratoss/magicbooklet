'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { Button, Surface, Text } from '@/components/DesignSystem';
import { useWebGenerationModelCatalog } from '@/lib/generation-model-client';
import { LAYOUT_LIMITS, type LayoutShot } from '@/lib/layout-doc-limits';
import { layoutFilmById } from '@/lib/layout-film-frames';
import type { LayoutHandoff } from '@/lib/layout-handoff';
import type { InSteps } from '@/lib/layout-in-steps';
import { LAYOUT_STUDIO_EDITS, LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { sceneOf, shotOf } from '@/lib/layout-view-host';
import { modelSelectOptions } from '@/lib/model-select-options';
import { useLayoutPictures } from '@/lib/use-layout-pictures';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';
import { useLayoutWork } from '@/lib/use-layout-work';

import { STUDIO_PROMPT_TEXT_STYLE, STUDIO_SECTION_STYLE, STUDIO_THUMBNAIL_STYLE } from './layout-studio-styles';
import LayoutPicture from './LayoutPicture';
import { StudioSectionTitle, StudioSelect, StudioTextField } from './LayoutStudioFields';

const words = LAYOUT_STUDIO_WORDS.prompt;
const COPIED_MS = 2_000;

type Writer = Pick<typeof import('@/lib/layout-handoff'), 'buildLayoutHandoff'> &
  Pick<typeof import('@/lib/layout-handoff-film'), 'layoutFilmHandoffInSteps'> &
  Pick<typeof import('@/lib/layout-handoff-model'), 'layoutHandoffModel'>;

/** The code that writes the prompt brings each model's prompt guide with it: fetched with this card, not with the studio. */
async function loadWriter(): Promise<Writer> {
  const [{ buildLayoutHandoff }, { layoutFilmHandoffInSteps }, { layoutHandoffModel }] = await Promise.all([
    import('@/lib/layout-handoff'),
    import('@/lib/layout-handoff-film'),
    import('@/lib/layout-handoff-model'),
  ]);
  return { buildLayoutHandoff, layoutFilmHandoffInSteps, layoutHandoffModel };
}

function Notes({ title, lines, dataName }: { title: string; lines: readonly string[]; dataName: string }) {
  if (lines.length === 0) return null;
  return (
    <div className="pt-2" data-layout-studio-prompt-notes={dataName}>
      <Text variant="label" as="p">
        {title}
      </Text>
      <ul className="flex list-disc flex-col gap-1 pl-4">
        {lines.map((line, index) => (
          <li key={`${index} ${line}`}>
            <Text as="span" variant="bodySm">
              {line}
            </Text>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * What Deliver makes the clip of, the open shot or a film, written as a prompt for a model, any video
 * model and not only those that take the clip: the same words an agent is given (`get_layout` with
 * `for_model`). It follows the clip's model until another is chosen here, and is written again as the
 * layout changes.
 */
export default function LayoutPromptCard({ clipModelId, filmId }: { clipModelId: string | null; filmId: string | null }) {
  const { controller } = useLayoutStudioActions();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const asked = chosenId ?? clipModelId;
  const catalog = useWebGenerationModelCatalog({ kind: 'video', selectedIds: asked ? [asked] : [], pickerOpen: true });
  // With no clip model to follow, the site's own first choice, whose description comes with the catalog.
  const modelId = asked ?? catalog.catalog?.defaults?.video ?? null;
  const doc = useLayoutStudio((state) => state.doc);
  const open = useLayoutStudio(shotOf);
  const openScene = useLayoutStudio(sceneOf);
  const film = filmId ? layoutFilmById(doc, filmId) : null;
  // The shots the prompt tells, each once in the order the film has them, and the scenes they are in.
  const { shots, looked } = useMemo(() => {
    const all = (doc?.scenes ?? []).flatMap((scene) => scene.shots.map((shot) => ({ scene, shot })));
    const told = film
      ? [...new Set(film.cuts.map(({ shotId }) => shotId))].flatMap((id) => all.find(({ shot }) => shot.id === id) ?? [])
      : open && openScene ? [{ scene: openScene, shot: open }] : [];
    const scenes = [...new Set(told.map(({ scene }) => scene))];
    return { shots: told.map(({ shot }): LayoutShot => shot), looked: scenes.flatMap((scene) => [scene, ...scene.entities].flatMap(({ look }) => look?.generationId ?? [])) };
  }, [doc, film, open, openScene]);
  const shotId = open?.id ?? null;
  const { found, readAgain } = useLayoutPictures(looked);
  const [writer, setWriter] = useState<Writer | 'failed' | null>(null);
  const [tries, setTries] = useState(0);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let here = true;
    loadWriter().then(
      (loaded) => here && setWriter(loaded),
      () => here && setWriter('failed'),
    );
    return () => {
      here = false;
    };
  }, [tries]);
  useEffect(() => () => {
    if (reset.current) clearTimeout(reset.current);
  }, []);

  const details = catalog.catalog?.models;
  const options = modelSelectOptions((catalog.summaries ?? []).filter((model) => model.kind === 'video'));
  const descriptor = details?.find((model) => model.id === modelId) ?? null;
  const write = useMemo((): (() => InSteps<LayoutHandoff>) | null => {
    if (!doc || !descriptor || writer === null || writer === 'failed') return null;
    const model = writer.layoutHandoffModel(descriptor);
    if (!model) return null;
    // A picture that is not the creator's to use is left out, as it is for an agent. One that could not be asked about is not.
    const picturesGone = new Set(looked.filter((id) => found.get(id) === null));
    if (film) return () => writer.layoutFilmHandoffInSteps(doc, film.id, model, { picturesGone, shotName: (id) => `“${shots.find((shot) => shot.id === id)?.name ?? id}”` });
    if (!shotId) return null;
    return function* () {
      return writer.buildLayoutHandoff(doc, shotId, model, { picturesGone });
    };
  }, [doc, film, shots, shotId, descriptor, writer, looked, found]);
  const { value: handoff, isOld, now } = useLayoutWork(write);
  const pictures = (handoff?.inputs ?? []).flatMap((input) => (input.kind === 'image' ? [input] : []));
  const failed = writer === 'failed' || (descriptor === null && Boolean(catalog.error));

  const copyPrompt = async () => {
    // Of the layout as it is, also where the text on the page is still being written again.
    const prompt = now()?.prompt;
    if (prompt === undefined) return;
    if (reset.current) clearTimeout(reset.current);
    try {
      await navigator.clipboard.writeText(prompt);
      setCopy('copied');
      reset.current = setTimeout(() => setCopy('idle'), COPIED_MS);
    } catch {
      setCopy('failed');
    }
  };

  return (
    <Surface variant="panel" padding="sm" className="rounded-3xl">
      <StudioSectionTitle>{words.title}</StudioSectionTitle>
      <div style={STUDIO_SECTION_STYLE} data-layout-studio-prompt>
        <Text variant="bodySm">{film ? words.aboutFilm : words.about}</Text>
        {options.length > 0 && modelId ? (
          <StudioSelect label={words.model} value={modelId} options={options} onChange={setChosenId} dataName="prompt-model" />
        ) : null}
        {film ? (
          shots.map((shot) => {
            const keep = (notes: string | null) => controller.commit(LAYOUT_STUDIO_EDITS.shotNotes, [{ op: 'update_shot', shotId: shot.id, notes }]);
            return (
              <StudioTextField key={shot.id} label={words.goalOf(shot.name)} value={shot.notes ?? ''} max={LAYOUT_LIMITS.notesLength} rows={2} placeholder={words.goalHint} onCommit={keep} onClear={() => keep(null)} dataName={`goal-${shot.id}`} />
            );
          })
        ) : (
          <StudioTextField
            label={words.goal}
            value={open?.notes ?? ''}
            max={LAYOUT_LIMITS.notesLength}
            rows={2}
            placeholder={words.goalHint}
            onCommit={(text) => controller.setShot({ notes: text })}
            onClear={() => controller.setShot({ notes: null })}
            dataName="goal"
          />
        )}
        {failed ? (
          <div role="alert" style={STUDIO_SECTION_STYLE}>
            <Text variant="bodySm">{words.failed}</Text>
            <Button
              variant="secondary"
              onClick={() => {
                setWriter(null);
                setTries((count) => count + 1);
                catalog.refetch();
              }}
            >
              {words.retry}
            </Button>
          </div>
        ) : handoff ? (
          <>
            <div role="region" aria-label={words.text} aria-busy={isOld} tabIndex={0} className="ui-focus-ring" style={STUDIO_PROMPT_TEXT_STYLE} data-layout-studio-prompt-text>
              {handoff.prompt}
            </div>
            <Button variant="secondary" onClick={() => void copyPrompt()}>
              {copy === 'copied' ? words.copied : words.copy}
            </Button>
            <div role="status">{copy === 'failed' ? <Text variant="bodySm">{words.copyFailed}</Text> : null}</div>
            {pictures.length > 0 ? (
              <div className="pt-2" data-layout-studio-prompt-notes="pictures">
                <Text variant="label" as="p">
                  {words.pictures}
                </Text>
                <ol className="flex flex-col gap-2 pt-2">
                  {pictures.map((input) => (
                    <li key={input.handle} className="flex items-center gap-3">
                      <LayoutPicture picture={found.get(input.generation_id)} alt="" sizes="44px" style={STUDIO_THUMBNAIL_STYLE} onLost={readAgain} />
                      <Text as="span" variant="bodySm" className="min-w-0">
                        {words.picture(input.handle, input.label)}
                      </Text>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            <Notes title={words.doesNotFit} lines={handoff.does_not_fit} dataName="does-not-fit" />
            <Notes title={words.missing} lines={handoff.missing} dataName="missing" />
            <Notes title={words.loose} lines={handoff.loose} dataName="loose" />
            <Notes title={words.leftOut} lines={handoff.left_out} dataName="left-out" />
          </>
        ) : (
          <div role="status">
            <Text variant="bodySm">{words.loading}</Text>
          </div>
        )}
      </div>
    </Surface>
  );
}
