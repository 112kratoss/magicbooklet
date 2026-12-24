import { describe, expect, it } from 'vitest';

import { FALLBACK_SOURCE_TOOLS } from '@/lib/source-tools';

import {
  PLATFORM_REMIX_WORDS,
  PLATFORM_SITES,
  platformRemixOf,
  readRemixLinkTarget,
  remixLinkOfRecipe,
} from '../../ugc-mobile/lib/platform-remix/platform-remix';

describe('readRemixLinkTarget', () => {
  it('reads the site a link opens, whole and in small letters', () => {
    expect(readRemixLinkTarget('https://higgsfield.ai/share/abc')).toEqual({
      url: 'https://higgsfield.ai/share/abc',
      host: 'higgsfield.ai',
      site: 'Higgsfield',
      platform: 'higgsfield',
    });
    expect(readRemixLinkTarget('  https://www.Midjourney.com/jobs/1?x=1#top  ')).toEqual({
      url: 'https://www.Midjourney.com/jobs/1?x=1#top',
      host: 'www.midjourney.com',
      site: 'Midjourney',
      platform: 'midjourney',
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

  // Owner, 2026-12-24: "dont forget to have the bets ui ux for our app". "Remix on higgsfield.ai"
  // read like an address bar. A platform is called by its name, the one its Made with tile has,
  // where the link's host is one of that platform's own. Still decided by where the link goes.
  it('calls a platform by its name where the host is one of its own, and any other site by its host', () => {
    const sites: Array<[string, string, string | null]> = [
      ['https://higgsfield.ai/s/EXAMPLE0000', 'Higgsfield', 'higgsfield'],
      ['https://www.higgsfield.ai/share/abc', 'Higgsfield', 'higgsfield'],
      ['https://app.runwayml.com/video-tools/x', 'Runway', 'runway'],
      ['https://kling.ai/share/x', 'Kling AI', 'kling'],
      ['https://dream-machine.lumalabs.ai/share/x', 'Luma Dream Machine', 'luma-dream-machine'],
      ['https://www.krea.ai/s/x', 'Krea', 'krea'],
      ['https://suno.com/song/x', 'Suno', 'suno'],
      ['https://ideogram.ai/g/x', 'Ideogram', 'ideogram'],
      ['https://www.capcut.com/t/x', 'CapCut', 'capcut'],
      ['https://dreamina.capcut.com/x', 'Dreamina', 'dreamina'],
      ['https://firefly.adobe.com/x', 'Adobe Firefly', 'adobe-firefly'],
      ['https://sora.chatgpt.com/p/x', 'Sora', 'sora'],
      ['https://chatgpt.com/share/x', 'ChatGPT', 'openai-chatgpt'],
      ['https://someone.example.com/project', 'someone.example.com', null],
    ];
    for (const [url, site, platform] of sites) {
      expect(readRemixLinkTarget(url), url).toMatchObject({ site, platform });
    }
  });

  it('names a platform only for a host that is its own: never a look-alike, a deeper name or another ending', () => {
    for (const url of [
      'https://higgsfield.ai.evil.example/x',
      'https://higgsfield.evil.example/x',
      'https://nothiggsfield.ai/x',
      'https://higgsfield.xyz/x',
      'https://user.higgsfield.ai/x',
      'https://portfolio.adobe.com/x',
      'https://evil.chatgpt.com/x',
    ]) {
      const target = readRemixLinkTarget(url);
      expect(target?.platform, url).toBeNull();
      expect(target?.site, url).toBe(target?.host);
    }
  });

  it('calls each platform what its Made with tile calls it, and gives no host to two of them', () => {
    const catalog = new Map(FALLBACK_SOURCE_TOOLS.map((tool) => [tool.slug, tool.label]));
    for (const platform of PLATFORM_SITES) {
      expect(catalog.get(platform.slug), platform.slug).toBe(platform.name);
    }
    const hosts = PLATFORM_SITES.flatMap((platform) => [
      ...(platform.domains ?? []).flatMap((domain) => [domain, `www.${domain}`, `app.${domain}`]),
      ...(platform.hosts ?? []),
    ]);
    expect(new Set(hosts).size).toBe(hosts.length);
    // Every one is an address the button reads, under the longest name it says.
    for (const host of hosts) expect(readRemixLinkTarget(`https://${host}/x`)?.host, host).toBe(host);
  });

  // Review of #1180: with the "www." taken off, "https://www.github.io/x" read "github.io" and
  // "https://www.co.uk/x" read "co.uk". On a domain that hands out names under it, "www" is one
  // more customer's, so the button would name the platform and open that customer's page.
  it('never shortens the name: a "www" is part of the site the link opens', () => {
    expect(readRemixLinkTarget('https://www.github.io/x')?.host).toBe('www.github.io');
    expect(readRemixLinkTarget('https://www.co.uk/x')?.host).toBe('www.co.uk');
    expect(readRemixLinkTarget('https://www.com/x')?.host).toBe('www.com');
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
    ])).toMatchObject({ url: 'https://higgsfield.ai/share/abc', host: 'higgsfield.ai' });
  });

  // Review of #1180: the composer lets a remix link apply to chosen pictures, and the recipe's
  // panel shows it under those alone. The first link that read was opened whatever picture was in view.
  it('is the link of the picture in view, before one for the whole post', () => {
    const items = [
      { type: 'remix_link', externalUrl: 'https://one.example.com/a', scope: { kind: 'media', mediaKeys: ['media-1'] } },
      { type: 'remix_link', externalUrl: 'https://whole.example.com/w', scope: { kind: 'all' } },
      { type: 'remix_link', externalUrl: 'https://three.example.com/c', scope: { kind: 'media', mediaKeys: ['media-3'] } },
    ];
    expect(remixLinkOfRecipe(items, 'media-1')?.host).toBe('one.example.com');
    expect(remixLinkOfRecipe(items, 'media-3')?.host).toBe('three.example.com');
    // A picture with no link of its own gets the whole post's.
    expect(remixLinkOfRecipe(items, 'media-2')?.host).toBe('whole.example.com');
    // With no picture named, the whole post's.
    expect(remixLinkOfRecipe(items)?.host).toBe('whole.example.com');
    expect(remixLinkOfRecipe(items, null)?.host).toBe('whole.example.com');
  });

  it('never opens another picture\'s link, and reads a scope that names no picture as the whole post\'s', () => {
    const scoped = [
      { type: 'remix_link', externalUrl: 'https://one.example.com/a', scope: { kind: 'media', mediaKeys: ['media-1'] } },
    ];
    expect(remixLinkOfRecipe(scoped, 'media-2')).toBeNull();
    // Where the page names no picture, a post's only link is the one there is.
    expect(remixLinkOfRecipe(scoped)?.host).toBe('one.example.com');
    expect(remixLinkOfRecipe([
      { type: 'remix_link', externalUrl: 'https://whole.example.com/w', scope: { kind: 'media', mediaKeys: [] } },
    ], 'media-2')?.host).toBe('whole.example.com');
    expect(remixLinkOfRecipe([
      { type: 'remix_link', externalUrl: 'https://whole.example.com/w', scope: null },
    ], 'media-2')?.host).toBe('whole.example.com');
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
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...recipe, viewerHasIt: true, items: [link] } })).toEqual({
      kind: 'open',
      url: 'https://higgsfield.ai/share/abc',
      host: 'higgsfield.ai',
      site: 'Higgsfield',
      platform: 'higgsfield',
    });
    // Whatever it costs: they have it.
    expect(platformRemixOf({
      madeElsewhere: true,
      recipe: { accessMode: 'paid', viewerHasIt: true, items: [link], remixLinkCount: 1 },
    })?.kind).toBe('open');
  });

  it('opens the link of the picture in view', () => {
    const items = [
      { type: 'remix_link', externalUrl: 'https://one.example.com/a', scope: { kind: 'media', mediaKeys: ['media-1'] } },
      { type: 'remix_link', externalUrl: 'https://two.example.com/b', scope: { kind: 'media', mediaKeys: ['media-2'] } },
    ];
    const held = { ...recipe, viewerHasIt: true, items };
    expect(platformRemixOf({ madeElsewhere: true, recipe: held, mediaKey: 'media-2' })).toMatchObject({ kind: 'open', host: 'two.example.com' });
    expect(platformRemixOf({ madeElsewhere: true, recipe: held, mediaKey: 'media-1' })).toMatchObject({ kind: 'open', host: 'one.example.com' });
    // A picture none of the links is for: the links are in the recipe, under their own pictures.
    expect(platformRemixOf({ madeElsewhere: true, recipe: held, mediaKey: 'media-3' })).toEqual({ kind: 'in-recipe' });
  });

  // Review of #1180: the Remix was offered with the recipe wherever the recipe counted a remix link,
  // and drawn afterwards only for a link the button will name. A viewer paid for "Remix · 900
  // credits" and the Remix went: the link, at an address with a bare number or a name too long,
  // was only an item of the recipe. It leads there now.
  it('leads to the recipe where the viewer has it and its link is one the button will not name', () => {
    for (const externalUrl of ['https://192.168.1.10/x', 'https://user@higgsfield.ai/x', `https://${'a'.repeat(60)}.example.com/x`, 'https://hіggsfield.ai/x']) {
      expect(platformRemixOf({
        madeElsewhere: true,
        recipe: { ...recipe, accessMode: 'paid', viewerHasIt: true, items: [{ type: 'remix_link', externalUrl }] },
      }), externalUrl).toEqual({ kind: 'in-recipe' });
    }
  });

  it('reads the link at the press where a list knows only that the recipe is theirs', () => {
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...recipe, viewerHasIt: true } })).toEqual({ kind: 'read' });
  });

  it('comes with the recipe for a viewer without it: taken with the press when free, led to when paid', () => {
    expect(platformRemixOf({ madeElsewhere: true, recipe })).toEqual({ kind: 'free-recipe' });
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...recipe, accessMode: 'paid' } })).toEqual({ kind: 'paid-recipe' });
  });

  it('is never read from items a viewer without the recipe was somehow sent', () => {
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...recipe, items: [link] } })).toEqual({ kind: 'free-recipe' });
  });

  it('is none on any other post, and where the recipe holds no remix link', () => {
    // A post with a Remix of its own, one whose creator allows no remixes, a written post.
    expect(platformRemixOf({ madeElsewhere: false, recipe: { ...recipe, viewerHasIt: true, items: [link] } })).toBeNull();
    expect(platformRemixOf({ madeElsewhere: false, recipe })).toBeNull();
    expect(platformRemixOf({ madeElsewhere: true, recipe: null })).toBeNull();
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...recipe, remixLinkCount: 0 } })).toBeNull();
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...recipe, viewerHasIt: true, remixLinkCount: 0 } })).toBeNull();
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...recipe, viewerHasIt: true, items: [] } })).toBeNull();
    // A remix link with no address is no link.
    expect(platformRemixOf({
      madeElsewhere: true,
      recipe: { ...recipe, viewerHasIt: true, items: [{ type: 'remix_link', externalUrl: '  ' }, { type: 'remix_link' }] },
    })).toBeNull();
  });
});

