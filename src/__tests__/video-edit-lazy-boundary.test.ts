// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// The video editor's player, row and panels, and the encoder that writes its films, are code no
// other page uses. The editor rides in one chunk that only /create-edit fetches, and only once an
// edit is opened (EditEntry.tsx); the encoder (Mediabunny) rides in a second, behind
// lib/video-edit-media.ts. This holds both in source.
const SRC = path.join(process.cwd(), 'src');
const EDITOR = path.join(SRC, 'app/create-edit');
const ENTRY = path.join(EDITOR, 'EditEntry.tsx');
const MEDIA = 'lib/video-edit-media.ts';

const relative = (file: string): string => path.relative(SRC, file).split(path.sep).join('/');

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sourcesUnder(full);
    return /\.(ts|tsx)$/u.test(name) && !name.endsWith('.d.ts') ? [full] : [];
  });
}

function resolveLocal(specifier: string, importer: string): string | null {
  const base = specifier.startsWith('@/') ? path.join(SRC, specifier.slice(2)) : specifier.startsWith('.') ? path.resolve(path.dirname(importer), specifier) : null;
  if (!base) return null;
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => `${base}${end}`).find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null;
}

const read = new Map<string, { runtime: string[]; dynamic: string[] }>();

/** What a file imports as it runs, and through `import()`. A type-only import reaches no bundle. */
function importsOf(file: string): { runtime: string[]; dynamic: string[] } {
  const known = read.get(file);
  if (known) return known;
  const found = { runtime: [] as string[], dynamic: [] as string[] };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const clause = node.importClause;
      const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : null;
      const erased = clause?.isTypeOnly === true || (clause !== undefined && !clause.name && named !== null && named.length > 0 && named.every((element) => element.isTypeOnly));
      if (!erased) found.runtime.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      if (!node.isTypeOnly) found.runtime.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0];
      found.dynamic.push(argument && ts.isStringLiteralLike(argument) ? argument.text : '<not a string literal>');
    }
    node.forEachChild(visit);
  };
  visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ESNext, true));
  read.set(file, found);
  return found;
}

/** Every file, and every package, that `roots` pull into a bundle with them. */
function closureOf(roots: string[]): { files: string[]; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const specifier of importsOf(file).runtime) {
      const local = resolveLocal(specifier, file);
      if (local) queue.push(local);
      else packages.add(specifier);
    }
  }
  return { files: [...files].map(relative), packages };
}

/** The parts of the editor its first page, and every other page of the site, may hold: its address, its words, the row of a list. */
const LIGHT = new Set(['lib/video-edit-address.ts', 'lib/video-edit-doc.ts', 'lib/video-edit-words.ts']);
const isEditorCode = (name: string): boolean => (name.startsWith('app/create-edit/') || /^lib\/(use-)?video-edit(s|-|\.)/u.test(name)) && !LIGHT.has(name);

