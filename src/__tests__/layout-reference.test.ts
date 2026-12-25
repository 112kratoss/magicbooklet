import { describe, expect, it } from 'vitest';

import { VIDEO_MODELS, type VideoModelId } from '@/lib/client-generation-models';
import { getVideoInputAffordances } from '@/lib/generation-model-affordances';
import {
  LAYOUT_DOCUMENTED_MODEL_IDS,
  LAYOUT_GRAMMAR_BY_MODEL,
  LAYOUT_REFERENCE_WORDS,
  layoutBlockAside,
  layoutDurationNote,
  layoutGrammarForModel,
  layoutModelLine,
  layoutRoleLines,
  layoutRunDuration,
  modelFollowsLayout,
  modelTakesLayout,
  promptNamesLayoutClip,
  readLayoutBlock,
  withLayoutBlock,
  withoutLayoutBlock,
  type LayoutGrammar,
} from '../../ugc-mobile/lib/layout-reference/layout-reference';

/**
 * A reference video marked as the layout of a run: the role lines per model, how the app tells
 * its own lines from the creator's, and the words. The web creator reads this module; the app
 * does not yet (ugc-mobile/lib/layout-reference).
 */

const GRAMMARS: LayoutGrammar[] = ['numbered', 'joined', 'lowercase', 'controls', 'role'];
const SEEDANCE_LINES = layoutRoleLines('numbered');

describe('which models take a layout', () => {
  // The creator's own reading of a model's clip slot before the catalog arrives. Kling 3.0
  // Cinematic's clips are named video elements, so its plain-clip limit there is zero.
  const clipModels = (Object.keys(VIDEO_MODELS) as VideoModelId[]).filter((modelId) => (
    getVideoInputAffordances(undefined, modelId, { mode: '', isMultiShot: false }).referenceVideos.max > 0
  ));

  it('gives every model with a plain clip slot a grammar, and no other model one', () => {
    // A new clip model fails here until someone decides the words its prompt reads.
    expect(clipModels.length).toBeGreaterThan(0);
    expect([...clipModels].sort()).toEqual(Object.keys(LAYOUT_GRAMMAR_BY_MODEL).sort());
  });

  it('names each attachment as the model’s own prompts do', () => {
    expect(layoutGrammarForModel('seedance-2-5')).toBe('numbered');
    expect(layoutGrammarForModel('seedance-2-mini')).toBe('numbered');
    // Seedance 2.6 and 2.6 Flash are prompted as Seedance 2.5 is; MAGI-2's guides number each kind too.
    expect(layoutGrammarForModel('seedance-2-6')).toBe('numbered');
    expect(layoutGrammarForModel('seedance-2-6-flash')).toBe('numbered');
    expect(layoutGrammarForModel('magi-2')).toBe('numbered');
    expect(layoutGrammarForModel('wan-3.0')).toBe('joined');
    expect(layoutGrammarForModel('happywan')).toBe('joined');
    expect(layoutGrammarForModel('wan-2.7')).toBe('lowercase');
    expect(layoutGrammarForModel('minimax-h3')).toBe('controls');
    expect(layoutGrammarForModel('gemini-omni-video')).toBe('role');
  });

  it('offers no layout on a model that takes no clip', () => {
    // Seedance 2.5 Flash is of the family and takes no clip.
    for (const modelId of ['kling-4.0', 'veo-3.1', 'kling-3.0-video', 'happywan-prime', 'seedance-2-5-flash', 'toString']) {
      expect(layoutGrammarForModel(modelId)).toBeNull();
      expect(modelTakesLayout(modelId)).toBe(false);
    }
  });

  it('says only Seedance 2.5 is documented to follow one', () => {
    expect(LAYOUT_DOCUMENTED_MODEL_IDS).toEqual(['seedance-2-5']);
    expect(modelFollowsLayout('seedance-2-5')).toBe(true);
    expect(modelFollowsLayout('seedance-2')).toBe(false);
    // Its reference documents the clip field, not that a run follows a blocking clip.
    expect(modelFollowsLayout('seedance-2-6')).toBe(false);
    expect(layoutModelLine({ id: 'seedance-2-6', name: 'Seedance 2.6' }, 'Seedance 2.5'))
      .toBe('Seedance 2.6 may follow a layout only loosely. Seedance 2.5 is the model documented to follow one.');
    expect(LAYOUT_DOCUMENTED_MODEL_IDS.every(modelTakesLayout)).toBe(true);
  });
});

