import { describe, expect, it } from 'vitest';

import {
  PLATFORM_REMIX_WORDS,
  platformRemixOf,
  readRemixLinkTarget,
  remixLinkOfRecipe,
} from '../../ugc-mobile/lib/platform-remix/platform-remix';

describe('readRemixLinkTarget', () => {
  it('reads the site a link opens, without its www', () => {
    expect(readRemixLinkTarget('https://higgsfield.ai/share/abc')).toEqual({
      url: 'https://higgsfield.ai/share/abc',
      host: 'higgsfield.ai',
    });
    expect(readRemixLinkTarget('  https://www.Midjourney.com/jobs/1?x=1#top  ')).toEqual({
      url: 'https://www.Midjourney.com/jobs/1?x=1#top',
      host: 'midjourney.com',
    });
    expect(readRemixLinkTarget('http://app.klingai.com')?.host).toBe('app.klingai.com');
    expect(readRemixLinkTarget('https://example.com:8443/x')?.host).toBe('example.com');
  });

  it('keeps the address as the creator wrote it: it is what the recipe\'s own link opens', () => {
    expect(readRemixLinkTarget('https://Higgsfield.ai/Share/ABC')?.url).toBe('https://Higgsfield.ai/Share/ABC');
  });

  it('reads nothing that is not a web address', () => {
    for (const value of [null, undefined, '', '   ', 'higgsfield.ai/share', 'ftp://higgsfield.ai/x',
      'javascript:alert(1)', 'data:text/html,hi', 'intent://higgsfield.ai#Intent;end', 'https:/higgsfield.ai']) {
      expect(readRemixLinkTarget(value)).toBeNull();
    }
  });

  // React Native's own URL class reads the host with a pattern that takes everything up to the last
  // "@" for a sign-in name, so it names "higgsfield.ai" for this address, which a browser and the
  // phone open at evil.example. An "@" in the path is common (a creator's page) and is read.
  it('names the site a browser opens, where React Native\'s URL names another', () => {
    expect(readRemixLinkTarget('https://evil.example/x@higgsfield.ai/')?.host).toBe('evil.example');
    expect(readRemixLinkTarget('https://higgsfield.ai/@creator/clip')?.host).toBe('higgsfield.ai');
  });

  // Nothing with a name before the host, an escape in it or a character a parser drops is read at all.
  it('never names a site the link does not open', () => {
    for (const value of [
      'https://higgsfield.ai@evil.example/',
      'https://user:pass@higgsfield.ai/',
      'https://higgsfield.ai\\@evil.example/',
      'https://evil.example\\@higgsfield.ai/',
      'https://higgsfield.ai%2eevil.example/',
      'https://higgs\tfield.ai/',
      'https://higgsfield.ai/a b',
      'https://higgsfield.ai/\u0000',
    ]) {
      expect(readRemixLinkTarget(value), value).toBeNull();
    }
    // The host is the whole of it, however it begins.
    expect(readRemixLinkTarget('https://higgsfield.ai.evil.example/x')?.host).toBe('higgsfield.ai.evil.example');
  });

  it('names a site by a name: no bare number, no single word, no letters outside a to z', () => {
    for (const value of ['https://192.168.1.10/x', 'https://2130706433/', 'https://localhost/x',
      'https://[::1]/x', 'https://higgsfield.ai./x', 'https://-higgsfield.ai/x', 'https://higgsfield..ai/x',
      'https://hіggsfield.ai/x']) {
      expect(readRemixLinkTarget(value), value).toBeNull();
    }
    expect(readRemixLinkTarget('https://xn--bcher-kva.example/x')?.host).toBe('xn--bcher-kva.example');
  });

  it('reads no site whose name is too long for a button', () => {
    const long = `${'a'.repeat(30)}.${'b'.repeat(10)}.example`;
    expect(long.length).toBeGreaterThan(40);
    expect(readRemixLinkTarget(`https://${long}/x`)).toBeNull();
    const fits = `${'a'.repeat(28)}.example.com`;
    expect(fits.length).toBe(40);
    expect(readRemixLinkTarget(`https://${fits}/x`)?.host).toBe(fits);
  });
});

