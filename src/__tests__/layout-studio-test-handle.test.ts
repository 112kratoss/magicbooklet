// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The E2E spec holds the studio's 3D view by a handle on `window` (layout-studio-test-handle.ts).
// Nothing of it may exist in a production build. It is attached in one place, inside a branch whose
// first test is `process.env.NODE_ENV !== 'production'`: Next settles that at build time, and the
// bundler then drops the branch, the import() inside it and so the module it names. The E2E flag
// is the second test of the same condition, as the auth bypass it rides with is refused in a
// production runtime (e2e-auth.test.ts).
const SRC = path.join(process.cwd(), 'src');
const HANDLE = 'lib/layout-studio-test-handle.ts';
const GLOBAL = '__layoutStudioTest';

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sourcesUnder(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}
const relative = (file: string): string => path.relative(SRC, file).split(path.sep).join('/');

describe("the layout studio's test handle", () => {
  const sources = sourcesUnder(SRC).map((file) => ({ file: relative(file), text: readFileSync(file, 'utf8') }));

  it('is named by one file only, the view that attaches it', () => {
    const namers = sources
      .filter(({ file, text }) => file !== HANDLE && /layout-studio-test-handle/.test(text))
      .map(({ file }) => file);
    expect(namers).toEqual(['app/create-layout/LayoutViewport.tsx']);
  });

  it('is loaded with import(), never with a static import that a bundle would always hold', () => {
    const view = sources.find(({ file }) => file === 'app/create-layout/LayoutViewport.tsx')!.text;
    expect(view).not.toMatch(/^import[^;]*layout-studio-test-handle/m);
    expect(view.match(/import\('@\/lib\/layout-studio-test-handle'\)/g)).toHaveLength(1);
  });

  it('is loaded only inside the branch a production build drops', () => {
    const view = sources.find(({ file }) => file === 'app/create-layout/LayoutViewport.tsx')!.text;
    const gate = "if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_E2E_AUTH_BYPASS === '1') {";
    const start = view.indexOf(gate);
    expect(start).toBeGreaterThan(-1);
    // The branch's own closing brace: the first one at the gate's indentation after it.
    const indent = view.slice(view.lastIndexOf('\n', start) + 1, start);
    const end = view.indexOf(`\n${indent}}`, start);
    expect(end).toBeGreaterThan(start);
    const branch = view.slice(start, end);
    const load = view.indexOf("import('@/lib/layout-studio-test-handle')");
    expect(load).toBeGreaterThan(start);
    expect(load).toBeLessThan(end);
    expect(branch).toContain('LAYOUT_STUDIO_TEST_GLOBAL');
    // And nowhere outside it does the view touch the global.
    expect((view.slice(0, start) + view.slice(end)).includes('LAYOUT_STUDIO_TEST_GLOBAL')).toBe(false);
  });

  it("writes the global's name in the handle's own file and nowhere else", () => {
    expect(sources.filter(({ text }) => text.includes(GLOBAL)).map(({ file }) => file)).toEqual([HANDLE]);
  });
});