describe('the role lines', () => {
  it('reads as the approved words in each grammar', () => {
    expect(SEEDANCE_LINES).toBe(
      'Video 1 is the layout reference: a plain grey 3D blocking of this shot. Follow its camera path, framing, positions and timing. Take no colour, material or lighting from it.',
    );
    expect(layoutRoleLines('joined')).toBe(
      'Video1 is the layout reference: a plain grey 3D blocking of this shot. Follow its camera path, framing, positions and timing. Take no colour, material or lighting from it.',
    );
    expect(layoutRoleLines('lowercase')).toBe(
      'Use video 1 as the layout reference: a plain grey 3D blocking of this shot. Follow its camera path, framing, positions and timing. Take no colour, material or lighting from it.',
    );
    expect(layoutRoleLines('controls')).toBe(
      'Video 1 controls the camera path, framing, positions and timing only. It is a plain grey 3D blocking of this shot: take no colour, material or lighting from Video 1.',
    );
    expect(layoutRoleLines('role')).toBe(
      'The reference video is the layout: a plain grey 3D blocking of this shot. Keep its camera path, framing, positions and timing. Take no colour, material or lighting from it.',
    );
  });

  it('is one paragraph, and no grammar’s lines open another’s', () => {
    for (const grammar of GRAMMARS) {
      const lines = layoutRoleLines(grammar);
      expect(lines).not.toMatch(/\n/);
      // Every grammar's lines name the clip and the layout, so an edited copy is still seen.
      expect(promptNamesLayoutClip(lines)).toBe(true);
      for (const other of GRAMMARS) {
        if (other !== grammar) expect(lines.startsWith(layoutRoleLines(other))).toBe(false);
      }
    }
  });
});

describe('telling the app’s lines from the creator’s', () => {
  const body = 'A courier runs through a night market.\n\nRain on neon signs, handheld.';

  it('puts the lines on top of the creator’s words, a blank line between', () => {
    expect(withLayoutBlock(body, 'numbered')).toBe(`${SEEDANCE_LINES}\n\n${body}`);
    // On an empty prompt the lines still end their paragraph.
    expect(withLayoutBlock('', 'numbered')).toBe(`${SEEDANCE_LINES}\n\n`);
    expect(withLayoutBlock('   \n', 'joined')).toBe(`${layoutRoleLines('joined')}\n\n`);
  });

  it('reads an untouched block back with the words after it', () => {
    for (const grammar of GRAMMARS) {
      expect(readLayoutBlock(withLayoutBlock(body, grammar))).toEqual({ grammar, body });
    }
    expect(readLayoutBlock(`\n  ${SEEDANCE_LINES}`)).toEqual({ grammar: 'numbered', body: '' });
    expect(readLayoutBlock(body)).toBeNull();
    expect(readLayoutBlock('')).toBeNull();
  });

  it('adds the lines once', () => {
    const once = withLayoutBlock(body, 'numbered');
    expect(withLayoutBlock(once, 'numbered')).toBe(once);
  });

  it('rewrites an untouched block in another model’s grammar and keeps the words byte for byte', () => {
    const onSeedance = withLayoutBlock(body, 'numbered');
    const onWan = withLayoutBlock(onSeedance, 'joined');
    expect(onWan).toBe(`${layoutRoleLines('joined')}\n\n${body}`);
    expect(withLayoutBlock(onWan, 'numbered')).toBe(onSeedance);
  });

  it('says of a film’s clip that it has cuts, keeps saying so on every model, and never doubles the lines', () => {
    for (const grammar of GRAMMARS) {
      const lines = layoutRoleLines(grammar, true);
      expect(lines).toContain('blocking of this film, cut from shot to shot');
      expect(lines).toMatch(/cuts, camera paths, framing, positions and timing/u);
      expect(promptNamesLayoutClip(lines)).toBe(true);
      const onFilm = withLayoutBlock(body, grammar, true);
      expect(onFilm).toBe(`${lines}\n\n${body}`);
      expect(readLayoutBlock(onFilm)).toEqual({ grammar, film: true, body });
      expect(withoutLayoutBlock(onFilm)).toBe(body);
      expect(layoutBlockAside(onFilm).restore('Rain.')).toBe(`${lines}\n\nRain.`);
      // Another model's words, and still a film's; said to be a shot's, it is one again.
      expect(withLayoutBlock(onFilm, 'joined')).toBe(`${layoutRoleLines('joined', true)}\n\n${body}`);
      expect(withLayoutBlock(onFilm, grammar, false)).toBe(withLayoutBlock(body, grammar));
    }
  });

  it('takes an untouched block out and leaves the words', () => {
    expect(withoutLayoutBlock(withLayoutBlock(body, 'controls'))).toBe(body);
    expect(withoutLayoutBlock(withLayoutBlock('', 'role'))).toBe('');
    expect(withoutLayoutBlock(body)).toBe(body);
  });

  it('never touches lines the creator has edited', () => {
    const edited = `${SEEDANCE_LINES.replace('Follow its camera path', 'Follow only its camera path')}\n\n${body}`;
    expect(readLayoutBlock(edited)).toBeNull();
    expect(withoutLayoutBlock(edited)).toBe(edited);
    // Another model's grammar, or a second mark, puts nothing over them either.
    expect(withLayoutBlock(edited, 'joined')).toBe(edited);
    expect(withLayoutBlock(edited, 'numbered')).toBe(edited);
  });

  it('treats words typed above the block as the creator’s prompt', () => {
    const typedAbove = `Cinematic.\n\n${SEEDANCE_LINES}\n\n${body}`;
    expect(readLayoutBlock(typedAbove)).toBeNull();
    expect(withoutLayoutBlock(typedAbove)).toBe(typedAbove);
  });

  it('sees a layout sentence of the creator’s own only in the first paragraph', () => {
    expect(promptNamesLayoutClip('Use Video 1 as my layout, loosely.')).toBe(true);
    expect(promptNamesLayoutClip('The reference video is a rough layout. Keep the framing.')).toBe(true);
    // The word alone, or the clip alone, is an ordinary prompt.
    expect(promptNamesLayoutClip('A magazine layout on a desk.')).toBe(false);
    expect(promptNamesLayoutClip('Video 1 gives the camera movement only.')).toBe(false);
    expect(promptNamesLayoutClip('A page layout. Video 1 gives the camera movement.')).toBe(false);
    expect(promptNamesLayoutClip('A desk.\n\nVideo 1 is the layout.')).toBe(false);
    expect(withLayoutBlock('A magazine layout on a desk.', 'numbered')).toBe(`${SEEDANCE_LINES}\n\nA magazine layout on a desk.`);
  });
});

