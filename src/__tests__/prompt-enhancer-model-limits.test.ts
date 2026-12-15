import { existsSync, readFileSync, statSync } from 'node:fs';
import path, { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildPromptEnhancementArtifacts } from '@/lib/prompt-enhancer';
import {
  ENHANCER_PROMPT_LIMITS,
  MODEL_ALIASES,
  getEnhancerPromptLimit,
} from '@/lib/prompt-enhancer-model-limits';
import {
  ENHANCER_PLAYBOOKS,
  MODEL_ALIASES as PLAYBOOK_MODEL_ALIASES,
  getEnhancerPlaybookById,
} from '@/lib/prompt-enhancer-playbooks';

// The creators' pages warn about a prompt over its model's limit from this small
// module, so the 41 playbooks stay off the browser (63 KB on /create-video,
// speed baseline 2026-11-19). The playbooks remain the source of the numbers.

describe('prompt limits the browser reads', () => {
  it('match every playbook that has a length limit, label and number alike', () => {
    const fromPlaybooks = Object.fromEntries(
      Object.entries(ENHANCER_PLAYBOOKS)
        .filter(([, playbook]) => typeof playbook.budget?.maxChars === 'number')
        .map(([id, playbook]) => [id, { label: playbook.label, maxChars: playbook.budget.maxChars }]),
    );
    expect(ENHANCER_PROMPT_LIMITS).toEqual(fromPlaybooks);
  });

  it('resolve a catalog id through the same aliases as the playbooks', () => {
    expect(PLAYBOOK_MODEL_ALIASES).toBe(MODEL_ALIASES);
    for (const alias of Object.keys(MODEL_ALIASES)) {
      const playbook = getEnhancerPlaybookById(alias);
      const limit = getEnhancerPromptLimit(alias);
      expect(limit).toEqual(playbook?.budget.maxChars ? { label: playbook.label, maxChars: playbook.budget.maxChars } : null);
    }
    expect(getEnhancerPromptLimit('imagen-4-ultra')).toEqual({ label: 'Imagen 4', maxChars: 1800 });
    expect(getEnhancerPromptLimit('no-such-model')).toBeNull();
  });

  it('keep the playbooks out of what the creators load in the browser', () => {
    // Followed import by import, value imports only (as browser-generation-reads.test.ts
    // follows them), from the client components that warn about a prompt's length.
    const reached = browserModulesFrom([
      'src/app/create-video/CreateVideoClient.tsx',
      'src/lib/prompt-quality.ts',
    ]);
    expect(reached.has(join(SRC_ROOT, 'lib/prompt-quality.ts'))).toBe(true);
    expect([...reached].filter((file) => file.endsWith('prompt-enhancer-playbooks.ts'))).toEqual([]);
  });
});

describe('HappyHorse counts a Chinese character as two, as Alibaba does', () => {
  const han = (text: string) => text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const compile = (subjectAction: string) => buildPromptEnhancementArtifacts(
    'video',
    'happyhorse-1.1',
    JSON.stringify({ subjectAction, environment: '', cameraMovement: '', shots: [] }),
    { duration: 5 },
    'a paper boat',
  ).compiledPrompt;

  it('cuts a long Chinese prompt close to 2,400 characters, at a full stop', () => {
    const sentence = '一只纸船顺着雨水沟缓缓漂流，雨滴落在水面上激起细小的涟漪，镜头贴近水面跟随纸船前进。';
    const zh = compile(sentence.repeat(80));
    expect(zh.length + han(zh)).toBeLessThanOrEqual(4800);
    // Within one sentence of the cap: taken off the whole, the room was 1,600 characters.
    expect(zh.length + han(zh)).toBeGreaterThan(4800 - 2 * sentence.length);
    expect(zh.endsWith('。')).toBe(true);
  });

  it('cuts 5,000 Chinese characters with no mark in them to fit, not to one character', () => {
    const zh = compile('雨'.repeat(5000));
    expect(zh.length + han(zh)).toBeLessThanOrEqual(4800);
    expect(han(zh)).toBeGreaterThan(2300);
  });

  it('keeps an English sentence and cuts the Chinese block after it at a full stop, not drops it whole', () => {
    const sentence = '一只纸船顺着雨水沟缓缓漂流，雨滴落在水面上激起细小的涟漪，镜头贴近水面跟随纸船前进。';
    const mixed = compile(`The grandmother tells a story. ${sentence.repeat(70)}`);
    expect(mixed.startsWith('The grandmother tells a story. 一只纸船')).toBe(true);
    expect(mixed.length + han(mixed)).toBeLessThanOrEqual(4800);
    expect(han(mixed)).toBeGreaterThan(2000);
    expect(mixed.endsWith('。')).toBe(true);
    // Chinese sentences are joined back as written, with no space between them.
    expect(mixed).not.toContain('。 一');
  });

  it('holds an English prompt to 4,800 characters as written', () => {
    const en = compile(Array.from({ length: 80 }, () => 'A paper boat drifts down a rain gutter while drops ripple the water around it.').join(' '));
    expect(en.length).toBeLessThanOrEqual(4800);
    expect(en.length).toBeGreaterThan(4600);
  });
});

const SRC_ROOT = join(process.cwd(), 'src');
const SOURCE_EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx'];
// A value import or re-export, a bare import, an import(), a require(); `import type` loads nothing.
const LOADING_IMPORT = /(?:^\s*import\s+(?!type\b)[^'"]*?from\s*|^\s*export\s+(?!type\b)[^'"]*?from\s*|^\s*import\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/gm;

function resolveLocalImport(specifier: string, importer: string): string | null {
  const unresolved = specifier.startsWith('@/')
    ? join(SRC_ROOT, specifier.slice(2))
    : specifier.startsWith('.') ? path.resolve(path.dirname(importer), specifier) : null;
  if (!unresolved) return null;
  for (const extension of SOURCE_EXTENSIONS) {
    const candidate = `${unresolved}${extension}`;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  for (const extension of SOURCE_EXTENSIONS.slice(1)) {
    const candidate = join(unresolved, `index${extension}`);
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function browserModulesFrom(entries: string[]): Set<string> {
  const pending = entries.map((entry) => join(process.cwd(), entry));
  const visited = new Set<string>();
  while (pending.length > 0) {
    const file = pending.pop();
    if (!file || visited.has(file)) continue;
    visited.add(file);
    for (const match of readFileSync(file, 'utf8').matchAll(LOADING_IMPORT)) {
      const imported = resolveLocalImport(match[1], file);
      if (imported?.startsWith(SRC_ROOT) && !visited.has(imported)) pending.push(imported);
    }
  }
  return visited;
}
