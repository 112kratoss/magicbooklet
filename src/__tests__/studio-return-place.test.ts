import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Studio's place on a return (owner, 2026-12-14: Back from a post's View live came back at the end
// of a shorter list). The browser restores an entry's scroll at the popstate, before Studio has drawn
// its list, so Studio puts back the place it noted itself, and only on Back or Forward to the address
// it was left at. tests/e2e/studio-back-keeps-loaded-posts.spec.ts draws it in a browser.

type PlaceModule = typeof import('@/lib/creations-workspace-cache');

async function freshModule(): Promise<PlaceModule> {
  vi.resetModules();
  return import('@/lib/creations-workspace-cache');
}

function goTo(address: string) {
  window.history.pushState(null, '', address);
}

function traverseTo(address: string) {
  window.history.replaceState(null, '', address);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

describe("Studio's place on a return", () => {
  let place: PlaceModule;

  beforeEach(async () => {
    goTo('/');
    place = await freshModule();
  });

  afterEach(() => {
    goTo('/');
  });

  it('puts back the place Studio was left at when Back lands on its address', () => {
    place.rememberStudioPlace('/creations?view=posts', 10_976);
    traverseTo('/creations?view=posts');
    expect(place.readStudioReturnPlace()).toBe(10_976);
    // Read more than once for one mount (React may render it twice), until it is spent.
    expect(place.readStudioReturnPlace()).toBe(10_976);
    place.forgetStudioTraversal();
    expect(place.readStudioReturnPlace()).toBeNull();
  });

  it('puts back nothing for a link to the same address: a visit opens at the top', () => {
    place.rememberStudioPlace('/creations?view=posts', 10_976);
    goTo('/creations?view=posts');
    expect(place.readStudioReturnPlace()).toBeNull();
  });

  it('puts back nothing when Back lands on another view of Studio', () => {
    place.rememberStudioPlace('/creations?view=posts', 10_976);
    traverseTo('/creations');
    expect(place.readStudioReturnPlace()).toBeNull();
  });

  it('puts back nothing when Studio was never left from here', () => {
    traverseTo('/creations?view=posts');
    expect(place.readStudioReturnPlace()).toBeNull();
  });

  it('puts back nothing for a later link visit after a traversal Studio spent', () => {
    place.rememberStudioPlace('/creations?view=posts', 10_976);
    traverseTo('/creations?view=posts');
    place.forgetStudioTraversal();
    goTo('/showcase/post-1');
    goTo('/creations?view=posts');
    expect(place.readStudioReturnPlace()).toBeNull();
  });
});