describe("the video editor's lazy boundary", () => {
  const first = closureOf([path.join(EDITOR, 'page.tsx'), path.join(EDITOR, 'layout.tsx'), ENTRY]);

  it('loads the editor through one dynamic import, client-only', () => {
    const entry = readFileSync(ENTRY, 'utf8');
    expect(entry.startsWith("'use client';")).toBe(true);
    expect(importsOf(ENTRY).dynamic).toEqual(['./EditEditor']);
    expect(entry).toMatch(/dynamic\(\(\) => import\('\.\/EditEditor'\), \{ ssr: false,/u);
  });

  it('draws the list without the player, the painter or the panels', () => {
    expect(first.files).toContain('app/create-edit/EditList.tsx');
    for (const heavy of ['app/create-edit/EditEditor.tsx', 'app/create-edit/EditRow.tsx', 'app/create-edit/EditPanel.tsx', 'lib/video-edit-player.ts', 'lib/video-edit-paint.ts', 'lib/video-edit-room.ts', 'lib/video-edit-filming.ts', MEDIA]) {
      expect(first.files, heavy).not.toContain(heavy);
    }
    expect(first.packages).not.toContain('mediabunny');
  });

  it('does reach them through the editor, so the check above could fail', () => {
    const editor = closureOf([path.join(EDITOR, 'EditEditor.tsx')]);
    for (const heavy of ['app/create-edit/EditRow.tsx', 'lib/video-edit-player.ts', 'lib/video-edit-paint.ts', 'lib/video-edit-room.ts']) expect(editor.files, heavy).toContain(heavy);
  });

  it('keeps the encoder in a chunk of its own, fetched when a film is opened or written', () => {
    const importers = sourcesUnder(SRC).filter((file) => importsOf(file).runtime.some((specifier) => resolveLocal(specifier, file) === path.join(SRC, MEDIA)));
    expect(importers.map(relative)).toEqual([]);
    const lazily = sourcesUnder(SRC).filter((file) => importsOf(file).dynamic.some((specifier) => resolveLocal(specifier, file) === path.join(SRC, MEDIA)));
    expect(lazily.length).toBeGreaterThan(0);
    expect(lazily.map(relative).every(isEditorCode)).toBe(true);
    expect(closureOf([path.join(EDITOR, 'EditEditor.tsx')]).packages).not.toContain('mediabunny');
    expect(importsOf(path.join(SRC, MEDIA)).runtime).toContain('mediabunny');
    // And two of the server's, which read a film's files: no page can hold them.
    const readers = ['lib/video-edit-film-files.ts', 'lib/video-edit-film-sources.ts'];
    const users = sourcesUnder(SRC).filter((file) => [...importsOf(file).runtime, ...importsOf(file).dynamic].includes('mediabunny'));
    expect(users.map(relative).sort()).toEqual([...readers, MEDIA]);
    for (const file of readers) expect(importsOf(path.join(SRC, file)).runtime, file).toContain('server-only');
  });

  it('has its films made on the server by files no page can hold, and only the film’s own route loads the canvas', () => {
    const makers = sourcesUnder(SRC).filter((file) => /^lib\/video-edit-film-(files|make|pieces|storage|request-service|run-service|route-adapter-service)\.ts$/u.test(relative(file)));
    expect(makers).toHaveLength(7);
    for (const file of makers) expect(importsOf(file).runtime, relative(file)).toContain('server-only');
    const CANVAS = '@napi-rs/canvas';
    expect(closureOf([path.join(SRC, 'app/api/cron/video-edit-film/route.ts')]).packages).toContain(CANVAS);
    // Some 30 MB, and slow to load: the agents' server asks for films and draws none.
    for (const root of ['app/api/mcp/route.ts', 'app/api/mcp/posts/route.ts']) expect(closureOf([path.join(SRC, root)]).packages, root).not.toContain(CANVAS);
    expect(closureOf([path.join(SRC, 'app/api/mcp/route.ts')]).files).toContain('lib/video-edit-film-request-service.ts');
  });

  it('lets no other page pull the editor into its bundle', () => {
    // The agents' tools run on the server alone, and change an edit by the editor's own operations.
    const SERVER = /^(app\/api\/|lib\/(video-edits|video-edit-service|video-edit-route-adapter-service|mcp-edit-tools|mcp-server-service)\.ts$)/u;
    const offenders = sourcesUnder(SRC).flatMap((file) => {
      const name = relative(file);
      if (isEditorCode(name) || SERVER.test(name)) return [];
      const { runtime, dynamic } = importsOf(file);
      return [...runtime, ...dynamic]
        .map((specifier) => resolveLocal(specifier, file))
        .filter((target): target is string => target !== null)
        .map(relative)
        .filter((target) => isEditorCode(target) && !SERVER.test(target))
        .map((target) => `${name} -> ${target}`);
    });
    expect(offenders).toEqual([]);
  });
});
