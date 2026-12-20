// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Layout Studio is about 250 KB of gzipped JavaScript that no other page uses: three.js, the
// vendored viewport and the layout engine with its motion library. It is all behind one
// `next/dynamic` call in LayoutStudioEntry.tsx, so it rides in a chunk only /create-layout fetches,
// after the page has drawn. This holds the boundary in source: what the page reaches without that
// call must hold none of it, and nothing outside the studio may import the heavy parts at all.
// (tests/e2e/layout-studio.spec.ts checks the same thing in a browser: the video creator fetches no
// script of the studio.)
const SRC = path.join(process.cwd(), 'src');
const STUDIO = path.join(SRC, 'app/create-layout');
const ENTRY = path.join(STUDIO, 'LayoutStudioEntry.tsx');
const EXTENSIONS = ['', '.ts', '.tsx'];

const relative = (file: string): string => path.relative(SRC, file).split(path.sep).join('/');

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sourcesUnder(full);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts') ? [full] : [];
  });
}

function resolveLocal(specifier: string, importer: string): string | null {
  const base = specifier.startsWith('@/')
    ? path.join(SRC, specifier.slice(2))
    : specifier.startsWith('.')
      ? path.resolve(path.dirname(importer), specifier)
      : null;
  if (!base) return null;
  for (const extension of EXTENSIONS) {
    const candidate = `${base}${extension}`;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  for (const extension of EXTENSIONS.slice(1)) {
    const candidate = path.join(base, `index${extension}`);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

type Imports = { runtime: string[]; typeOnly: string[]; dynamic: string[] };

/** A file's imports by kind. A type-only import is erased by the compiler and reaches no bundle. */
function importsOf(file: string): Imports {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ESNext, true);
  const found: Imports = { runtime: [], typeOnly: [], dynamic: [] };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const clause = node.importClause;
      const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : null;
      const erased =
        clause?.isTypeOnly === true ||
        (clause !== undefined && !clause.name && named !== null && named.length > 0 && named.every((element) => element.isTypeOnly));
      (erased ? found.typeOnly : found.runtime).push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      (node.isTypeOnly ? found.typeOnly : found.runtime).push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0];
      found.dynamic.push(argument && ts.isStringLiteralLike(argument) ? argument.text : '<not a string literal>');
    }
    node.forEachChild(visit);
  };
  visit(source);
  return found;
}

/** Everything `roots` pull into a bundle with them: their runtime imports, and those files' own. */
function staticClosure(roots: string[]): { files: Set<string>; packages: Set<string> } {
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
      else if (!specifier.startsWith('.') && !specifier.startsWith('@/')) packages.add(specifier);
    }
  }
  return { files, packages };
}

const isThree = (specifier: string): boolean => specifier === 'three' || specifier.startsWith('three/');
const HEAVY_PACKAGE = (specifier: string): boolean => isThree(specifier) || specifier === 'mediabunny';
const isHeavyFile = (file: string): boolean => relative(file).startsWith('vendor/blockout/');
/** The one file that imports the encoder and muxer. */
const EXPORTER = 'lib/layout-export.ts';

// The files that may import three.js or the viewport at run time. Each is reachable only through
// the studio's dynamic import, which the tests below hold.
const MAY_IMPORT_THREE = new Set([
  'app/create-layout/LayoutViewport.tsx',
  'lib/layout-view-looks.ts',
  'lib/layout-view-stills.ts',
  'vendor/blockout/viewport/SceneManager.ts',
  'vendor/blockout/viewport/builders.ts',
]);

