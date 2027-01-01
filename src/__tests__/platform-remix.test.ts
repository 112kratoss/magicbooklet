import { describe, expect, it } from 'vitest';

import { FALLBACK_SOURCE_TOOLS } from '@/lib/source-tools';

import {
  likelyRemixSitesOf,
  PLATFORM_REMIX_WORDS,
  PLATFORM_SITES,
  platformRemixLabel,
  platformRemixOf,
  readRemixLinkTarget,
  remixLinkOfPicture,
} from '../../ugc-mobile/lib/platform-remix/platform-remix';
import { knownSourceToolSlug } from '../../ugc-mobile/lib/source-tool-brand/source-tool-brand';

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
    expect(readRemixLinkTarget('https://higgsfield.evil.test/x')?.host).toBe('higgsfield.evil.test');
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
      ['https://app.runway.com/video-tools/x', 'Runway', 'runway'],
      ['https://kling.ai/share/x', 'Kling AI', 'kling'],
      ['https://app.klingai.com/share/x', 'Kling AI', 'kling'],
      ['https://www.krea.ai/s/x', 'Krea', 'krea'],
      ['https://suno.com/song/x', 'Suno', 'suno'],
      ['https://ideogram.ai/g/x', 'Ideogram', 'ideogram'],
      ['https://www.capcut.com/t/x', 'CapCut', 'capcut'],
      ['https://dreamina.capcut.com/x', 'Dreamina', 'dreamina'],
      ['https://firefly.adobe.com/x', 'Adobe Firefly', 'adobe-firefly'],
      ['https://someone.example.com/project', 'someone.example.com', null],
    ];
    for (const [url, site, platform] of sites) {
      expect(readRemixLinkTarget(url), url).toMatchObject({ site, platform });
    }
  });

  // Review of #1180, looked up 2026-12-24. Freepik became Magnific and its old address sends people
  // there; only Luma's older site is its Dream Machine, and the product at its other addresses asks
  // not to be called that. Each site says its own name, under the one tool's tile.
  it('calls a tool\'s two sites by the name each goes by', () => {
    expect(readRemixLinkTarget('https://www.magnific.com/x')).toMatchObject({ site: 'Magnific', platform: 'freepik' });
    expect(readRemixLinkTarget('https://freepik.com/x')).toMatchObject({ site: 'Freepik', platform: 'freepik' });
    expect(readRemixLinkTarget('https://dream-machine.lumalabs.ai/share/x'))
      .toMatchObject({ site: 'Luma Dream Machine', platform: 'luma-dream-machine' });
    expect(readRemixLinkTarget('https://app.lumalabs.ai/x')).toMatchObject({ site: 'Luma', platform: 'luma-dream-machine' });
    expect(readRemixLinkTarget('https://lumalabs.ai/x')).toMatchObject({ site: 'Luma', platform: 'luma-dream-machine' });
  });

  it('names a platform only for a host that is its own: never a look-alike or another ending', () => {
    for (const url of [
      'https://higgsfield.evil.example/x',
      'https://nothiggsfield.ai/x',
      'https://higgsfield.xyz/x',
      'https://portfolio.adobe.com/x',
      'https://klingai.example.com/x',
    ]) {
      const target = readRemixLinkTarget(url);
      expect(target?.platform, url).toBeNull();
      expect(target?.site, url).toBe(target?.host);
    }
  });

  // Fourth review of #1180: a host is said whole, but on a narrow phone its words wrapped, and a
  // hyphen or a full line is where they broke: "Remix on kling.ai-" stood on the first line and
  // "app.example.com" on the second, so the line a reader sees first named a platform the link
  // does not open. A host that is not a listed site's and carries a listed site's host inside it,
  // set off by a dot or a hyphen, is not said at all: no layout can make it read as that platform.
  // That takes in a name under a platform's own domain that is not written in the list (an "app."
  // nobody answers at, a name the platform hands out): its link stays the recipe's.
  it('says no host that carries a listed site\'s host inside it', () => {
    for (const host of [
      'kling.ai-app.example.com',
      'higgsfield.ai.go.example',
      'higgsfield.ai.evil.test',
      'evil-kling.ai',
      'my.suno.com.example.io',
      'user.higgsfield.ai',
      'app.higgsfield.ai',
      'app.midjourney.com',
      'app.pika.art',
      // Our own site's too.
      'magicbooklet.com.x.test',
      'login-magicbooklet.com',
    ]) {
      expect(readRemixLinkTarget(`https://${host}/x`), host).toBeNull();
    }
    // Fifth review of #1180: nor one that begins with a listed site's host letter for letter,
    // whatever follows, or with "www" glued to it: read from the left they are that platform's.
    for (const host of ['kling.aiapp.com', 'kling.ai2go.com', 'higgsfield.ai0.co', 'kling.aid.example', 'wwwhiggsfield.ai',
      'wwwkling.ai.example.io']) {
      expect(readRemixLinkTarget(`https://${host}/x`), host).toBeNull();
    }
    // At the end of a longer word it is another name, and reads as the host it is.
    for (const host of ['nothiggsfield.ai', 'sparkling.ai', 'inkling.ai', 'therunway.com']) {
      expect(readRemixLinkTarget(`https://${host}/x`)?.site, host).toBe(host);
    }
    // And every listed host is still its platform's.
    for (const site of PLATFORM_SITES) {
      for (const host of site.hosts) expect(readRemixLinkTarget(`https://${host}/x`)?.site, host).toBe(site.name);
    }
  });

  // Review of #1180: anyone can publish a page of their own at chatgpt.com/s/…, so "Remix on
  // ChatGPT" lent the platform's name to a stranger's page. Its links read by their host. Sora
  // closed in April 2026: a name for it could only be said of dead links.
  it('gives no name to a host where strangers publish under the platform\'s own, nor to a closed one', () => {
    for (const url of ['https://chatgpt.com/share/x', 'https://www.chatgpt.com/s/cb_x', 'https://evil.chatgpt.com/x',
      'https://sora.chatgpt.com/p/x', 'https://sora.com/p/x']) {
      const target = readRemixLinkTarget(url);
      expect(target?.platform, url).toBeNull();
      expect(target?.site, url).toBe(target?.host);
    }
  });

  // Review of #1180: a remix link to our own site drew "Remix on magicbooklet.com" in a new tab and
  // was spoken "…, outside Magic Booklet". It is no Remix somewhere else: it stays the recipe's item.
  it('reads no link to Magic Booklet itself', () => {
    expect(readRemixLinkTarget('https://magicbooklet.com/showcase/abc')).toBeNull();
    expect(readRemixLinkTarget('https://www.magicbooklet.com/showcase/abc')).toBeNull();
    // Nor one at another site that begins like ours.
    expect(readRemixLinkTarget('https://magicbooklet.com.x.test/x')).toBeNull();
  });

  it('calls each site by a name its tool goes by in the Made with catalog, and gives no host to two of them', () => {
    const catalog = new Set(FALLBACK_SOURCE_TOOLS.map((tool) => tool.slug));
    for (const site of PLATFORM_SITES) {
      expect(catalog.has(site.slug), site.slug).toBe(true);
      // The catalog's label for the tool, or a name its tile is known by ("Magnific", "Luma").
      expect(knownSourceToolSlug({ label: site.name }), site.name).toBe(site.slug);
    }
    // A tool's first site is the one whose name is the catalog's own.
    const labels = new Map(FALLBACK_SOURCE_TOOLS.map((tool) => [tool.slug, tool.label]));
    for (const slug of new Set(PLATFORM_SITES.map((site) => site.slug))) {
      expect(likelyRemixSitesOf(slug)[0], slug).toBe(labels.get(slug));
    }
    // By the name a post stores too, whatever its letters' case; never a guess for a tool with no site.
    expect(likelyRemixSitesOf('Kling AI')).toEqual(['Kling AI']);
    // Every name kept for the tool, since its link can be at any of its sites (fifth review of
    // #1180: asked for one, a post typed "Luma" held no room for "Luma Dream Machine").
    expect(likelyRemixSitesOf(' magnific ')).toEqual(['Freepik', 'Magnific']);
    expect(likelyRemixSitesOf('Luma')).toEqual(['Luma Dream Machine', 'Luma']);
    expect(likelyRemixSitesOf('not-a-tool')).toEqual([]);
    expect(likelyRemixSitesOf(null)).toEqual([]);

    const hosts = PLATFORM_SITES.flatMap((site) => site.hosts);
    expect(new Set(hosts).size).toBe(hosts.length);
    // Every one is an address the button reads, under the longest name it says.
    for (const host of hosts) expect(readRemixLinkTarget(`https://${host}/x`)?.host, host).toBe(host);
  });

  // The pattern's own promise (review of #1180: nothing held it): an address it accepts, a browser
  // opens at the host the button names, or refuses to open at all. Never at another host.
  it('names the host a browser\'s own reading names, for every address it accepts', () => {
    let seed = 20261224;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    };
    const pick = <T,>(choices: readonly T[]) => choices[next() % choices.length];
    const pieces = ['higgsfield.ai', 'evil.example', 'a.b-c.example', 'xn--bcher-kva.example', 'xn--a.example', 'www.co.uk',
      'user', 'pass', '@', ':', '/', '//', '\\', '?', '#', '%2e', '%40', '.', '..', '-', '8443', '99999', '0', 'x', ' ', '[::1]',
      '127.0.0.1', 'HIGGSFIELD.AI', 'share/abc', '@creator'];
    let accepted = 0;
    let opened = 0;
    for (let round = 0; round < 4000; round += 1) {
      const length = 1 + (next() % 5);
      let rest = '';
      for (let index = 0; index < length; index += 1) rest += pick(pieces);
      const value = `${pick(['https://', 'http://', 'HTTPS://'])}${rest}`;
      const target = readRemixLinkTarget(value);
      if (!target) continue;
      accepted += 1;
      let browserHost: string | null = null;
      try {
        browserHost = new URL(value).hostname;
      } catch {
        // Refused outright: a port past 65535 or a malformed "xn--" label. Nothing opens.
      }
      if (browserHost === null) continue;
      opened += 1;
      expect(browserHost, value).toBe(target.host);
    }
    // The sweep reaches addresses the pattern takes and a browser opens, not only refusals.
    expect(accepted).toBeGreaterThan(200);
    expect(opened).toBeGreaterThan(100);
    // One it takes that a browser refuses, by name.
    expect(readRemixLinkTarget('https://higgsfield.ai:99999/x')?.host).toBe('higgsfield.ai');
    expect(() => new URL('https://higgsfield.ai:99999/x')).toThrow();
  });

  // Review of #1180: with the "www." taken off, "https://www.github.io/x" read "github.io" and
  // "https://www.co.uk/x" read "co.uk". On a domain that hands out names under it, "www" is one
  // more customer's, so the button would name the platform and open that customer's page.
  it('never shortens the name: a "www" is part of the site the link opens', () => {
    expect(readRemixLinkTarget('https://www.github.io/x')?.host).toBe('www.github.io');
    expect(readRemixLinkTarget('https://www.co.uk/x')?.host).toBe('www.co.uk');
    expect(readRemixLinkTarget('https://www.com/x')?.host).toBe('www.com');
  });

  // Third review of #1180: a host of up to 40 characters was said, and on a phone the pill cut it
  // short from the right, which is the end that says whose site it is. Fourth review: said whole
  // up to 24 characters, a wide-lettered one still took more than a line of a 320 px phone and
  // broke inside ("…ww.co" and then "m" alone read as another ending). A host is said only if it
  // fits one line there, by the room its letters take (an m takes three times an i), so the page
  // never has to break or cut it; a longer one is not said, and the button leads to its link.
  it('says no host too wide to be drawn on one line of a phone', () => {
    for (const fits of ['someone.example.com', 'my-ai-studio.example.co', 'mwmwmwmwmwmw.com', '1234567890123456789.co',
      // Narrow letters take less room: 28 characters that fit.
      'little-title-list.example.io']) {
      expect(readRemixLinkTarget(`https://${fits}/x`), fits).toMatchObject({ host: fits, site: fits, platform: null });
    }
    for (const wide of ['mwmwmwmwmwmwmwmw.com', 'wwwmmmwwwmmmwwwmmmww.com', 'a-very-long-studio-name.example.com',
      `${'a'.repeat(30)}.example.com`]) {
      expect(readRemixLinkTarget(`https://${wide}/x`), wide).toBeNull();
    }
    // A platform's own host is said by its name, however long the host.
    expect(readRemixLinkTarget('https://dream-machine.lumalabs.ai/x')?.site).toBe('Luma Dream Machine');
    // Every name the button can say for a listed site is short.
    for (const site of PLATFORM_SITES) expect(site.name.length, site.name).toBeLessThanOrEqual(24);
  });
});

