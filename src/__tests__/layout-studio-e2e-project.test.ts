// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The layout studio's spec needs WebGL, so playwright.config.ts runs it in a project of its own
// and leaves it out of the default one, both by one pattern. Playwright tests that pattern against
// a spec's whole path. Written as /layout-studio.*\.spec\.ts$/ it matched every spec of a checkout
// in a folder named `layout-studio-ui`: all 554 ran in the WebGL project and none in the default
// one (2026-12-20, the first full run of this branch's own worktree).
const config = readFileSync(path.join(process.cwd(), 'playwright.config.ts'), 'utf8');
const literal = config.match(/const WEBGL_SPECS = \/(.+)\/;/);

describe('which specs the WebGL project runs', () => {
  const pattern = new RegExp(literal?.[1] ?? '(?!)');

  it('is one pattern, used to match in the WebGL project and to ignore in the default one', () => {
    expect(literal).not.toBeNull();
    expect(config).toMatch(/name: 'chromium',\s+testIgnore: WEBGL_SPECS,/);
    expect(config).toMatch(/name: 'chromium-webgl',\s+testMatch: WEBGL_SPECS,/);
  });

  it("takes the layout studio's specs, by file name", () => {
    expect(pattern.test('/repo/tests/e2e/layout-studio.spec.ts')).toBe(true);
    expect(pattern.test('/repo/tests/e2e/layout-studio-export.spec.ts')).toBe(true);
    expect(pattern.test('C:\\repo\\tests\\e2e\\layout-studio.spec.ts')).toBe(true);
  });

  it('leaves every other spec alone, whatever folder the checkout is in', () => {
    expect(pattern.test('/repo/tests/e2e/creator-prices.spec.ts')).toBe(false);
    expect(pattern.test('/repo/.claude/worktrees/layout-studio-ui/tests/e2e/creator-prices.spec.ts')).toBe(false);
    expect(pattern.test('/work/layout-studio/tests/e2e/public-search.spec.ts')).toBe(false);
    expect(pattern.test('/repo/.claude/worktrees/layout-studio-ui/tests/e2e/layout-studio.spec.ts')).toBe(true);
  });
});
