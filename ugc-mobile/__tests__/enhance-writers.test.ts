import { describe, expect, it } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  ADVANCED_ENHANCE_COST_CREDITS,
  ADVANCED_ENHANCE_WRITER_IDS,
  ENHANCE_WRITER_OPTIONS,
  FAST_ENHANCE_WRITER,
  enhanceButtonWords,
  enhanceFellBackNote,
  enhanceFellBackNoteFor,
  enhanceWriterCostCredits,
  enhanceWriterPriceLabel,
  isAdvancedEnhanceWriter,
  readEnhanceWriterChoice,
  readEnhanceWriterOutcome,
} from '../lib/enhance-writers/enhance-writers';
import { PROMPT_ENHANCEMENT_COST_CREDITS } from '../lib/model-catalog/protocol';

/**
 * Who writes an Enhance (owner, 2026-12-20): Fast, or an Advanced model at 15 credits, which Fast
 * replaces when it cannot answer, at Fast's price. The web reads the same list by relative import.
 */
describe('Enhance writers', () => {
  const { writer } = mobileApiContract.endpoints.enhancePrompt;

  it('are the contract’s: its field, its Fast, its Advanced models and their prices', () => {
    expect(writer.bodyField).toBe('writer');
    expect(FAST_ENHANCE_WRITER).toBe(writer.fast);
    expect([...ADVANCED_ENHANCE_WRITER_IDS]).toEqual(writer.advanced);
    expect(ENHANCE_WRITER_OPTIONS.map((option) => option.id)).toEqual([writer.fast, ...writer.advanced]);
    expect(PROMPT_ENHANCEMENT_COST_CREDITS).toBe(writer.fastCostCredits);
    expect(ADVANCED_ENHANCE_COST_CREDITS).toBe(writer.advancedCostCredits);
    expect(writer.insufficientCredits.response.required).toBe(ADVANCED_ENHANCE_COST_CREDITS);
  });

  it('price each writer, Fast first', () => {
    expect(ENHANCE_WRITER_OPTIONS.map((option) => [option.label, enhanceWriterPriceLabel(option.id), option.advanced])).toEqual([
      ['Fast', '2 credits', false],
      ['GPT-6.3 Astra', '15 credits', true],
      ['Gemini 4 Argon', '15 credits', true],
      ['Claude Opus 5.5', '15 credits', true],
    ]);
    expect(enhanceWriterCostCredits('fast')).toBe(2);
    expect(enhanceWriterCostCredits('claude-opus-5.5')).toBe(15);
  });

  // Owner, 2026-12-20: "in the text here say, enhance, fast 2 credits".
  it('name the writer on the Enhance button, so the chip beside it reads as who writes', () => {
    expect(enhanceButtonWords('Enhance', 'fast')).toBe('Enhance · Fast');
    expect(enhanceButtonWords('Polish', 'gemini-4-argon')).toBe('Polish · Gemini 4 Argon');
    expect(enhanceButtonWords('Enhance shot 2', 'claude-opus-5.5')).toBe('Enhance shot 2 · Claude Opus 5.5');
  });

  it('read a stored or sent choice they do not hold as Fast', () => {
    expect(readEnhanceWriterChoice('gemini-4-argon')).toBe('gemini-4-argon');
    for (const unknown of ['gpt-7-omega', '', null, undefined, 15, { id: 'fast' }]) {
      expect(readEnhanceWriterChoice(unknown)).toBe('fast');
    }
    expect(isAdvancedEnhanceWriter('fast')).toBe(false);
    expect(isAdvancedEnhanceWriter('gpt-6.3-astra')).toBe(true);
  });

  it('say, in the contract’s words, when Fast wrote an Advanced press and what came back', () => {
    expect(enhanceFellBackNoteFor(writer.fellBackResponse)).toBe(writer.fellBackNote);
    expect(enhanceFellBackNote('gpt-6.3-astra', 1)).toBe('GPT-6.3 Astra couldn’t answer, so Fast wrote it. 1 credit refunded.');
    expect(readEnhanceWriterOutcome(writer.fellBackResponse)).toEqual({
      writer: 'fast',
      requestedWriter: 'claude-opus-5.5',
      fellBack: true,
      refundedCredits: 13,
    });
  });

  it('say nothing for an answer its own writer wrote, or one of another shape', () => {
    expect(enhanceFellBackNoteFor({ enhancedPrompt: 'x', writer: 'claude-opus-5.5', chargedCredits: 15 })).toBeNull();
    expect(enhanceFellBackNoteFor({ enhancedPrompt: 'x' })).toBeNull();
    expect(enhanceFellBackNoteFor({ fellBack: true, requestedWriter: 'fast', refundedCredits: 13 })).toBeNull();
    expect(enhanceFellBackNoteFor(null)).toBeNull();
  });
});
