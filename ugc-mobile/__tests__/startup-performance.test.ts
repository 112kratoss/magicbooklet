import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = resolve(__dirname, '..');

function readProjectFile(path: string) {
  return readFileSync(resolve(projectRoot, path), 'utf8');
}

describe('mobile startup performance contracts', () => {
  it('reports first render without invoking the unsafe Android interactivity bridge', () => {
    const layoutSource = readProjectFile('app/_layout.tsx');
    const packageJson = JSON.parse(readProjectFile('package.json'));

    expect(packageJson.dependencies['expo-observe']).toBe('~58.1.2');
    expect(layoutSource).toContain('ObserveRoot.wrap(RootLayout)');
    expect(layoutSource).toContain('STARTUP_VERSION_CHECK_FALLBACK_MS');
    expect(layoutSource).not.toContain('AppMetrics.markInteractive');
  });

  it('does not initialize RevenueCat from the global auth provider', () => {
    const authSource = readProjectFile('lib/auth.tsx');
    const pricingSource = readProjectFile('app/(tabs)/pricing.tsx');

    expect(authSource).not.toContain('configureIapForUser');
    expect(pricingSource).toContain('configureIapForUser');
  });

  // Audit 2026-11-27, finding 3: RevenueCat is also set up once after launch, so a purchase the
  // store approved later is posted without the Credits tab. Still out of sign-in: the root layout
  // asks for it only once the shell is ready, after a delay and the launch's interactions.
  it('sets RevenueCat up after launch only once the shell is ready, never from sign-in', () => {
    const layoutSource = readProjectFile('app/_layout.tsx');
    const hookSource = readProjectFile('lib/use-iap-launch-configuration.ts');

    expect(layoutSource).toContain('<IapLaunchCoordinator shellReady={shellReady} />');
    expect(layoutSource).toContain('useIapLaunchConfiguration(identityUserId, shellReady)');
    expect(hookSource).toContain('if (!shellReady || due) return;');
    expect(hookSource).toContain('IAP_LAUNCH_CONFIGURE_DELAY_MS');
    expect(hookSource).toContain('globalThis.requestIdleCallback');
    expect(hookSource).not.toContain('InteractionManager');
  });

  it('unblocks navigation from the persisted session before profile credits finish refreshing', () => {
    const authSource = readProjectFile('lib/auth.tsx');
    const applySessionStart = authSource.indexOf('const applySessionState');
    const applySessionEnd = authSource.indexOf('const resetAuthState', applySessionStart);
    const applySessionSource = authSource.slice(applySessionStart, applySessionEnd);
    const hydrationEffectStart = authSource.indexOf('supabase.auth.onAuthStateChange');
    const hydrationStart = authSource.indexOf('const latestSession = data.session ?? null;', hydrationEffectStart);
    const hydrationEnd = authSource.indexOf('} catch (error)', hydrationStart);
    const hydrationSource = authSource.slice(hydrationStart, hydrationEnd);

    expect(applySessionSource).toContain('setIsLoading(false)');
    expect(hydrationSource.indexOf('applySessionState(latestSession)'))
      .toBeLessThan(hydrationSource.indexOf('refreshProfileForUser(latestSession.user.id)'));
    expect(authSource).toContain('profileRefreshRef.current');
    expect(authSource).toContain('existing?.userId === userId && existing.version === version');
  });

  it('never fetches seller history for the side menu: the total rides on the profile', () => {
    const homeSource = readProjectFile('components/home-dashboard.tsx');
    const gestureLayerSource = readProjectFile('components/workspace-side-menu-gesture-layer.tsx');
    // Home and Explore no longer draw the menu: the tab bar does, through this
    // one component, which reads the profile for it (lib/side-menu-host.ts).
    const workspaceMenuSource = readProjectFile('components/workspace-side-menu.tsx');

    for (const source of [homeSource, gestureLayerSource, workspaceMenuSource]) {
      expect(source).not.toContain('owner-posts-sales-summary');
      expect(source).not.toContain('listOwnerPosts(');
    }
    expect(workspaceMenuSource).toContain('profileQuery.data?.sales?.earningsUsdCents ?? null');
  });
});
