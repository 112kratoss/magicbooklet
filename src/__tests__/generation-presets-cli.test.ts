import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { runGenerationPresetsCli } from '../../scripts/ops/generation-presets';

const example = JSON.parse(readFileSync('config/generation-presets/example.json', 'utf8')) as Record<string, unknown>;
const SECRET_PROMPT = 'Swap the person in @me into the clip, keeping the costume, the cut and the camera.';

function manifestIn(directory: string, overrides: Record<string, unknown> = {}) {
  const media = path.join(directory, 'example-transition');
  mkdirSync(media, { recursive: true });
  for (const file of ['before-photo.jpg', 'before-clip.mp4', 'before-clip.jpg', 'after.mp4', 'after.jpg']) {
    writeFileSync(path.join(media, file), 'not really media');
  }
  const file = path.join(directory, 'manifest.json');
  writeFileSync(file, JSON.stringify({ ...example, prompt: SECRET_PROMPT, ...overrides }));
  return file;
}

async function run(args: string[]) {
  const lines: string[] = [];
  await runGenerationPresetsCli(args, {} as NodeJS.ProcessEnv, { log: (line) => lines.push(line) });
  return lines.join('\n');
}

describe('npm run ops:presets', () => {
  afterEach(() => {
    process.exitCode = undefined;
  });

  it('validates a manifest against the code catalog with no service role, and never prints its prompt', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'presets-cli-'));
    const output = await run(['validate', '--manifest', manifestIn(directory)]);
    const result = JSON.parse(output);
    expect(result).toMatchObject({
      operation: 'validate',
      status: 'valid',
      source: 'code catalog',
      model: 'video:gemini-omni-video',
      promptCharacters: SECRET_PROMPT.length,
      issues: [],
      // Gemini Omni Video's 10 s sample clip at 720p (release 2026-12-16-omni-edit-pricing).
      prices: { web: { credits: 90, followsLength: true, sampleSeconds: 10 } },
    });
    expect(output).not.toContain(SECRET_PROMPT);
    expect(process.exitCode).toBeUndefined();
  });

  it('fails the check, and sets the exit code, for a missing file or a refused prompt', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'presets-cli-'));
    const file = manifestIn(directory, {
      prompt: 'Make it more seductive',
      demo: { before: [{ file: './missing.jpg' }], after: null },
    });
    const result = JSON.parse(await run(['validate', '--manifest', file]));
    expect(result.status).toBe('invalid');
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.stringContaining('prompt gate'),
      './missing.jpg: not found next to the manifest.',
    ]));
    expect(process.exitCode).toBe(1);
  });

  it('refuses a manifest that is not one, naming each problem', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'presets-cli-'));
    const file = path.join(directory, 'bad.json');
    writeFileSync(file, JSON.stringify({ ...example, slug: 'No Slug', boxes: [] }));
    await expect(run(['validate', '--manifest', file])).rejects.toThrow(/slug must be[^]*\n- boxes must list 1 to 8 boxes/);
  });

  it('writes nothing without the service role, and prints its usage for help', async () => {
    await expect(run(['list'])).rejects.toThrow('SUPABASE_SERVICE_ROLE_KEY');
    expect(await run(['help'])).toContain('Read-only unless --apply');
  });
});