describe('keeping the lines out of a rewrite', () => {
  it('hands over the words alone and puts the block back on the answer', () => {
    const aside = layoutBlockAside(withLayoutBlock('a courier runs', 'joined'));
    expect(aside.body).toBe('a courier runs');
    expect(aside.restore('A courier sprints through rain.')).toBe(`${layoutRoleLines('joined')}\n\nA courier sprints through rain.`);
    // Undo hands the earlier words back through the same door.
    expect(aside.restore(aside.body)).toBe(withLayoutBlock('a courier runs', 'joined'));
  });

  it('is nothing at all for a prompt with no untouched block', () => {
    const aside = layoutBlockAside('a courier runs');
    expect(aside.body).toBe('a courier runs');
    expect(aside.restore('A courier sprints.')).toBe('A courier sprints.');
  });

  it('leaves nothing to rewrite when the prompt is the lines alone', () => {
    expect(layoutBlockAside(withLayoutBlock('', 'numbered')).body).toBe('');
  });
});

describe('the run length a clip gives', () => {
  const seedance25 = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30];

  it('is the clip’s own length where the model offers it', () => {
    expect(layoutRunDuration(12, seedance25)).toEqual({ duration: 12, fit: 'exact' });
    expect(layoutRunDuration(12.03, seedance25)).toEqual({ duration: 12, fit: 'exact' });
  });

  it('is the nearest offered length, the shorter of two equally near', () => {
    expect(layoutRunDuration(12.4, seedance25)).toEqual({ duration: 12, fit: 'rounded' });
    expect(layoutRunDuration(12.6, seedance25)).toEqual({ duration: 13, fit: 'rounded' });
    expect(layoutRunDuration(12.5, seedance25)).toEqual({ duration: 12, fit: 'rounded' });
    expect(layoutRunDuration(7, [4, 6, 8, 10])).toEqual({ duration: 6, fit: 'rounded' });
    expect(layoutRunDuration(9.2, [10, 6, 15, 30])).toEqual({ duration: 10, fit: 'rounded' });
  });

  it('stops at the model’s shortest and longest run', () => {
    expect(layoutRunDuration(2, seedance25)).toEqual({ duration: 4, fit: 'shortest' });
    expect(layoutRunDuration(41.2, seedance25)).toEqual({ duration: 30, fit: 'longest' });
    // Just past an end is still a rounding.
    expect(layoutRunDuration(3.7, seedance25)).toEqual({ duration: 4, fit: 'rounded' });
    expect(layoutRunDuration(30.4, seedance25)).toEqual({ duration: 30, fit: 'rounded' });
  });

  it('is unknown for a clip whose length was not read, or a model with no lengths', () => {
    expect(layoutRunDuration(null, seedance25)).toBeNull();
    expect(layoutRunDuration(undefined, seedance25)).toBeNull();
    expect(layoutRunDuration(Number.NaN, seedance25)).toBeNull();
    expect(layoutRunDuration(0, seedance25)).toBeNull();
    expect(layoutRunDuration(8, [])).toBeNull();
  });
});

