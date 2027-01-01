import { describe, expect, it } from 'vitest';

import {
  currentGenerationSafetySurface,
  generationSafetySurfaceForRequest,
  withGenerationSafetySurface,
  withSoundSafetySurface,
} from '@/lib/generation-safety-surface';

describe('generation safety surface', () => {
  it('reads an app request by the header the apps send on every call', () => {
    const app = new Request('https://magicbooklet.com/api/generations', { headers: { 'x-magicbooklet-client': 'mobile' } });
    const web = new Request('https://magicbooklet.com/api/generations');
    expect(generationSafetySurfaceForRequest(app)).toBe('app');
    expect(generationSafetySurfaceForRequest(web)).toBe('web');
  });

  it('is the app outside any scope, so an unidentified start gets the stricter rules', () => {
    expect(currentGenerationSafetySurface()).toBe('app');
  });

  it('carries the surface across awaits inside the scope, and nowhere else', async () => {
    const seen = await withGenerationSafetySurface('web', async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 1));
      return currentGenerationSafetySurface();
    });
    expect(seen).toBe('web');
    expect(currentGenerationSafetySurface()).toBe('app');
  });

  it('is the website for a voice or a sound with no request around it, and an app\'s where that is set', async () => {
    await expect(withSoundSafetySurface(async () => currentGenerationSafetySurface())).resolves.toBe('web');
    expect(withGenerationSafetySurface('app', () => withSoundSafetySurface(currentGenerationSafetySurface))).toBe('app');
    expect(withGenerationSafetySurface('web', () => withSoundSafetySurface(currentGenerationSafetySurface))).toBe('web');
    expect(currentGenerationSafetySurface()).toBe('app');
  });

  it('never reads a request as the website inside an app scope, as an agent\'s start is', () => {
    const web = new Request('https://magicbooklet.com/api/mcp');
    expect(withGenerationSafetySurface('app', () => generationSafetySurfaceForRequest(web))).toBe('app');
    expect(withGenerationSafetySurface('web', () => generationSafetySurfaceForRequest(web))).toBe('web');
  });
});
