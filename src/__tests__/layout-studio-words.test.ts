// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { LAYOUT_STUDIO_NAME, LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

const SRC = path.join(process.cwd(), 'src');
const WORDS = 'lib/layout-studio-words.ts';

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourcesUnder(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}
const relative = (file: string): string => path.relative(SRC, file).split(path.sep).join('/');

/** Every piece of text a file could show: string and template literals, and JSX text. Not comments. */
function shownText(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      found.push(node.text);
    } else if (ts.isJsxText(node)) found.push(node.text);
    node.forEachChild(visit);
  };
  visit(source);
  return found;
}

describe("Layout Studio's words", () => {
  it('credits the engine as its licence asks, in Help', () => {
    // NOTICE in src/vendor/blockout asks for this credit on an about or credits surface.
    expect(LAYOUT_STUDIO_WORDS.help.credit).toContain('Blockout by Sam Wasserman (wassermanproductions.com)');
    expect(LAYOUT_STUDIO_WORDS.help.credit).toContain('Apache License 2.0');
  });

  it("shows the engine's name nowhere else a creator could read it", () => {
    // Its author's name for his work is not ours to use in the interface: the credit is the one place.
    const places = [path.join(SRC, 'app'), path.join(SRC, 'components'), path.join(SRC, 'lib')]
      .flatMap(sourcesUnder)
      .filter((file) => relative(file) !== WORDS)
      .filter((file) => shownText(file).some((text) => /blockout/i.test(text) && !/vendor\/blockout/.test(text)))
      .map(relative);
    expect(places).toEqual([]);
    const inWords = Object.entries(LAYOUT_STUDIO_WORDS).filter(([, value]) => /blockout/i.test(JSON.stringify(value)));
    expect(inWords.map(([key]) => key)).toEqual(['help']);
  });

  it('calls the page Layout Studio', () => {
    expect(LAYOUT_STUDIO_NAME).toBe('Layout Studio');
    expect(LAYOUT_STUDIO_WORDS.pageTitle).toBe('Layout Studio');
    expect(LAYOUT_STUDIO_WORDS.help.title).toBe('Layout Studio');
  });

  it('holds the three messages approved on 2026-12-20, word for word', () => {
    expect(LAYOUT_STUDIO_WORDS.noEncoder).toEqual({
      title: "This browser can't make the clip",
      body: 'Open Layout Studio in Chrome or Edge on a computer.',
    });
    expect(LAYOUT_STUDIO_WORDS.smallScreen).toEqual({
      title: 'Layout Studio needs a larger screen',
      body: 'Open it on a laptop or desktop.',
    });
    expect(LAYOUT_STUDIO_WORDS.changedElsewhere).toEqual({
      title: 'This layout was changed somewhere else.',
      loadNewer: 'Load the newer version',
      keepMine: 'Keep mine as a copy',
    });
  });

  it("keeps the studio's own files free of sentences: their words come from this module", () => {
    // A studio component's JSX text is whitespace only. (A string in an attribute is a class name,
    // a role or an id; a sentence there would show up in review.)
    const studio = sourcesUnder(path.join(SRC, 'app/create-layout'));
    const withText = studio
      .filter((file) => {
        const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX);
        let found = false;
        const visit = (node: ts.Node): void => {
          if (ts.isJsxText(node) && node.text.trim() !== '') found = true;
          node.forEachChild(visit);
        };
        visit(source);
        return found;
      })
      .map(relative);
    expect(withText).toEqual([]);
    expect(studio.length).toBeGreaterThan(8);
  });
});
