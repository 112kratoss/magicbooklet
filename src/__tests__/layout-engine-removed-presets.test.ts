// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { buildRoutine, choreoStyles, type RoutineSpec } from '@/vendor/blockout/engine/choreography';
import { MOTION_PRESETS } from '@/vendor/blockout/engine/motions';
import { sequenceStyles } from '@/vendor/blockout/engine/sequences';

// The owner's decision of 2026-12-20: the motion library ships without the presets named after
// well-known dances. Upstream's 194 presets include 40 dances; the 16 below carry the proper name
// of one particular dance (the Macarena, the Floss, the Moonwalk and the like) and were removed
// from the vendored engine. The 24 dances that stay are named by description ("Slow Sway"), by a
// genre word and a description ("Salsa Step") or by a step every dance class teaches
// ("Grapevine"). Each removal and its reason is in src/vendor/blockout/MODIFICATIONS.md.
//
// This test keeps them out: a later sync with upstream, or a preset list pasted from its docs,
// would bring them back by name.
const REMOVED_DANCE_PRESETS = [
  'c-walk',
  'charleston',
  'dab',
  'floss-dance',
  'macarena',
  'moonwalk-lean',
  'raise-the-roof',
  'robot',
  'robot-wave',
  'running-man',
  'shopping-cart',
  'sprinkler',
  'swim-dance',
  'twist',
  'vogue-frames',
  'vogue-pose-chain',
];

const ENGINE = path.join(process.cwd(), 'src/vendor/blockout/engine');
const presetIds = new Set(MOTION_PRESETS.map((preset) => preset.id));

function eachNode(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => eachNode(child, visit));
}

/** Every string written in a file's code, comments left out. */
function stringsIn(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(path.join(ENGINE, file), 'utf8'), ts.ScriptTarget.ESNext, true);
  const found: string[] = [];
  eachNode(source, (node) => {
    if (ts.isStringLiteralLike(node)) found.push(node.text);
  });
  return found;
}

/** The preset ids a routine's move list names: the strings of one `const NAME = …` in choreography.ts. */
function movesListedIn(constant: string): string[] {
  const source = ts.createSourceFile(
    'choreography.ts',
    readFileSync(path.join(ENGINE, 'choreography.ts'), 'utf8'),
    ts.ScriptTarget.ESNext,
    true,
  );
  const found: string[] = [];
  eachNode(source, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === constant && node.initializer) {
      eachNode(node.initializer, (inner) => {
        if (ts.isStringLiteralLike(inner)) found.push(inner.text);
      });
    }
  });
  return found;
}

const danceSpec = (style: string): RoutineSpec => ({
  kind: 'dance',
  performers: 3,
  style,
  durationS: 8,
  seed: 7,
  bpm: 120,
});
const STAGE = { origin: { x: 0, z: 0, heading: 0 } };

describe('the motion library ships without the dances that carry a famous name', () => {
  it('holds 178 presets, 24 of them dances, and none of the 16 removed', () => {
    expect(MOTION_PRESETS).toHaveLength(178);
    expect(MOTION_PRESETS.filter((preset) => preset.category === 'dance')).toHaveLength(24);
    expect(REMOVED_DANCE_PRESETS).toHaveLength(16);
    expect(REMOVED_DANCE_PRESETS.filter((id) => presetIds.has(id))).toEqual([]);
  });

  it('names none of them in a preset title either', () => {
    // Whole words, so "Dab" is found and a title that merely contains those letters is not.
    const words = (text: string): string => ` ${text.toLowerCase().replace(/[^a-z]+/g, ' ').trim()} `;
    const famous = ['Macarena', 'Moonwalk', 'Floss', 'Dab', 'Twist', 'Charleston', 'C-Walk', 'Crip Walk', 'Running Man'];
    famous.push('Robot', 'Vogue', 'Sprinkler', 'Swim Dance', 'Shopping Cart', 'Raise the Roof');
    const named = MOTION_PRESETS.filter((preset) => famous.some((name) => words(preset.name).includes(words(name))));
    expect(named.map((preset) => preset.name)).toEqual([]);
  });

  it('leaves no engine file asking for one by id', () => {
    const asked: string[] = [];
    for (const file of readdirSync(ENGINE).filter((name) => name.endsWith('.ts'))) {
      for (const text of stringsIn(file)) {
        if (REMOVED_DANCE_PRESETS.includes(text)) asked.push(`${file}: '${text}'`);
      }
    }
    expect(asked).toEqual([]);
  });

  it('gives every dance style moves that exist', () => {
    // Upstream's routine builder skips an id it cannot find, so a style whose moves were removed
    // would quietly dance one move. Each list is checked against the library instead.
    for (const constant of ['DANCE_VOCAB', 'FREEZE_MOVES']) {
      const moves = movesListedIn(constant);
      expect(moves.length).toBeGreaterThan(0);
      expect(moves.filter((id) => !presetIds.has(id))).toEqual([]);
    }
    expect(movesListedIn('FREEZE_MOVES')).toEqual(['spin-freeze', 'breakdance-freeze']);
  });

  it('offers no dance style named after one', () => {
    // "Robot" went with its two presets: what was left of it was two moves the other styles have.
    expect(choreoStyles('dance').map((style) => style.id)).toEqual(['mixed', 'hiphop', 'party', 'latin']);
    const offered = sequenceStyles('dance').map((style) => style.id);
    expect(offered.filter((id) => REMOVED_DANCE_PRESETS.includes(id))).toEqual([]);
    expect(offered).toHaveLength(1 + 24);
  });

  it('stages a routine for a style it no longer has as the mixed style', () => {
    const mixed = buildRoutine(danceSpec('mixed'), STAGE);
    expect(buildRoutine(danceSpec('robot'), STAGE)).toEqual(mixed);
    expect(mixed).toHaveLength(3);
    for (const dancer of mixed) expect(dancer.marks.length).toBeGreaterThan(0);
  });
});