describe('PLATFORM_REMIX_WORDS', () => {
  const higgsfield = { site: 'Higgsfield', host: 'higgsfield.ai' };
  const other = { site: 'someone.example.com', host: 'someone.example.com' };

  it('names the site the button opens, and says it leaves Magic Booklet', () => {
    expect(PLATFORM_REMIX_WORDS.on(higgsfield)).toBe('Remix on Higgsfield');
    expect(PLATFORM_REMIX_WORDS.on(other)).toBe('Remix on someone.example.com');
    // A screen reader hears the address too where the button says a name, and never twice.
    expect(PLATFORM_REMIX_WORDS.spoken(higgsfield)).toBe('Remix on Higgsfield, at higgsfield.ai, outside Magic Booklet');
    expect(PLATFORM_REMIX_WORDS.spoken(other)).toBe('Remix on someone.example.com, outside Magic Booklet');
    // And a mouse resting on it is shown where it goes.
    expect(PLATFORM_REMIX_WORDS.opens(higgsfield)).toBe('Opens higgsfield.ai in a new tab');
  });

  it('says what a press that took the free recipe did, and what the button is now', () => {
    expect(PLATFORM_REMIX_WORDS.recipeTaken(higgsfield)).toBe('The recipe is yours. Remix on Higgsfield opens its link.');
    expect(PLATFORM_REMIX_WORDS.recipeTaken(null)).toBe('The recipe is yours.');
    expect(PLATFORM_REMIX_WORDS.inRecipe).toBe('Remix link in the recipe');
  });
});