describe('remixLinkOfRecipe', () => {
  it('is the recipe\'s first remix link that reads', () => {
    expect(remixLinkOfRecipe([
      { type: 'prompt', externalUrl: null },
      { type: 'external_link', externalUrl: 'https://docs.example.com/guide' },
      { type: 'remix_link', externalUrl: 'not a link' },
      { type: 'remix_link', externalUrl: 'https://higgsfield.ai/share/abc' },
      { type: 'remix_link', externalUrl: 'https://midjourney.com/jobs/1' },
    ])).toEqual({ url: 'https://higgsfield.ai/share/abc', host: 'higgsfield.ai' });
  });

  it('is none where the recipe holds no remix link', () => {
    expect(remixLinkOfRecipe(null)).toBeNull();
    expect(remixLinkOfRecipe([])).toBeNull();
    expect(remixLinkOfRecipe([{ type: 'external_link', externalUrl: 'https://higgsfield.ai/share/abc' }])).toBeNull();
    expect(remixLinkOfRecipe([{ type: 'remix_link' }])).toBeNull();
  });
});

describe('platformRemixOf', () => {
  const link = { type: 'remix_link', externalUrl: 'https://higgsfield.ai/share/abc' };
  const recipe = { accessMode: 'free' as const, viewerHasIt: false, items: null, remixLinkCount: 1 };

  it('opens the link for whoever has the recipe', () => {
    expect(platformRemixOf({ hasOwnRemix: false, recipe: { ...recipe, viewerHasIt: true, items: [link] } })).toEqual({
      kind: 'open',
      url: 'https://higgsfield.ai/share/abc',
      host: 'higgsfield.ai',
    });
    // Whatever it costs: they have it.
    expect(platformRemixOf({
      hasOwnRemix: false,
      recipe: { accessMode: 'paid', viewerHasIt: true, items: [link], remixLinkCount: 1 },
    })?.kind).toBe('open');
  });

  it('reads the link at the press where a list knows only that the recipe is theirs', () => {
    expect(platformRemixOf({ hasOwnRemix: false, recipe: { ...recipe, viewerHasIt: true } })).toEqual({ kind: 'read' });
  });

  it('comes with the recipe for a viewer without it: taken with the press when free, led to when paid', () => {
    expect(platformRemixOf({ hasOwnRemix: false, recipe })).toEqual({ kind: 'free-recipe' });
    expect(platformRemixOf({ hasOwnRemix: false, recipe: { ...recipe, accessMode: 'paid' } })).toEqual({ kind: 'paid-recipe' });
  });

  it('is never read from items a viewer without the recipe was somehow sent', () => {
    expect(platformRemixOf({ hasOwnRemix: false, recipe: { ...recipe, items: [link] } })).toEqual({ kind: 'free-recipe' });
  });

  it('is none where the post has a Remix of its own, or its recipe no remix link that reads', () => {
    expect(platformRemixOf({ hasOwnRemix: true, recipe: { ...recipe, viewerHasIt: true, items: [link] } })).toBeNull();
    expect(platformRemixOf({ hasOwnRemix: true, recipe })).toBeNull();
    expect(platformRemixOf({ hasOwnRemix: false, recipe: null })).toBeNull();
    expect(platformRemixOf({ hasOwnRemix: false, recipe: { ...recipe, remixLinkCount: 0 } })).toBeNull();
    expect(platformRemixOf({ hasOwnRemix: false, recipe: { ...recipe, viewerHasIt: true, remixLinkCount: 0 } })).toBeNull();
    expect(platformRemixOf({
      hasOwnRemix: false,
      recipe: { ...recipe, viewerHasIt: true, items: [{ type: 'remix_link', externalUrl: 'https://localhost/x' }] },
    })).toBeNull();
    expect(platformRemixOf({ hasOwnRemix: false, recipe: { ...recipe, viewerHasIt: true, items: [] } })).toBeNull();
  });
});

describe('PLATFORM_REMIX_WORDS', () => {
  it('names the site the button opens, and says it leaves Magic Booklet', () => {
    expect(PLATFORM_REMIX_WORDS.on('higgsfield.ai')).toBe('Remix on higgsfield.ai');
    expect(PLATFORM_REMIX_WORDS.spoken('higgsfield.ai')).toBe('Remix on higgsfield.ai, outside Magic Booklet');
    expect(PLATFORM_REMIX_WORDS.recipeTaken('higgsfield.ai')).toBe('The recipe is yours. Remix on higgsfield.ai opens its link.');
    expect(PLATFORM_REMIX_WORDS.recipeTaken(null)).toBe('The recipe is yours.');
  });
});