describe('the words', () => {
  it('promises a layout plainly only on a documented model', () => {
    expect(layoutModelLine({ id: 'seedance-2-5', name: 'Seedance 2.5' }, 'Seedance 2.5'))
      .toBe('Seedance 2.5 follows a layout clip: its camera, positions and timing.');
    expect(layoutModelLine({ id: 'wan-3.0', name: 'Wan 3.0' }, 'Seedance 2.5'))
      .toBe('Wan 3.0 may follow a layout only loosely. Seedance 2.5 is the model documented to follow one.');
  });

  it('says what the mark did to the length', () => {
    const note = (clipSeconds: number, duration: number, fit: Parameters<typeof layoutDurationNote>[0]['fit']) => (
      layoutDurationNote({ clipSeconds, duration, fit, modelName: 'Seedance 2.5' })
    );
    expect(note(12, 12, 'exact')).toBe('Duration set to 12s, the clip’s length.');
    expect(note(12.4, 12, 'rounded')).toBe('Duration set to 12s, the nearest to the clip’s 12.4s.');
    expect(note(2, 4, 'shortest')).toBe('Duration set to 4s: the clip is 2.0s and Seedance 2.5’s shortest run is 4s.');
    expect(note(41.2, 30, 'longest')).toBe('Duration set to 30s: the clip is 41.2s and Seedance 2.5’s longest run is 30s.');
  });

  it('names the role "Layout" and the chips as what they do', () => {
    expect(LAYOUT_REFERENCE_WORDS.mark).toBe('Use as layout');
    expect(LAYOUT_REFERENCE_WORDS.unmark).toBe('Unmark layout');
    expect(LAYOUT_REFERENCE_WORDS.badge).toBe('Layout');
    // A chip's name for a reader opens with the words on it (WCAG 2.5.3, label in name).
    expect(LAYOUT_REFERENCE_WORDS.markLabel('Video reference 2')).toBe('Use as layout: Video reference 2');
    expect(LAYOUT_REFERENCE_WORDS.unmarkLabel('Video reference 2')).toBe('Unmark layout: Video reference 2');
    expect(LAYOUT_REFERENCE_WORDS.markLabel('a clip').startsWith(LAYOUT_REFERENCE_WORDS.mark)).toBe(true);
    expect(LAYOUT_REFERENCE_WORDS.unmarkLabel('a clip').startsWith(LAYOUT_REFERENCE_WORDS.unmark)).toBe(true);
    expect(LAYOUT_REFERENCE_WORDS.helpButton).toBe('What is a layout clip?');
    expect(LAYOUT_REFERENCE_WORDS.helpPoints).toHaveLength(5);
  });

  it('names no product anywhere a creator or a model reads', () => {
    const everything = [
      ...GRAMMARS.map((grammar) => layoutRoleLines(grammar)),
      ...Object.values(LAYOUT_REFERENCE_WORDS).flatMap((value) => (
        typeof value === 'function' ? [value('a clip')] : typeof value === 'string' ? [value] : [...value]
      )),
      layoutModelLine({ id: 'seedance-2-5', name: 'A model' }, 'A model'),
      layoutModelLine({ id: 'wan-3.0', name: 'A model' }, 'A model'),
    ].join('\n');
    expect(everything).not.toMatch(/blender|blockout|maya|unreal|unity|cinema ?4d|houdini|sketchup/i);
  });
});
