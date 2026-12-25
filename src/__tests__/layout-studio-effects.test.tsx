import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutSceneOutline from '@/app/create-layout/LayoutSceneOutline';
import LayoutStagePanel from '@/app/create-layout/LayoutStagePanel';
import LayoutTimeline from '@/app/create-layout/LayoutTimeline';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { applyLayoutOps } from '@/lib/layout-ops';
import { createLayoutStudioController, type LayoutStudioViewPort } from '@/lib/layout-studio-controller';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import type { LayoutDeliver } from '@/lib/layout-studio-deliver';
import { runLayoutStudioEdit } from '@/lib/layout-studio-commands';
import { lengthFrom, presenceFields, presenceSpansWith, timedBars } from '@/lib/layout-studio-effects';
import type { LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { sceneOf, shotOf } from '@/lib/layout-view-host';
import { LayoutStudioActionsProvider, LayoutStudioProvider } from '@/lib/use-layout-studio';

import { sampleStudioStore } from './layout-studio-test-support';

function studio() {
  const store = sampleStudioStore();
  const controller = createLayoutStudioController(store);
  const revertToDocument = vi.fn();
  controller.attachView({ revertToDocument, viewCenterOnGround: () => ({ x: 1, z: 2, heading: 0 }) } as unknown as LayoutStudioViewPort);
  const effects = () => sceneOf(store.getState())!.effects ?? [];
  const entity = (id: string) => sceneOf(store.getState())!.entities.find((candidate) => candidate.id === id)!;
  const draw = () =>
    render(
      <LayoutStudioProvider value={store}>
        <LayoutStudioActionsProvider value={{ controller, saves: {} as LayoutSaveCoordinator, deliver: {} as LayoutDeliver }}>
          <LayoutStagePanel />
          <LayoutSceneOutline />
          <LayoutTimeline />
        </LayoutStudioActionsProvider>
      </LayoutStudioProvider>,
    );
  return { store, controller, effects, entity, draw, revertToDocument };
}
const field = (name: string) => document.querySelector<HTMLInputElement>(`[data-layout-studio-field="${name}"]`)!;
const type = (name: string, value: string) => {
  fireEvent.change(field(name), { target: { value } });
  fireEvent.blur(field(name));
};

afterEach(cleanup);

describe('effects in the studio', () => {
  it('adds one where the ground is pressed, starting at the playhead, selects it, and undoes it whole', () => {
    const { store, controller, effects } = studio();
    store.setState({ time: 2, tool: { kind: 'place', assetId: 'effect.fire' } });
    controller.gesture({ kind: 'placed', assetId: 'effect.fire', x: 3, y: 0.5, z: -1, keepTool: false });
    expect(effects()).toMatchObject([{ id: 'fire-1', kind: 'fire', start: 2, at: { x: 3, y: 0.5, z: -1 } }]);
    expect(store.getState()).toMatchObject({ selection: { kind: 'effect', effectId: 'fire-1' }, tool: null });
    expect(validateLayoutDoc(store.getState().doc)).toEqual([]);

    controller.undo();
    expect(sceneOf(store.getState())!.effects).toBeUndefined();
    // What was selected is gone with it.
    expect(store.getState().selection).toBeNull();
  });

  it('adds weather to the whole shot, wherever the playhead is', () => {
    const { store, controller, effects } = studio();
    store.setState({ time: 3 });
    controller.place('effect.snow');
    expect(effects()).toMatchObject([{ kind: 'snow', start: 0 }]);
    expect(effects()[0]).not.toHaveProperty('at');
  });

  it('starts one with the shot where the playhead is at its end', () => {
    const { store, controller, effects } = studio();
    store.setState({ time: shotOf(store.getState())!.duration });
    controller.place('effect.explosion');
    expect(effects()[0]!.start).toBe(0);
  });

  it('puts one on somebody, and lets go of them where they are', () => {
    const { controller, effects, entity } = studio();
    controller.placeEffect('fire', { entityId: 'kenji' });
    expect(effects()[0]!.at).toEqual({ entityId: 'kenji', part: 'feet' });
    controller.updateEffect('fire-1', { at: { entityId: 'kenji', part: 'head' } });
    expect(effects()[0]!.at).toEqual({ entityId: 'kenji', part: 'head' });
    controller.updateEffect('fire-1', { at: null });
    const at = effects()[0]!.at as { x: number; y: number; z: number };
    expect(at.y).toBeGreaterThan(1);
    expect(Math.hypot(at.x - entity('kenji').transform.position.x, at.z - entity('kenji').transform.position.z)).toBeLessThan(0.01);
  });

  it('is moved by a drag, never below the ground, and put back where it follows somebody', () => {
    const { controller, effects, revertToDocument } = studio();
    controller.place('effect.smoke', { x: 1, z: 1 });
    controller.gesture({ kind: 'effectMoved', effectId: 'smoke-1', dx: 1, dy: -2, dz: 0.5 });
    expect(effects()[0]!.at).toEqual({ x: 2, y: 0, z: 1.5 });
    controller.updateEffect('smoke-1', { at: { entityId: 'kenji' } });
    controller.gesture({ kind: 'effectMoved', effectId: 'smoke-1', dx: 1, dy: 0, dz: 0 });
    expect(effects()[0]!.at).toMatchObject({ entityId: 'kenji' });
    expect(revertToDocument).toHaveBeenCalled();
  });

  it('copies one with everything it has, a step aside, and removes it', () => {
    const { store, controller, effects } = studio();
    controller.place('effect.fire', { x: 1, z: 1 });
    controller.updateEffect('fire-1', { strength: 0.2, sizeM: 3, startS: 1, lengthS: 2 });
    expect(controller.duplicateSelected()).toBe(true);
    expect(effects()[1]).toMatchObject({ id: 'fire-2', strength: 0.2, size: 3, start: 1, length: 2, at: { x: 1.8, z: 1.8 } });
    controller.removeSelected();
    expect(effects().map((effect) => effect.id)).toEqual(['fire-1']);
    expect(store.getState().selection).toBeNull();
  });

  it('says so when an effect goes with whom it was on, or was aimed at', () => {
    const { store, controller, effects } = studio();
    const { doc } = store.getState();
    const applied = applyLayoutOps(doc!, [
      { op: 'set_effect', effectId: 'glow', kind: 'aura', at: { entityId: 'kenji' } },
      { op: 'set_effect', effectId: 'ray', kind: 'beam', at: { entityId: 'amara' }, to: { entityId: 'kenji' } },
      { op: 'set_effect', effectId: 'burn', kind: 'fire', sceneId: store.getState().sceneId, at: { x: 1, z: 1 } },
    ]);
    if (!applied.ok) throw new Error(JSON.stringify(applied.errors));
    store.setState({ doc: applied.doc, selection: { kind: 'entity', entityId: 'kenji' } });
    controller.removeSelected();
    expect(store.getState().notice?.text).toBe('Removed KENJI, with 2 effects on them');
    expect(effects().map((effect) => effect.id)).toEqual(['burn']);
  });

  it('is one undo for a whole drag of the strength slider', () => {
    const { store, controller, effects } = studio();
    controller.place('effect.fire', { x: 1, z: 1 });
    const before = store.getState().doc;
    controller.updateEffect('fire-1', { strength: 0.4 }, true);
    controller.updateEffect('fire-1', { strength: 0.9 }, true);
    controller.endLive();
    expect(effects()[0]!.strength).toBe(0.9);
    controller.undo();
    expect(store.getState().doc).toBe(before);
  });

  it('aims a beam at the next person along, and at a place, from the panel', () => {
    const { store, controller, effects, draw } = studio();
    controller.placeEffect('beam', { entityId: 'kenji' });
    const aim = effects()[0]!.to as { entityId: string };
    expect(aim.entityId).not.toBe('kenji');
    expect(validateLayoutDoc(store.getState().doc)).toEqual([]);
    draw();
    expect(field('effect-to').value).toBe(aim.entityId);
    // A place is where the target was, so nothing jumps, and it is typed from there.
    fireEvent.change(field('effect-to'), { target: { value: 'a place' } });
    const spot = effects()[0]!.to as { x: number; y: number; z: number };
    expect(spot.y).toBeGreaterThan(0.3);
    type('effect-to-x', '7');
    expect(effects()[0]!.to).toEqual({ ...spot, x: 7 });
    fireEvent.change(field('effect-family'), { target: { value: 'hot' } });
    expect(effects()[0]).toMatchObject({ family: 'hot' });
    fireEvent.change(field('effect-family'), { target: { value: 'energy' } });
    expect(effects()[0]).not.toHaveProperty('family');
  });

  it('strikes lightning from the sky, or from a place that starts up there', () => {
    const { controller, effects, draw } = studio();
    controller.place('effect.lightning', { x: 1, z: 1 });
    expect(effects()[0]).not.toHaveProperty('to');
    draw();
    fireEvent.change(field('effect-to'), { target: { value: 'a place' } });
    expect(effects()[0]!.to).toMatchObject({ x: 1, y: 12, z: 1 });
    fireEvent.change(field('effect-to'), { target: { value: '' } });
    expect(effects()[0]).not.toHaveProperty('to');
  });

  it('puts an aura on whoever is selected with one press, and never on the ground', () => {
    const { store, controller, effects, draw } = studio();
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    draw();
    fireEvent.change(field('library-group'), { target: { value: 'effects' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aura' }));
    expect(effects()).toMatchObject([{ kind: 'aura', at: { entityId: 'kenji', part: 'feet' }, start: 0 }]);
    expect(store.getState().tool).toBeNull();
    // It has to be on somebody, so letting go of them is not offered, and is refused if asked.
    expect([...field('effect-follows').querySelectorAll('option')].map((option) => (option as HTMLOptionElement).value)).not.toContain('');
    controller.updateEffect('aura-1', { at: null });
    expect(effects()[0]!.at).toMatchObject({ entityId: 'kenji' });
  });

  it('offers the blows that land, by who and when, and none where nobody fights', () => {
    const { store, controller, draw } = studio();
    controller.place('effect.impact_flash', { x: 0, z: 0 });
    draw();
    expect(field('effect-blow')).toBeNull();
    cleanup();
    const people = store.getState().doc!.scenes[0]!.entities.filter((candidate) => candidate.assetId.startsWith('person.')).map((candidate) => candidate.id);
    const [by, on] = people;
    const fight = (atS: number) => [{ op: 'perform_fight', shotId: store.getState().shotId, beats: [{ atS: 2, by, on, move: 'jab', outcome: 'dodged' }, { atS, by, on, move: 'cross' }] }];
    const fought = applyLayoutOps(store.getState().doc!, fight(3.5));
    if (!fought.ok) throw new Error(JSON.stringify(fought.errors));
    store.setState({ doc: fought.doc });
    draw();
    expect([...field('effect-blow').querySelectorAll('option')].slice(1).map((option) => option.textContent)).toEqual([expect.stringMatching(/ hits .+, 3\.5 s$/)]);
    // Put on it there, it is still on it when the fight is set again.
    fireEvent.change(field('effect-blow'), { target: { value: `${by}|3.5` } });
    const again = applyLayoutOps(store.getState().doc!, fight(4.5));
    expect(again.ok && again.doc.scenes[0]!.effects![0]).toMatchObject({ start: 4.5, blow: { by } });
  });

  it('is found, placed on the selected person, edited and removed in the panels', () => {
    const { store, effects, draw } = studio();
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    draw();
    fireEvent.change(field('library-group'), { target: { value: 'effects' } });
    fireEvent.click(screen.getByRole('button', { name: 'Fire' }));
    fireEvent.click(screen.getByRole('button', { name: /^Put it on KENJI/ }));
    expect(effects()[0]!.at).toMatchObject({ entityId: 'kenji' });

    type('effect-start', '1.5');
    type('effect-length', '2');
    type('effect-size', '3');
    fireEvent.change(field('effect-strength'), { target: { value: '90' } });
    expect(effects()[0]).toMatchObject({ start: 1.5, length: 2, size: 3, strength: 0.9 });
    fireEvent.change(field('effect-part'), { target: { value: 'middle' } });
    expect(effects()[0]!.at).toEqual({ entityId: 'kenji', part: 'middle' });
    fireEvent.change(field('effect-follows'), { target: { value: '' } });
    type('effect-x', '4');
    expect(effects()[0]!.at).toMatchObject({ x: 4 });

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(effects()).toEqual([]);
  });

  it('adds weather in one press of the library, and lists it in the scene', () => {
    const { store, effects, draw } = studio();
    draw();
    fireEvent.change(field('library-group'), { target: { value: 'effects' } });
    fireEvent.click(screen.getByRole('button', { name: 'Snow' }));
    expect(effects()).toHaveLength(1);
    expect(store.getState().tool).toBeNull();
    // Weather has no place to set and nobody to follow.
    expect(field('effect-follows')).toBeNull();
    const rows = () => document.querySelector('[data-layout-studio-outline]')!.textContent;
    expect(rows()).toContain('Snow');
  });
});

describe('the hands on an effect', () => {
  it('keeps the focus in the panel while its times are typed, so that Backspace stays in a field', () => {
    const { controller, effects, draw } = studio();
    controller.place('effect.fire', { x: 1, z: 1 });
    draw();
    act(() => field('effect-start').focus());
    fireEvent.change(field('effect-start'), { target: { value: '2.5' } });
    // The Tab: the next field has the focus, and what it shows changes with the start.
    const next = field('effect-length');
    act(() => next.focus());
    expect(effects()[0]!.start).toBe(2.5);
    expect(field('effect-length')).toBe(next);
    expect(document.activeElement).toBe(next);
    expect(next.value).toBe(String(Math.round((shotOf(studio().store.getState())!.duration - 2.5) * 100) / 100));
  });

  it('takes the mark tool up with nobody selected, as an effect has no marks, and says it cannot be hidden', () => {
    const { store, controller } = studio();
    controller.place('effect.fire', { x: 1, z: 1 });
    runLayoutStudioEdit({ store, controller }, { kind: 'hide', what: 'selected' });
    expect(store.getState()).toMatchObject({ hidden: [], selection: { kind: 'effect' }, notice: { text: LAYOUT_STUDIO_WORDS.outline.effectStays } });
    runLayoutStudioEdit({ store, controller }, { kind: 'toggleMarkTool' });
    expect(store.getState()).toMatchObject({ tool: { kind: 'mark' }, selection: null });
    runLayoutStudioEdit({ store, controller }, { kind: 'letGo' });
    expect(store.getState().tool).toBeNull();
  });

  it('is never set to go from somebody to themself', () => {
    const { store, controller, draw } = studio();
    controller.commit('Aimed', [{ op: 'set_effect', effectId: 'ray', kind: 'beam', at: { entityId: 'amara' }, to: { entityId: 'kenji' } }]);
    store.setState({ selection: { kind: 'effect', effectId: 'ray' } });
    draw();
    const offered = [...document.querySelectorAll<HTMLOptionElement>('[data-layout-studio-field="effect-follows"] option')].map((option) => option.value);
    expect(offered).toContain('amara');
    expect(offered).not.toContain('kenji');
    const refused = applyLayoutOps(store.getState().doc!, [{ op: 'set_effect', effectId: 'ray', to: { entityId: 'amara' } }]);
    expect(refused).toMatchObject({ ok: false, errors: [{ path: 'to' }] });
  });

  it('finds the weather there is when it is pressed again', () => {
    const { store, controller, effects } = studio();
    controller.place('effect.rain');
    store.setState({ selection: null });
    controller.place('effect.rain');
    expect(effects()).toHaveLength(1);
    expect(store.getState()).toMatchObject({ selection: { kind: 'effect', effectId: 'rain-1' }, notice: { text: 'Rain is in the scene already.' } });
  });

  it('is told of when it leaves its blow, goes with it, or moves with it', () => {
    const { store, controller, effects } = studio();
    const { sceneId, shotId } = store.getState();
    const fight = (atS: number, move = 'cross') => ({ op: 'perform_fight' as const, shotId: shotId!, beats: [{ atS, by: 'amara', on: 'kenji', move }] }) as LayoutOp;
    const near = { op: 'move_entity' as const, entityId: 'kenji', x: 0, z: 0 };
    controller.commit('Near', [near, { op: 'move_entity', entityId: 'amara', x: 1, z: 0 }, fight(2)]);
    controller.commit('On it', [{ op: 'set_effect', sceneId: sceneId!, effectId: 'hit', kind: 'impact_flash', onBlow: { by: 'amara' } }]);
    controller.commit('Fight set', [fight(3)]);
    expect(store.getState().notice?.text).toMatch(/^Fight set\. Impact flash .*moved with its blow\.$/u);
    const tied = store.getState().doc;
    controller.gesture({ kind: 'effectMoved', effectId: 'hit', dx: 1, dy: 0, dz: 0 });
    expect(store.getState().notice?.text).toMatch(/^Moved .*\. It is on no blow now\.$/u);
    expect(effects()[0]).not.toHaveProperty('blow');
    store.setState({ doc: tied });
    controller.commit('Fight set', [fight(3, 'uppercut')]);
    expect(store.getState().notice?.text).toMatch(/^Fight set\. Impact flash .*went with its blow\.$/u);
    // Whoever strikes takes it along, and the notice counts it.
    store.setState({ doc: tied, selection: { kind: 'entity', entityId: 'amara' } });
    controller.removeSelected();
    expect(store.getState().notice?.text).toBe('Removed AMARA, with 1 effect on them');
    expect(effects()).toEqual([]);
  });
});

describe('when a subject is there, in the studio', () => {
  it('is set from the panel, and taken back to the whole shot', () => {
    const { store, entity, draw } = studio();
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    draw();
    expect(field('fade-in')).toBeNull();
    type('appears', '2');
    expect(field('fade-out')).toBeNull();
    type('fade-in', '0.5');
    expect(entity('kenji').presence).toEqual([{ from: 2, fadeIn: 0.5, fadeOut: 0 }]);
    type('goes', '4');
    type('fade-out', '1');
    expect(entity('kenji').presence).toEqual([{ from: 2, to: 4, fadeIn: 0.5, fadeOut: 1 }]);
    type('goes', String(shotOf(store.getState())!.duration));
    type('appears', '0');
    expect(entity('kenji')).not.toHaveProperty('presence');
  });

  it('says it of somebody who comes and goes more than once, and offers the whole shot', () => {
    const { store, controller, entity, draw } = studio();
    controller.commit('Twice', [{ op: 'set_presence', entityId: 'kenji', spans: [{ fromS: 0, toS: 1 }, { fromS: 2, toS: 3 }] }]);
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    draw();
    expect(field('appears')).toBeNull();
    expect(screen.getByText('Appears 2 times in this shot.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep in the whole shot' }));
    expect(entity('kenji')).not.toHaveProperty('presence');
  });

  it('changes the field that was typed in and nothing else, not even what no field shows', () => {
    const { store, controller, entity, draw } = studio();
    const end = shotOf(store.getState())!.duration;
    controller.commit('Set', [{ op: 'set_presence', entityId: 'kenji', spans: [{ fromS: 1, toS: 5, fadeOutS: 1.5 }] }]);
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    draw();
    type('appears', '1.5');
    expect(entity('kenji').presence).toEqual([{ from: 1.5, to: 5, fadeIn: 0, fadeOut: 1.5 }]);
    // An end after this shot's is the end in a longer shot of the scene.
    expect(presenceSpansWith([{ from: 2, to: end + 4, fadeIn: 0.5, fadeOut: 1 }], { appears: 3 }, end)).toEqual([{ fromS: 3, toS: end + 4, fadeInS: 0.5, fadeOutS: 1 }]);
    expect(presenceFields([{ from: 2, to: end + 4, fadeIn: 0.5, fadeOut: 1 }], end)).toEqual({ appears: 2, goes: end, fadeIn: 0.5, fadeOut: null });
  });

  it('cuts a fade to the time there is, so no order of typing is refused for it, and never leaves them out of the shot', () => {
    const span = { from: 2, to: 3, fadeIn: 0.4, fadeOut: 0.4 };
    expect(presenceSpansWith([span], { fadeIn: 4 }, 8)).toEqual([{ fromS: 2, toS: 3, fadeInS: 1 }]);
    expect(presenceSpansWith([span], { fadeOut: 0.8 }, 8)).toEqual([{ fromS: 2, toS: 3, fadeInS: 0.2, fadeOutS: 0.8 }]);
    expect(presenceSpansWith(undefined, { appears: 12 }, 8)).toEqual([{ fromS: 7.9 }]);
    expect(presenceSpansWith([{ from: 0, to: 4, fadeIn: 0, fadeOut: 0 }], { goes: 8 }, 8)).toEqual([]);
    expect(presenceFields(undefined, 8)).toEqual({ appears: 0, goes: 8, fadeIn: null, fadeOut: null });
  });

  it('runs an effect to the end where the length typed reaches it, but never an explosion', () => {
    expect(lengthFrom({ kind: 'fire', start: 2 }, 6, 8)).toBeNull();
    expect(lengthFrom({ kind: 'fire', start: 2 }, 3, 8)).toBe(3);
    expect(lengthFrom({ kind: 'explosion', start: 6 }, 2.5, 8)).toBe(2.5);
    // One that was set to last past the end of this shot says how long it is.
    expect(lengthFrom({ kind: 'fire', start: 2, length: 20 }, 19, 8)).toBe(19);
  });
});

describe('the bars on the timeline', () => {
  it('shows effects and entrances over their times, one under another where they overlap, and selects on a press', () => {
    const { store, controller, draw } = studio();
    const end = shotOf(store.getState())!.duration;
    controller.commit('Staged', [
      { op: 'set_effect', sceneId: store.getState().sceneId!, effectId: 'snow', kind: 'snow' },
      { op: 'set_effect', sceneId: store.getState().sceneId!, effectId: 'bang', kind: 'explosion', at: { x: 0, z: 0 }, startS: 1, lengthS: 1 },
      { op: 'set_presence', entityId: 'kenji', spans: [{ fromS: 2 }] },
    ]);
    const { bars, rows } = timedBars(store.getState());
    expect(bars.map(({ key, from, to, row }) => [key, from, to, row])).toEqual([
      ['snow', 0, end, 0],
      ['bang', 1, 2, 1],
      // The explosion is over as he comes, so he has its row.
      ['kenji:0', 2, end, 1],
    ]);
    expect(rows).toBe(2);

    draw();
    fireEvent.click(document.querySelector('[data-bar="bang"]')!);
    expect(store.getState()).toMatchObject({ selection: { kind: 'effect', effectId: 'bang' }, time: 1 });
    expect(screen.getByText('An effect has no marks. Its times are in the panel.')).toBeTruthy();
    fireEvent.click(document.querySelector('[data-bar="kenji:0"]')!);
    expect(store.getState()).toMatchObject({ selection: { kind: 'entity', entityId: 'kenji' }, time: 2 });
  });

  it('has a row that can be seen and pressed for each of many, and says where the times are on the Shoot step', () => {
    const { store, controller, draw } = studio();
    const ids = Array.from({ length: 8 }, (_, i) => `burn-${i}`);
    controller.commit('Many', ids.map((effectId, i) => ({ op: 'set_effect', sceneId: store.getState().sceneId!, effectId, kind: 'fire', at: { x: i, z: 0 } })));
    draw();
    const rows = document.querySelector<HTMLElement>('[data-bar="burn-7"]')!.parentElement!;
    const share = parseFloat(document.querySelector<HTMLElement>('[data-bar="burn-7"]')!.style.height.replace('calc(', '')) / 100;
    // Half a rem to a row, 8 px, one of them the gap.
    expect(parseFloat(rows.style.height) * share).toBeGreaterThanOrEqual(0.5);
    act(() => store.setState({ mode: 'shoot', selection: { kind: 'effect', effectId: 'burn-7' } }));
    expect(screen.getByText('An effect has no marks. Its times are in the panel of the Stage step.')).toBeTruthy();
  });
});
