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

type ImportReader = (file: string) => Imports;

const parsed = new Map<string, Imports>();

/** A file's imports by kind, read once. A type-only import is erased by the compiler and reaches no bundle. */
function importsOf(file: string): Imports {
  const known = parsed.get(file);
  if (known) return known;
  const found = parseImports(file);
  parsed.set(file, found);
  return found;
}

function parseImports(file: string): Imports {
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
/** The studio's one file that imports the encoder and muxer. The video editor has one of its own (video-edit-lazy-boundary.test.ts). */
const EXPORTER = 'lib/layout-export.ts';
const EDITOR_MEDIA = 'lib/video-edit-media.ts';
/** And two of the server's, which read a film's files: as it is asked for, and where it is made. No page can hold them: they are `server-only`. */
const EDITOR_FILM_READERS = ['lib/video-edit-film-files.ts', 'lib/video-edit-film-sources.ts'];

const isStudioFile = (file: string): boolean =>
  relative(file).startsWith('app/create-layout/') || /^lib\/(use-)?layout-/.test(relative(file)) || isHeavyFile(file);

/**
 * What no file outside the studio may reach, by itself: three.js (or the encoder), written as a
 * static or a dynamic import; the vendored viewport; a file of the studio's page; the test handle.
 */
function heavyInItself(file: string, read: ImportReader): string | null {
  const name = relative(file);
  // The video editor's own doors to the encoder, which its own test holds.
  if (name === EDITOR_MEDIA || EDITOR_FILM_READERS.includes(name)) return null;
  const imports = read(file);
  const heavyPackage = [...imports.runtime, ...imports.dynamic].find(HEAVY_PACKAGE);
  if (heavyPackage) return `${name} -> ${heavyPackage}`;
  if (name.startsWith('vendor/blockout/viewport/') || name.startsWith('app/create-layout/') || name === 'lib/layout-studio-test-handle.ts') return name;
  return null;
}

/**
 * Every way a file outside the studio pulls the studio or three.js into a bundle, each as the
 * chain of imports that does it. A static import is followed through every file it reaches, since
 * all of that lands in the importer's own chunk; a dynamic import of anything that reaches the
 * studio is a second door to it, and is refused too. `read` is how a file's imports are read, so a
 * test can ask what the check would say of an import nobody has written.
 */
function boundaryOffenders(files: string[], read: ImportReader = importsOf): string[] {
  const local = (file: string, specifiers: string[]): string[] =>
    specifiers.map((specifier) => resolveLocal(specifier, file)).filter((target): target is string => target !== null);

  // The chain from a file to the heavy thing it reaches, for every file that reaches one: first
  // the files heavy in themselves, then, until nothing is added, every file that statically
  // imports one already found (walking the imports backwards, so a cycle cannot hide anything).
  const chain = new Map<string, string>();
  const importers = new Map<string, string[]>();
  for (const file of files) {
    const itself = heavyInItself(file, read);
    if (itself) chain.set(file, itself);
    for (const target of local(file, read(file).runtime)) importers.set(target, [...(importers.get(target) ?? []), file]);
  }
  const queue = [...chain.keys()];
  while (queue.length > 0) {
    const reached = queue.pop()!;
    for (const importer of importers.get(reached) ?? []) {
      if (chain.has(importer)) continue;
      chain.set(importer, `${relative(importer)} -> ${chain.get(reached)}`);
      queue.push(importer);
    }
  }

  const offenders: string[] = [];
  for (const file of files) {
    if (isStudioFile(file)) continue;
    const reached = chain.get(file);
    if (reached) offenders.push(reached);
    for (const target of local(file, read(file).dynamic)) {
      const lazily = chain.get(target);
      if (lazily) offenders.push(`${relative(file)} -> import() -> ${lazily}`);
    }
  }
  return offenders.sort();
}

// The files that may import three.js or the viewport at run time. Each is reachable only through
// the studio's dynamic import, which the tests below hold.
// Two are the server's: a layout's picture is drawn there from the same models (layout-pictures).
const MAY_IMPORT_THREE = new Set([
  'app/create-layout/LayoutViewport.tsx',
  'lib/layout-effects-picture.ts',
  'lib/layout-effects-view.ts',
  'lib/layout-light-view.ts',
  'lib/layout-picture-raster.ts',
  'lib/layout-picture-stage.ts',
  'lib/layout-pictures.ts',
  // The sculpted head of a stand-in with a face, which only the viewport's builders import.
  'lib/layout-face-head.ts',
  'lib/layout-view-looks.ts',
  'lib/layout-view-stills.ts',
  'vendor/blockout/viewport/SceneManager.ts',
  'vendor/blockout/viewport/builders.ts',
]);

/**
 * The ways into the drawing code from outside the studio, all the server's own. The agents' MCP
 * server loads it when a picture is asked for, and when it works out how long a clip takes to draw;
 * and the route that draws a clip has it from the start. No page can hold any of them: a route
 * handler is in no page's bundle, and what loads them is `server-only` or needs Node to load at all.
 */
const PICTURES = 'lib/layout-pictures.ts';
const CLIP_MAKER = 'lib/layout-clip-make.ts';
const SERVER_DOORS = [
  `app/api/cron/layout-export-draw/route.ts -> lib/layout-export-draw-route-adapter-service.ts -> lib/layout-export-draw-service.ts -> ${CLIP_MAKER} -> lib/layout-clip-render.ts -> lib/layout-picture-stage.ts -> three`,
  'lib/mcp-server-service.ts -> import() -> lib/layout-clip-render.ts -> lib/layout-picture-stage.ts -> three',
  `lib/mcp-server-service.ts -> import() -> ${PICTURES} -> three`,
];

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

  it('lets only the studio import three.js, written as a static import or as import()', () => {
    const importers = sourcesUnder(SRC)
      .filter((file) => [...importsOf(file).runtime, ...importsOf(file).dynamic].some(isThree))
      .map(relative)
      .sort();
    expect(importers).toEqual([...MAY_IMPORT_THREE].filter((file) => file !== 'app/create-layout/LayoutViewport.tsx').sort());
  });

  it('keeps the encoder in a chunk of its own, fetched when a clip is made', () => {
    // One file of the studio's imports Mediabunny, and nothing imports that file but through `import()`.
    const importers = sourcesUnder(SRC)
      .filter((file) => importsOf(file).runtime.includes('mediabunny'))
      .map(relative);
    expect(importers).toEqual([EXPORTER, ...EDITOR_FILM_READERS, EDITOR_MEDIA]);
    for (const file of EDITOR_FILM_READERS) expect(importsOf(path.join(SRC, file)).runtime, file).toContain('server-only');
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

  it('lets nothing outside the studio pull the viewport, three.js or the studio into its bundle', () => {
    // But for the server's own doors.
    expect(boundaryOffenders(sourcesUnder(SRC))).toEqual(SERVER_DOORS);
    for (const file of [PICTURES, CLIP_MAKER]) expect(importsOf(path.join(SRC, file)).runtime, file).toContain('server-only');
    expect(importsOf(path.join(SRC, 'lib/mcp-server-service.ts')).runtime).toContain('node:crypto');
    expect(importsOf(path.join(SRC, 'lib/mcp-server-service.ts')).runtime).not.toContain('@/lib/layout-pictures');
  });

  it('has two files that load the drawing code, counting the studio\'s own: for a picture, and for who a report says is hidden', () => {
    // The check above passes over the studio's files, and some of them the chat's route loads.
    const doors = (read: ImportReader = importsOf): string[] =>
      sourcesUnder(SRC)
        .filter((file) => read(file).dynamic.some((specifier) => {
          const target = resolveLocal(specifier, file);
          return target !== null && /^lib\/layout-(picture|clip|hidden)/u.test(relative(target));
        }))
        .map(relative);
    expect(doors()).toEqual(['lib/layout-agent-view.ts', 'lib/mcp-server-service.ts']);
    const second = 'lib/layout-agent-service.ts';
    expect(doors((asked) => {
      const real = importsOf(asked);
      return relative(asked) === second ? { ...real, dynamic: [...real.dynamic, '@/lib/layout-pictures'] } : real;
    })).toContain(second);
  });

  it('would catch each way in: a direct import, one through other files, and a dynamic one', () => {
    const all = sourcesUnder(SRC);
    const page = 'app/create-video/CreateVideoClient.tsx';
    /** The tree as it is, with one import added to one file. */
    const withImport =
      (file: string, kind: 'runtime' | 'dynamic', specifier: string): ImportReader =>
      (asked) => {
        const real = importsOf(asked);
        return relative(asked) === file ? { ...real, [kind]: [...real[kind], specifier] } : real;
      };
    expect(all.map(relative)).toContain(page);

    /** The file itself is named with the chain, and so is everything that imports it, and nothing else. */
    const caught = (kind: 'runtime' | 'dynamic', specifier: string, chain: string): void => {
      const offenders = boundaryOffenders(all, withImport(page, kind, specifier));
      expect(offenders, specifier).toContain(chain);
      expect(offenders.filter((offender) => !offender.endsWith(chain) && !SERVER_DOORS.includes(offender)), specifier).toEqual([]);
    };

    // The studio's page component, for one function it exports.
    caught('runtime', '@/app/create-layout/LayoutStudioClient', `${page} -> app/create-layout/LayoutStudioClient.tsx`);
    // A panel of the studio's, which brings the rest with it.
    caught('runtime', '@/app/create-layout/LayoutTimeline', `${page} -> app/create-layout/LayoutTimeline.tsx`);
    // A file of the studio's in src/lib that draws with three.js.
    caught('runtime', '@/lib/layout-view-stills', `${page} -> lib/layout-view-stills.ts -> three`);
    // three.js itself, statically and lazily: a lazy chunk of another page is still that page's.
    caught('runtime', 'three', `${page} -> three`);
    caught('dynamic', 'three', `${page} -> three`);
    caught('dynamic', 'three/examples/jsm/controls/OrbitControls.js', `${page} -> three/examples/jsm/controls/OrbitControls.js`);
    // The studio opened by a second lazy import, from another page.
    caught('dynamic', '@/app/create-layout/LayoutStudioClient', `${page} -> import() -> app/create-layout/LayoutStudioClient.tsx`);

    // Through a file every page imports: each page that reaches it is named, with the chain.
    const shared = 'components/DesignSystem.tsx';
    const through = boundaryOffenders(all, withImport(shared, 'runtime', '@/vendor/blockout/viewport/SceneManager'));
    expect(through).toContain(`${shared} -> vendor/blockout/viewport/SceneManager.ts -> three`);
    expect(through.some((offender) => offender.startsWith(`${page} -> `) && offender.endsWith(`${shared} -> vendor/blockout/viewport/SceneManager.ts -> three`))).toBe(true);
    expect(through.length).toBeGreaterThan(20);

    // And a light file of the studio's is nobody's offence: the words, the store's types.
    expect(boundaryOffenders(all, withImport(page, 'runtime', '@/lib/layout-studio-words'))).toEqual(SERVER_DOORS);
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
    expect(importers).toEqual(['app/create-layout/LayoutViewport.tsx', 'lib/layout-picture-stage.ts']);
  });
});