describe('remixLinkOfPicture', () => {
  const named = (host: string) => ({ kind: 'named', target: expect.objectContaining({ host }) });

  it('is the recipe\'s first remix link that reads', () => {
    expect(remixLinkOfPicture([
      { type: 'prompt', externalUrl: null },
      { type: 'external_link', externalUrl: 'https://docs.example.com/guide' },
      { type: 'remix_link', externalUrl: 'not a link' },
      { type: 'remix_link', externalUrl: 'https://higgsfield.ai/share/abc' },
      { type: 'remix_link', externalUrl: 'https://midjourney.com/jobs/1' },
    ])).toEqual({
      kind: 'named',
      target: expect.objectContaining({ url: 'https://higgsfield.ai/share/abc', host: 'higgsfield.ai' }),
    });
  });

  // Review of #1180: the composer lets a remix link apply to chosen pictures, and the recipe's
  // panel shows it under those alone. The first link that read was opened whatever picture was in view.
  it('is the link of the picture in view, before one for the whole post', () => {
    const items = [
      { type: 'remix_link', externalUrl: 'https://one.example.com/a', scope: { kind: 'media', mediaKeys: ['media-1'] } },
      { type: 'remix_link', externalUrl: 'https://whole.example.com/w', scope: { kind: 'all' } },
      { type: 'remix_link', externalUrl: 'https://three.example.com/c', scope: { kind: 'media', mediaKeys: ['media-3'] } },
    ];
    expect(remixLinkOfPicture(items, 'media-1')).toEqual(named('one.example.com'));
    expect(remixLinkOfPicture(items, 'media-3')).toEqual(named('three.example.com'));
    // A picture with no link of its own gets the whole post's.
    expect(remixLinkOfPicture(items, 'media-2')).toEqual(named('whole.example.com'));
    // With no picture named, the whole post's.
    expect(remixLinkOfPicture(items)).toEqual(named('whole.example.com'));
    expect(remixLinkOfPicture(items, null)).toEqual(named('whole.example.com'));
  });

  it('never opens another picture\'s link, and reads a scope that names no picture as the whole post\'s', () => {
    const scoped = [
      { type: 'remix_link', externalUrl: 'https://one.example.com/a', scope: { kind: 'media', mediaKeys: ['media-1'] } },
    ];
    expect(remixLinkOfPicture(scoped, 'media-2')).toBeNull();
    // Where the page names no picture, a post's only link is the one there is.
    expect(remixLinkOfPicture(scoped)).toEqual(named('one.example.com'));
    expect(remixLinkOfPicture([
      { type: 'remix_link', externalUrl: 'https://whole.example.com/w', scope: { kind: 'media', mediaKeys: [] } },
    ], 'media-2')).toEqual(named('whole.example.com'));
    expect(remixLinkOfPicture([
      { type: 'remix_link', externalUrl: 'https://whole.example.com/w', scope: null },
    ], 'media-2')).toEqual(named('whole.example.com'));
  });

  // Review of #1180: a link the button could not name was passed over before its picture was looked
  // at, so on a picture with a link of its own at such an address the button opened the whole
  // post's, which is not the one that picture was given, and said nothing of the picture's.
  it('keeps a picture\'s own link first, where the button will not name it too', () => {
    const items = [
      { type: 'remix_link', externalUrl: 'https://192.168.1.10/a', scope: { kind: 'media', mediaKeys: ['media-1'] } },
      { type: 'remix_link', externalUrl: 'https://whole.example.com/w', scope: { kind: 'all' } },
    ];
    // With its address, so the button can land on that link in the recipe and no other.
    expect(remixLinkOfPicture(items, 'media-1')).toEqual({ kind: 'unnamed', url: 'https://192.168.1.10/a' });
    expect(remixLinkOfPicture(items, 'media-2')).toEqual(named('whole.example.com'));
    // Of a picture's two links, the one the button names.
    expect(remixLinkOfPicture([
      ...items,
      { type: 'remix_link', externalUrl: 'https://one.example.com/a', scope: { kind: 'media', mediaKeys: ['media-1'] } },
    ], 'media-1')).toEqual(named('one.example.com'));
    // A whole post's only link at such an address is in the recipe, on every picture.
    expect(remixLinkOfPicture([{ type: 'remix_link', externalUrl: ' https://192.168.1.10/a ' }], 'media-2'))
      .toEqual({ kind: 'unnamed', url: 'https://192.168.1.10/a' });
    expect(remixLinkOfPicture([{ type: 'remix_link', externalUrl: 'https://192.168.1.10/a' }]))
      .toEqual({ kind: 'unnamed', url: 'https://192.168.1.10/a' });
  });

  // Review of #1180: the recipe's panel shows a card under its own pictures first, and an item only
  // narrows that. Read by the item's scope alone, a link with none of its own in a card for picture
  // 1 was opened on picture 2, where the panel does not show it.
  it('reads a link\'s pictures as the panel does: its card\'s first, then its own', () => {
    const inCardForOne = [{
      type: 'remix_link',
      externalUrl: 'https://one.example.com/a',
      scope: { kind: 'all' },
      cardScope: { kind: 'media', mediaKeys: ['media-1'] },
    }];
    expect(remixLinkOfPicture(inCardForOne, 'media-1')).toEqual(named('one.example.com'));
    expect(remixLinkOfPicture(inCardForOne, 'media-2')).toBeNull();
    // An item narrows its card: for picture 2 alone, in a card for pictures 1 and 2.
    const narrowed = [{
      type: 'remix_link',
      externalUrl: 'https://two.example.com/b',
      scope: { kind: 'media', mediaKeys: ['media-2'] },
      cardScope: { kind: 'media', mediaKeys: ['media-1', 'media-2'] },
    }];
    expect(remixLinkOfPicture(narrowed, 'media-2')).toEqual(named('two.example.com'));
    expect(remixLinkOfPicture(narrowed, 'media-1')).toBeNull();
    // A card and an item that name different pictures: shown under neither.
    const neither = [{
      type: 'remix_link',
      externalUrl: 'https://none.example.com/n',
      scope: { kind: 'media', mediaKeys: ['media-2'] },
      cardScope: { kind: 'media', mediaKeys: ['media-1'] },
    }];
    expect(remixLinkOfPicture(neither, 'media-1')).toBeNull();
    expect(remixLinkOfPicture(neither, 'media-2')).toBeNull();
  });

  it('is none where the recipe holds no remix link', () => {
    expect(remixLinkOfPicture(null)).toBeNull();
    expect(remixLinkOfPicture([])).toBeNull();
    expect(remixLinkOfPicture([{ type: 'external_link', externalUrl: 'https://higgsfield.ai/share/abc' }])).toBeNull();
    expect(remixLinkOfPicture([{ type: 'remix_link' }])).toBeNull();
    expect(remixLinkOfPicture([{ type: 'remix_link', externalUrl: '  ' }])).toBeNull();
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

  const perPicture = [
    { type: 'remix_link', externalUrl: 'https://one.example.com/a', scope: { kind: 'media', mediaKeys: ['media-1'] } },
    { type: 'remix_link', externalUrl: 'https://two.example.com/b', scope: { kind: 'media', mediaKeys: ['media-2'] } },
  ];

  it('opens the link of the picture in view, and is none on a picture no link is for', () => {
    const held = { ...recipe, viewerHasIt: true, items: perPicture };
    expect(platformRemixOf({ madeElsewhere: true, recipe: held, mediaKey: 'media-2' })).toMatchObject({ kind: 'open', host: 'two.example.com' });
    expect(platformRemixOf({ madeElsewhere: true, recipe: held, mediaKey: 'media-1' })).toMatchObject({ kind: 'open', host: 'one.example.com' });
    expect(platformRemixOf({ madeElsewhere: true, recipe: held, mediaKey: 'media-3' })).toBeNull();
  });

  // Review of #1180: a viewer without the recipe was offered the Remix on every picture, wherever
  // the recipe counted a remix link. On picture 3 they bought "Remix" for a link that was picture
  // 1's. Everyone is told which pictures an item is for, so the offer follows the picture: the same
  // pictures have a Remix before the recipe is had and after.
  it('is offered with the recipe only on a picture a link is for', () => {
    const preview = perPicture.map(({ type, scope }) => ({ type, scope }));
    for (const accessMode of ['free', 'paid'] as const) {
      const offered = { ...recipe, accessMode, preview, remixLinkCount: 2 };
      const kind = accessMode === 'free' ? 'free-recipe' : 'paid-recipe';
      expect(platformRemixOf({ madeElsewhere: true, recipe: offered, mediaKey: 'media-1' })).toEqual({ kind });
      expect(platformRemixOf({ madeElsewhere: true, recipe: offered, mediaKey: 'media-2' })).toEqual({ kind });
      expect(platformRemixOf({ madeElsewhere: true, recipe: offered, mediaKey: 'media-3' })).toBeNull();
      // A page that names no picture offers what the recipe holds.
      expect(platformRemixOf({ madeElsewhere: true, recipe: offered })).toEqual({ kind });
    }
    // A link for the whole post is every picture's.
    const whole = { ...recipe, preview: [{ type: 'remix_link', scope: { kind: 'all' } }] };
    expect(platformRemixOf({ madeElsewhere: true, recipe: whole, mediaKey: 'media-3' })).toEqual({ kind: 'free-recipe' });
    // Other kinds of item offer nothing, whatever the count says.
    const none = { ...recipe, preview: [{ type: 'external_link', scope: { kind: 'all' } }] };
    expect(platformRemixOf({ madeElsewhere: true, recipe: none, mediaKey: 'media-1' })).toBeNull();
  });

  // Review of #1180: the Remix was offered with the recipe wherever the recipe counted a remix link,
  // and drawn afterwards only for a link the button will name. A viewer paid for "Remix · 900
  // credits" and the Remix went: the link, at an address with a bare number or a name too long,
  // was only an item of the recipe. It leads there now.
  it('leads to the recipe where the viewer has it and its link is one the button will not name', () => {
    for (const externalUrl of ['https://192.168.1.10/x', 'https://user@higgsfield.ai/x', `https://${'a'.repeat(60)}.example.com/x`,
      'https://hіggsfield.ai/x', 'https://magicbooklet.com/showcase/abc']) {
      expect(platformRemixOf({
        madeElsewhere: true,
        recipe: { ...recipe, accessMode: 'paid', viewerHasIt: true, items: [{ type: 'remix_link', externalUrl }] },
      }), externalUrl).toEqual({ kind: 'in-recipe', url: externalUrl, version: 'current' });
    }
    // In the version the viewer took, where the recipe as it stands has none: a page then says to
    // choose that version, and names no control that is not there (fifth review of #1180).
    expect(platformRemixOf({
      madeElsewhere: true,
      recipe: { ...recipe, viewerHasIt: true, items: [{ type: 'prompt' }], takenItems: [{ type: 'remix_link', externalUrl: 'https://192.168.1.10/x' }] },
    })).toEqual({ kind: 'in-recipe', url: 'https://192.168.1.10/x', version: 'taken' });
  });

  // Third review of #1180: a viewer without the recipe is told an item's own pictures and never its
  // card's, so the Remix can be offered on a picture where the card then keeps the link away. They
  // paid on picture 3 and the Remix went. Offered means something is there once the recipe is had:
  // the button leads to the link in the recipe.
  it('leads to the recipe where the Remix was offered on a picture and the recipe gives that picture no link', () => {
    const inCardForOne = {
      type: 'remix_link',
      externalUrl: 'https://higgsfield.ai/share/abc',
      scope: { kind: 'all' },
      cardScope: { kind: 'media', mediaKeys: ['media-1'] },
    };
    // What everyone is told: the item's own scope, the whole post.
    const preview = [{ type: 'remix_link', scope: { kind: 'all' } }];
    const offered = { ...recipe, accessMode: 'paid' as const, preview };
    expect(platformRemixOf({ madeElsewhere: true, recipe: offered, mediaKey: 'media-3' })).toEqual({ kind: 'paid-recipe' });
    const had = { ...offered, viewerHasIt: true, items: [inCardForOne] };
    expect(platformRemixOf({ madeElsewhere: true, recipe: had, mediaKey: 'media-3' }))
      .toEqual({ kind: 'in-recipe', url: 'https://higgsfield.ai/share/abc', version: 'current' });
    // Its own picture still opens it.
    expect(platformRemixOf({ madeElsewhere: true, recipe: had, mediaKey: 'media-1' })).toMatchObject({ kind: 'open', host: 'higgsfield.ai' });
    // The link the picture was told of: its own before the whole post's, as everywhere else, and
    // from the version the viewer took where the recipe as it stands has none (fourth review of
    // #1180: the first link in the recipe was taken, and only the recipe as it stands was read).
    const wholePostFirst = [
      { type: 'remix_link', externalUrl: 'https://kling.ai/share/whole', scope: { kind: 'all' }, cardScope: { kind: 'media', mediaKeys: ['media-2'] } },
      { type: 'remix_link', externalUrl: 'https://higgsfield.ai/share/three', scope: { kind: 'media', mediaKeys: ['media-3'] }, cardScope: { kind: 'media', mediaKeys: ['media-1'] } },
    ];
    const told = wholePostFirst.map(({ type, scope }) => ({ type, scope }));
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...had, preview: told, items: wholePostFirst }, mediaKey: 'media-3' }))
      .toEqual({ kind: 'in-recipe', url: 'https://higgsfield.ai/share/three', version: 'current' });
    expect(platformRemixOf({
      madeElsewhere: true,
      recipe: { ...had, preview: told, items: [{ type: 'prompt' }], takenItems: wholePostFirst },
      mediaKey: 'media-3',
    })).toEqual({ kind: 'in-recipe', url: 'https://higgsfield.ai/share/three', version: 'taken' });
    // A picture it was never offered on has none, as before.
    const perPicturePreview = [{ type: 'remix_link', scope: { kind: 'media', mediaKeys: ['media-1'] } }];
    expect(platformRemixOf({
      madeElsewhere: true,
      recipe: { ...had, preview: perPicturePreview, items: [{ ...inCardForOne, scope: { kind: 'media', mediaKeys: ['media-1'] } }] },
      mediaKey: 'media-3',
    })).toBeNull();
  });

  // Review of #1180: only the recipe as it now stands was read. A buyer whose creator later took
  // the link out lost the Remix they bought, though the version they hold, which the recipe's panel
  // still shows them, has it.
  it('keeps the Remix of the version the viewer took, where the recipe has since lost its link', () => {
    const bought = { ...recipe, accessMode: 'paid' as const, viewerHasIt: true, items: [{ type: 'prompt' }], takenItems: [link] };
    expect(platformRemixOf({ madeElsewhere: true, recipe: bought })).toMatchObject({ kind: 'open', host: 'higgsfield.ai' });
    // The recipe as it stands comes first.
    expect(platformRemixOf({
      madeElsewhere: true,
      recipe: { ...bought, items: [{ type: 'remix_link', externalUrl: 'https://kling.ai/share/new' }] },
    })).toMatchObject({ kind: 'open', host: 'kling.ai' });
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...bought, takenItems: null } })).toBeNull();
  });

  it('reads the link at the press where a list knows only that the recipe is theirs', () => {
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...recipe, viewerHasIt: true } })).toEqual({ kind: 'read' });
  });

  it('comes with the recipe for a viewer without it: taken with the press when free, led to when paid', () => {
    expect(platformRemixOf({ madeElsewhere: true, recipe })).toEqual({ kind: 'free-recipe' });
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...recipe, accessMode: 'paid' } })).toEqual({ kind: 'paid-recipe' });
  });

  it('is never read from items a viewer without the recipe was somehow sent', () => {
    expect(platformRemixOf({ madeElsewhere: true, recipe: { ...recipe, items: [link], takenItems: [link] } })).toEqual({ kind: 'free-recipe' });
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

  // Review of #1209: a phone's line breaker may break after a hyphen, and the question would name
  // "my-" on one line and "remix.example.com" on the next, a site of its own to a reader.
  it('keeps an address with a hyphen in one piece in the app\'s question before it leaves', () => {
    const hyphened = { site: 'my-remix.example.com', host: 'my-remix.example.com' };
    expect(PLATFORM_REMIX_WORDS.leaveTitle(hyphened)).toBe('Remix on my-\u2060remix.example.com?');
    expect(PLATFORM_REMIX_WORDS.leaveBody(hyphened)).toBe('This opens my-\u2060remix.example.com, outside Magic Booklet.');
    expect(PLATFORM_REMIX_WORDS.leaveTitle(higgsfield)).toBe('Remix on Higgsfield?');
  });

  // Review of #1180: "Remix · Free" and "Remix · 900 credits" are a creation's words, where the one
  // press starts a remix here. On a post made elsewhere the press comes to a link out, and nothing
  // said so before the recipe was taken or paid for.
  it('says a link is what comes with the recipe, before it is taken or paid for', () => {
    expect(PLATFORM_REMIX_WORDS.withRecipe('Free')).toBe('Remix link · Free');
    expect(PLATFORM_REMIX_WORDS.withRecipe('900 credits')).toBe('Remix link · 900 credits');
    // What is spoken begins with the words on the button, so a voice command that says them finds it.
    expect(PLATFORM_REMIX_WORDS.withFreeRecipeSpoken('Night street'))
      .toBe('Remix link · Free. Gets the free recipe of Night street, which holds a link to remix it on another site');
    expect(PLATFORM_REMIX_WORDS.withPaidRecipeSpoken('Night street', '900 credits'))
      .toBe('Remix link · 900 credits. Goes to the recipe of Night street, which holds a link to remix it on another site');
  });

  it('says what a press that took the free recipe did, in words that do not change with the picture', () => {
    expect(PLATFORM_REMIX_WORDS.recipeTaken).toBe('The recipe is yours.');
    expect(PLATFORM_REMIX_WORDS.recipeTakenUnread).toBe('The recipe is yours, but it could not be opened here. Try again.');
    // Held for a moment by every state of the button: what it says while a read is out.
    expect(PLATFORM_REMIX_WORDS.held).toBe('Remix');
    // Said while the recipe is being taken: a spinner alone tells a screen reader nothing.
    expect(PLATFORM_REMIX_WORDS.takingRecipe).toBe('Getting the recipe…');
    // A claim that never answered may have landed: never "failed" for a recipe that may be theirs.
    expect(PLATFORM_REMIX_WORDS.recipeTakeUnconfirmed).toBe('Could not confirm the recipe was taken. Try again.');
    // Where the link is, when the recipe has not drawn it: by the one control that shows it.
    expect(PLATFORM_REMIX_WORDS.linkNotShown('All items')).toBe('The remix link is in the recipe: choose “All items” to see it.');
    // The button's words begin the same way whatever the site, and the site is drawn as one unit after them.
    expect(PLATFORM_REMIX_WORDS.on({ site: 'Higgsfield' })).toBe(`${PLATFORM_REMIX_WORDS.onPrefix}Higgsfield`);
    // An action, where "Remix link in the recipe" read as a note.
    expect(PLATFORM_REMIX_WORDS.inRecipe).toBe('Go to remix link');
  });

  it('gives every state of the button its words, for a page that holds one width for them all', () => {
    expect(platformRemixLabel({ kind: 'open', url: 'https://higgsfield.ai/x', platform: 'higgsfield', ...higgsfield })).toBe('Remix on Higgsfield');
    expect(platformRemixLabel({ kind: 'in-recipe', url: 'https://192.168.1.10/a', version: 'current' })).toBe('Go to remix link');
    expect(platformRemixLabel({ kind: 'free-recipe' }, 'Free')).toBe('Remix link · Free');
    expect(platformRemixLabel({ kind: 'paid-recipe' }, '900 credits')).toBe('Remix link · 900 credits');
    expect(platformRemixLabel({ kind: 'read' })).toBeNull();
    expect(platformRemixLabel(null)).toBeNull();
  });
});
