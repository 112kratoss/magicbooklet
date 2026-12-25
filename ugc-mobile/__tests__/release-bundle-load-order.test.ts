import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { expect, it } from 'vitest';

// Store build 0.2.4 (89) crashed on every Android launch (2026-12-26): "Tried to
// access a non-existent registry". react-native-gesture-handler's Android root
// view needs the library's native module to exist before the first screen is
// drawn, and nothing asks for it by name: it used to load because a file that
// startup runs has a default import of it. @expo/metro-config 58.0.29 defers
// default imports to their first use wherever inline requires are on
// (metro.config.js turns them on), so the module was never loaded. A dev client
// does not defer imports, so only a release bundle shows it.
//
// This loads the real library through the project's own release transform, as an
// Android bundle would. If it fails after an Expo update, that update is not safe
// to ship until something in app/_layout.tsx loads the module at launch, and a
// release build has been opened on a phone.

const mobileRoot = path.resolve(__dirname, '..');
const requireFromMobile = createRequire(path.join(mobileRoot, 'package.json'));
const library = path.join(mobileRoot, 'node_modules', 'react-native-gesture-handler', 'src');

type TransformResult = {
  dependencies: { name: string }[];
  output: { data: { code: string } }[];
};
type LoadedFile = { code: string; dependencies: string[] };

function resolveInLibrary(from: string, request: string): string | null {
  if (!request.startsWith('.')) return null;
  const base = path.resolve(path.dirname(from), request);
  for (const stem of [base, path.join(base, 'index')]) {
    for (const extension of ['.android.tsx', '.android.ts', '.native.tsx', '.native.ts', '.tsx', '.ts']) {
      if (existsSync(stem + extension)) return stem + extension;
    }
  }
  throw new Error(`${request} from ${path.relative(library, from)} was not found`);
}

async function transformLibrary(entry: string) {
  const config = requireFromMobile('./metro.config.js') as {
    transformer: { getTransformOptions: (...args: unknown[]) => Promise<{ transform: Record<string, unknown> }> };
    transformerPath: string;
  };
  const worker = requireFromMobile(config.transformerPath) as {
    transform: (...args: unknown[]) => Promise<TransformResult>;
  };
  const { transform } = await config.transformer.getTransformOptions(
    [],
    { dev: false, hot: false, minify: false, platform: 'android', type: 'module' },
    async () => [],
  );
  expect(transform.inlineRequires, 'metro.config.js defers imports').toBeTruthy();

  const files = new Map<string, LoadedFile>();
  let queue = [entry];
  while (queue.length > 0) {
    const batch = queue;
    queue = [];
    await Promise.all(batch.map(async (file) => {
      files.set(file, { code: '', dependencies: [] });
      const result = await worker.transform(
        config.transformer,
        mobileRoot,
        path.relative(mobileRoot, file),
        readFileSync(file),
        {
          ...transform,
          customTransformOptions: { engine: 'hermes' },
          dev: false,
          hot: false,
          inlineRequires: true,
          minify: false,
          platform: 'android',
          type: 'module',
          unstable_transformProfile: 'hermes-stable',
        },
      );
      files.set(file, {
        code: result.output[0].data.code,
        dependencies: result.dependencies.map(({ name }) => name),
      });
    }));
    for (const file of batch) {
      for (const request of files.get(file)?.dependencies ?? []) {
        const next = resolveInLibrary(file, request);
        if (next && !files.has(next) && !queue.includes(next)) queue.push(next);
      }
    }
  }
  return files;
}

/** Stands in for every other package: any property, call or class of it is itself. */
const outside: unknown = new Proxy(function outside() {}, {
  get(_target, key) {
    if (key === 'then') return undefined;
    if (key === '__esModule') return true;
    if (key === Symbol.toPrimitive) return () => '';
    if (key === Symbol.iterator) return function* none() {};
    return outside;
  },
  apply: () => outside,
  construct: () => outside as object,
});

function runAtLaunch(files: Map<string, LoadedFile>, entry: string) {
  const evaluated = new Map<string, { exports: Record<string, unknown> }>();
  const load = (file: string) => {
    const known = evaluated.get(file);
    if (known) return known.exports;
    const loaded = { exports: {} as Record<string, unknown> };
    evaluated.set(file, loaded);
    const { code, dependencies } = files.get(file)!;
    const requireDependency = (request: string) => {
      const next = resolveInLibrary(file, request);
      return next ? load(next) : outside;
    };
    const define = (factory: (...args: unknown[]) => void) => {
      factory(globalThis, requireDependency, undefined, undefined, loaded, loaded.exports, dependencies);
    };
    new Function('__d', code)(define);
    return loaded.exports;
  };
  return { exports: load(entry), evaluated };
}

it("has gesture handler's native module loaded before Android draws the root view", async () => {
  const entry = path.join(library, 'index.ts');
  const { exports, evaluated } = runAtLaunch(await transformLibrary(entry), entry);

  // What app/_layout.tsx reads before it renders anything.
  expect(exports.GestureHandlerRootView).toBeTypeOf('function');

  const loaded = [...evaluated.keys()].map((file) => path.relative(library, file));
  expect(loaded).toContain('components/GestureHandlerRootView.android.tsx');
  expect(loaded).toContain('specs/NativeRNGestureHandlerModule.ts');
}, 60_000);
