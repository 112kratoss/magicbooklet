// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { LAYOUT_ASSISTANT_WITHHELD_OPS } from '@/lib/layout-assistant';
import { buildLayoutAssistantSystemPrompt, layoutAssistantOpGroups, layoutOpGroupText, layoutOpIndexLines } from '@/lib/layout-assistant-prompt';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_FEATURES } from '@/lib/layout-features';
import { LAYOUT_OP_GROUPS, LAYOUT_OP_GROUP_LIMITS, chooseLayoutOpGroups, isClearlyEnglish, layoutOpGroupOf, type LayoutOpGroup } from '@/lib/layout-op-groups';
import { LAYOUT_OP_NAMES } from '@/lib/layout-op-schemas';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

import typed from './fixtures/layout-assistant-messages.json';

const bytes = (text: string): number => new TextEncoder().encode(text).length;
const TABLE: Readonly<Record<string, LayoutOpGroup>> = LAYOUT_OP_GROUPS;
const names = Object.keys(TABLE);

/** Forty typical messages: every example the empty panel offers, and what people type, in ten languages. */
const { examples } = LAYOUT_STUDIO_WORDS.assistant;
const messages = [
  ...[...examples.empty, ...examples.unnamed, ...examples.one('June'), ...examples.two('June', 'Kenji')].map((message) => ({ language: 'en', message, needs: [] as string[] })),
  ...(typed as { language: string; message: string; needs: string[] }[]),
];
const chosenFor = (message: string, history: { role: 'user' | 'assistant'; text: string }[] = []) => layoutAssistantOpGroups(createLayoutDoc(), { message, history });
const sizeWith = (groups: readonly string[]) => bytes(buildLayoutAssistantSystemPrompt()) + groups.reduce((sum, group) => sum + bytes(layoutOpGroupText(group)), 0);

describe('the groups of operations a message may leave out', () => {
  it('hold each operation once, none of them unknown or withheld, and only features there are', () => {
    const grouped = Object.values(TABLE).flatMap((group) => Object.keys(group.ops));
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const op of grouped) {
      expect(LAYOUT_OP_NAMES).toContain(op);
      expect(LAYOUT_ASSISTANT_WITHHELD_OPS).not.toContain(op);
    }
    for (const group of Object.values(TABLE)) for (const feature of group.features ?? []) expect(LAYOUT_FEATURES).toHaveProperty(feature);
    expect(layoutOpGroupOf('perform_fight')).toBe('fight');
    expect(layoutOpGroupOf('move_entity')).toBeNull();
    expect(layoutOpGroupOf('constructor')).toBeNull();
  });

  it('are inside their sizes', () => {
    for (const line of layoutOpIndexLines()) expect(bytes(line), line).toBeLessThanOrEqual(LAYOUT_OP_GROUP_LIMITS.indexLine);
    for (const name of names) {
      expect(bytes(layoutOpGroupText(name)), name).toBeLessThanOrEqual(LAYOUT_OP_GROUP_LIMITS.group);
      for (const line of layoutOpGroupText(name).split('\n')) expect(bytes(line), line.slice(0, 40)).toBeLessThanOrEqual(LAYOUT_OP_GROUP_LIMITS.operation);
    }
  });

  it('have words a message can be matched with: small letters, a star only at the end', () => {
    for (const name of names) for (const word of TABLE[name]!.words) expect(word, name).toMatch(/^[a-z]+(?:[ -][a-z]+)*\*?$/u);
  });
});

describe('the notes a message is sent with', () => {
  it('are there for each of forty typical messages that needs them', () => {
    expect(messages).toHaveLength(40);
    const missed = messages.filter(({ message, needs }) => !needs.every((group) => chosenFor(message).includes(group)));
    expect(missed).toEqual([]);
  });

  it('cost the forty less than every message cost before, and none more than the most', () => {
    const sizes = messages.map(({ message }) => sizeWith(chosenFor(message)));
    expect(sizes.reduce((sum, size) => sum + size, 0) / sizes.length).toBeLessThan(22_497);
    for (const size of sizes) expect(size).toBeLessThanOrEqual(LAYOUT_OP_GROUP_LIMITS.everything);
    // The panel's own examples carry none.
    for (const { message } of messages.slice(0, 12)) expect(chosenFor(message), message).toEqual([]);
  });

  it('follow the last two turns and what the open scene uses, whatever is written', () => {
    const turn = (text: string) => ({ role: 'user' as const, text });
    expect(chosenFor('Make it slower.', [turn('Have them dance.'), turn('Good.')])).toEqual(['routines']);
    expect(chosenFor('Make it slower.', [turn('Have them dance.'), turn('Good.'), turn('Now the light.')])).toEqual([]);
    const fought = applyLayoutOps(createLayoutDoc(), [{ op: 'stage_routine', shotId: 'sh1', kind: 'fight', performers: 2, idPrefix: 'f', x: 0, z: 0, seed: 1 }]);
    if (!fought.ok) throw new Error('refused');
    expect(layoutAssistantOpGroups(fought.doc, { message: 'Make it slower.', history: [] })).toEqual(['fight']);
  });

  it('are taken in order while they fit, and by a word, not by a part of one', () => {
    const group = (word: string): LayoutOpGroup => ({ ops: {}, words: [word] });
    const table = { a: group('rain'), b: group('smok*'), c: group('lamp') };
    const choose = (message: string, size = 1_500, fixedBytes = 20_000) => chooseLayoutOpGroups({ features: [], message, lastTurns: [], bytesOf: () => size, fixedBytes, table });
    expect(choose('Put the smoke behind the lamp.')).toEqual(['b', 'c']);
    expect(choose('Put the train on the clamp.')).toEqual([]);
    expect(choose('The rain, the smoke and the lamp.')).toEqual(['a', 'b']);
    // Not English: all that fit under the most, and none where the rest already fills it.
    expect(choose('Pon humo.', 1_000)).toEqual(['a', 'b', 'c']);
    expect(choose('Pon humo.', 1_000, 22_000)).toEqual(['a']);
    expect(choose('Pon humo.', 1_000, 24_000)).toEqual([]);
  });

  it('take a message for English only when it clearly is', () => {
    for (const { language, message } of messages) {
      if (language !== 'en') expect(isClearlyEnglish(message), message).toBe(false);
    }
    const english = messages.filter(({ language }) => language === 'en');
    expect(english.filter(({ message }) => !isClearlyEnglish(message))).toEqual([]);
  });
});

describe('the text every message has', () => {
  it('stays small as operations are added in groups', () => {
    const table = { more: { ops: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`new_operation_${i}`, 'x'.repeat(LAYOUT_OP_GROUP_LIMITS.indexLine - 22)])), words: ['new'] } };
    const added = layoutOpIndexLines(table).map((line) => `${line}\n`).join('');
    expect(bytes(buildLayoutAssistantSystemPrompt()) + bytes(added)).toBeLessThan(22_600);
  });
});