describe("the layout studio's lazy boundary", () => {
  const beforeTheBoundary = staticClosure([
    path.join(STUDIO, 'page.tsx'),
    path.join(STUDIO, 'layout.tsx'),
    ENTRY,
  ]);

  it('loads the studio through one dynamic import, client-only', () => {
    const entry = readFileSync(ENTRY, 'utf8');
    expect(entry.startsWith("'use client';")).toBe(true);
    expect(importsOf(ENTRY).dynamic).toEqual(['./LayoutStudioClient']);
    // `ssr: false` is allowed only in a Client Component, and the import() has to be written inside
    // the dynamic() call for Next to split it (node_modules/next/dist/docs, lazy-loading).
    expect(entry).toMatch(/dynamic\(\(\) => import\('\.\/LayoutStudioClient'\), \{\s*ssr: false,/);
  });

  it('keeps three.js, the viewport and the engine out of what the page loads first', () => {
    expect([...beforeTheBoundary.packages].filter(HEAVY_PACKAGE)).toEqual([]);
    expect([...beforeTheBoundary.files].filter(isHeavyFile).map(relative)).toEqual([]);
    const names = [...beforeTheBoundary.files].map(relative);
    expect(names).not.toContain('app/create-layout/LayoutStudioClient.tsx');
    expect(names.filter((name) => /^lib\/layout-(view|studio-(store|sample-scene|test-handle))/.test(name))).toEqual([]);
    // The detector reads the graph: it does find what the entry does import.
    expect(names).toContain('app/create-layout/LayoutStudioPlaceholder.tsx');
    expect(names).toContain('lib/layout-studio-words.ts');
    expect(beforeTheBoundary.packages).toContain('next/dynamic');
  });

  it('draws the list of layouts without the studio: the list is in the page, the engine is not', () => {
    // The list is what the page shows first, so it is imported outright, and with it comes only
    // what a list needs. The engine's documents, operations and limits stay behind the boundary:
    // the one rule the list shares with them (a name) it restates (layout-list.test.ts).
    const names = [...beforeTheBoundary.files].map(relative);
    expect(names).toContain('app/create-layout/LayoutList.tsx');
    expect(names).toContain('lib/layout-list.ts');
    expect(names).toContain('lib/layout-list-client.ts');
    expect(names.filter((name) => /^lib\/layout-(doc|ops|op-schemas|projects|export|deliver)/.test(name))).toEqual([]);
    expect(names.filter((name) => /^lib\/layout-studio-(api|controller|save-coordinator|deliver|history)/.test(name))).toEqual([]);
    const list = staticClosure([path.join(STUDIO, 'LayoutList.tsx')]);
    expect([...list.files].filter(isHeavyFile).map(relative)).toEqual([]);
    expect([...list.packages].filter(HEAVY_PACKAGE)).toEqual([]);
  });

  it('does reach three.js and the viewport through the studio, so the check above could fail', () => {
    const studio = staticClosure([path.join(STUDIO, 'LayoutStudioClient.tsx')]);
    expect([...studio.packages].some(isThree)).toBe(true);
    expect([...studio.files].map(relative)).toContain('vendor/blockout/viewport/SceneManager.ts');
    expect([...studio.files].map(relative)).toContain('vendor/blockout/engine/evaluate.ts');
  });

  it('lets only the studio import three.js', () => {
    const importers = sourcesUnder(SRC)
      .filter((file) => importsOf(file).runtime.some(isThree))
      .map(relative)
      .sort();
    expect(importers).toEqual([...MAY_IMPORT_THREE].filter((file) => file !== 'app/create-layout/LayoutViewport.tsx').sort());
  });

  it('keeps the encoder in a chunk of its own, fetched when a clip is made', () => {
    // One file imports Mediabunny, and nothing imports that file but through `import()`.
    const importers = sourcesUnder(SRC)
      .filter((file) => importsOf(file).runtime.includes('mediabunny'))
      .map(relative);
    expect(importers).toEqual([EXPORTER]);
    const staticImporters = sourcesUnder(SRC)
      .filter((file) => importsOf(file).runtime.some((specifier) => resolveLocal(specifier, file) !== null && relative(resolveLocal(specifier, file)!) === EXPORTER))
      .map(relative);
    expect(staticImporters).toEqual([]);
    expect(importsOf(path.join(SRC, 'lib/layout-studio-deliver.ts')).dynamic).toContain('./layout-export');

    const studio = staticClosure([path.join(STUDIO, 'LayoutStudioClient.tsx')]);
    expect(studio.packages).not.toContain('mediabunny');
    expect([...studio.files].map(relative)).not.toContain(EXPORTER);
    // The exporter itself draws nothing: its frames come from the view, so three.js is not in its chunk.
    expect([...staticClosure([path.join(SRC, EXPORTER)]).packages].some(isThree)).toBe(false);
  });

  it('fetches Deliver\'s panel, which reads the model catalog, when Deliver is opened', () => {
    const entry = path.join(STUDIO, 'LayoutDeliverEntry.tsx');
    expect(importsOf(entry).dynamic).toEqual(['./LayoutDeliverPanel']);
    expect(readFileSync(entry, 'utf8')).toMatch(/dynamic\(\(\) => import\('\.\/LayoutDeliverPanel'\), \{ ssr: false,/);
    const studio = [...staticClosure([path.join(STUDIO, 'LayoutStudioClient.tsx')]).files].map(relative);
    expect(studio).not.toContain('app/create-layout/LayoutDeliverPanel.tsx');
    expect(studio).not.toContain('lib/client-generation-models.ts');
    expect(studio).not.toContain('lib/generation-model-client.ts');
    // And the panel does bring them, so the lines above could fail.
    const panel = [...staticClosure([path.join(STUDIO, 'LayoutDeliverPanel.tsx')]).files].map(relative);
    expect(panel).toContain('lib/generation-model-client.ts');
  });

  it('lets nothing outside the studio pull the viewport or the studio into its bundle', () => {
    const studioFiles = (file: string): boolean =>
      relative(file).startsWith('app/create-layout/') || /^lib\/(use-)?layout-/.test(relative(file)) || isHeavyFile(file);
    const heavyTargets = (file: string, specifiers: string[]): string[] =>
      specifiers
        .map((specifier) => resolveLocal(specifier, file))
        .filter((target): target is string => target !== null)
        .map(relative)
        .filter(
          (target) =>
            target.startsWith('vendor/blockout/viewport/') ||
            MAY_IMPORT_THREE.has(target) ||
            target === EXPORTER ||
            target === 'lib/layout-studio-test-handle.ts',
        );
    const offenders: string[] = [];
    for (const file of sourcesUnder(SRC)) {
      if (studioFiles(file)) continue;
      const imports = importsOf(file);
      for (const target of heavyTargets(file, [...imports.runtime, ...imports.dynamic])) offenders.push(`${relative(file)} -> ${target}`);
    }
    expect(offenders).toEqual([]);
  });

  it('imports the viewport at run time only where the list says', () => {
    const importers = sourcesUnder(SRC)
      .filter((file) => !isHeavyFile(file))
      .filter((file) =>
        importsOf(file)
          .runtime.map((specifier) => resolveLocal(specifier, file))
          .some((target) => target !== null && relative(target).startsWith('vendor/blockout/viewport/')),
      )
      .map(relative);
    expect(importers).toEqual(['app/create-layout/LayoutViewport.tsx']);
  });
});
