(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import React, { useEffect, useRef, useState } from 'react';
import renderer from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { routerCore } from './fixtures/router-core';

/**
 * Every screen guard against leaving on Expo Router 58's own core. Its reducer stops every action
 * that would remove a guarded route, a re-dispatch of the same one included; React Navigation 7
 * let a re-dispatch through (REVIEW-1039, finding 1). The app has one guard, `useLeaveGuard`
 * (`lib/leave-guard.ts`), the one `usePreventRemove` of the app: it asks every screen an action
 * would remove, each once, and lets them go together (`leave-guards-stacked-pop.test.tsx`).
 *
 * Each screen's question runs here in its own shape, and the screen is pinned to that shape below,
 * so a change to the screen, the guard or the router fails here. A new guarded screen joins the
 * census at the end with a case of its own.
 */
vi.mock('@/lib/navigation-hooks', async () => {
  const { routerCore: core } = await import('./fixtures/router-core');
  const { useNavigation, usePreventRemove, useRoute } = core();
  return { useNavigation, usePreventRemove, useRoute };
});

import { useLeaveGuard, type LeaveAnswer } from '../lib/leave-guard';

const {
  BaseNavigationContainer,
  createNavigationContainerRef,
  createNavigatorFactory,
  RemovalPreventionProvider,
  RoutingQueueProvider,
  StackRouter,
  useNavigation,
  useNavigationBuilder,
} = routerCore();

function StackNavigator(props: { children: React.ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props);
  return (
    <NavigationContent>
      {state.routes.map((route) => <React.Fragment key={route.key}>{descriptors[route.key].render()}</React.Fragment>)}
    </NavigationContent>
  );
}
const RootStack = createNavigatorFactory(StackNavigator)();
const Home = () => null;
const SEEDED_STATE = {
  stale: false as const,
  type: 'stack',
  key: 'root-stack',
  index: 0,
  routeKeySeq: 1,
  routeNames: ['home', 'guarded'],
  routes: [{ key: 'home-1', name: 'home' }],
};

let tree: renderer.ReactTestRenderer | undefined;
afterEach(() => {
  renderer.act(() => tree?.unmount());
  tree = undefined;
});

function open(Guarded: () => null) {
  const navigation = createNavigationContainerRef<Record<string, object | undefined>>();
  renderer.act(() => {
    tree = renderer.create(
      <RoutingQueueProvider>
        <RemovalPreventionProvider>
          <BaseNavigationContainer ref={navigation} initialState={SEEDED_STATE}>
            <RootStack.Navigator>
              <RootStack.Screen name="home" component={Home} />
              <RootStack.Screen name="guarded" component={Guarded} />
            </RootStack.Navigator>
          </BaseNavigationContainer>
        </RemovalPreventionProvider>
      </RoutingQueueProvider>,
    );
  });
  renderer.act(() => navigation.navigate('guarded'));
  return {
    routes: () => navigation.getRootState().routes.map((route) => route.name),
    back: () => renderer.act(() => navigation.goBack()),
  };
}

async function settle() {
  for (let turn = 0; turn < 10; turn += 1) {
    await renderer.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** The screen's question, answered by the test: each ask takes the next answer. */
function answers(...replies: boolean[]) {
  return vi.fn(async () => replies.shift() ?? false);
}

const source = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\s+/g, ' ');

describe('leave guards on Expo Router 58', () => {
  it("edit profile's: Keep editing stays, and Discard on the next Back leaves", async () => {
    const discard = answers(false, true);
    function EditProfile() {
      const [isLeaveAllowed] = useState(false);
      // components/edit-profile-screen.tsx: the dialog's answer, from `discard`.
      useLeaveGuard(!isLeaveAllowed, () => discard());
      return null;
    }
    const screen = open(EditProfile);

    screen.back(); // Keep editing
    await settle();
    expect(screen.routes()).toEqual(['home', 'guarded']);
    screen.back(); // Discard
    await settle();
    expect(discard).toHaveBeenCalledTimes(2);
    expect(screen.routes()).toEqual(['home']);
  });

  it("the post composer's: a choice on the sheet settles, and the screen goes once", async () => {
    const settled = vi.fn(async () => undefined);
    const asked = vi.fn(async (): Promise<LeaveAnswer> => ({ settle: settled }));
    function Composer() {
      // app/post/new.tsx: the sheet's Save draft is taken at once.
      useLeaveGuard(true, asked);
      return null;
    }
    const screen = open(Composer);

    screen.back();
    await settle();
    expect(asked).toHaveBeenCalledOnce();
    expect(settled).toHaveBeenCalledOnce();
    expect(screen.routes()).toEqual(['home']);
  });

  it("the post composer's: Cancel on the sheet keeps it and writes nothing", async () => {
    const settled = vi.fn(async () => undefined);
    const replies: LeaveAnswer[] = [false, { settle: settled }];
    const asked = vi.fn(async () => replies.shift() ?? false);
    function Composer() {
      useLeaveGuard(true, asked);
      return null;
    }
    const screen = open(Composer);

    screen.back();
    await settle();
    expect(settled).not.toHaveBeenCalled();
    expect(screen.routes()).toEqual(['home', 'guarded']);
    screen.back();
    await settle();
    expect(asked).toHaveBeenCalledTimes(2);
    expect(settled).toHaveBeenCalledOnce();
    expect(screen.routes()).toEqual(['home']);
  });

  it("the payout form's: held while the request is out, gone once it is in", async () => {
    let finishRequest!: () => void;
    function Payout() {
      const navigation = useNavigation();
      const [submitting, setSubmitting] = useState(true);
      const [requested, setRequested] = useState(false);
      const leaving = useRef(false);
      // app/payout-request.tsx: the guard, and the way out once the request is in.
      useLeaveGuard(submitting, async () => leaving.current);
      useEffect(() => {
        finishRequest = () => {
          setSubmitting(false);
          setRequested(true);
        };
      }, []);
      useEffect(() => {
        if (!requested) return;
        leaving.current = true;
        // `leaveWithdraw`: `router.back()`.
        const timer = setTimeout(() => navigation.goBack(), 0);
        return () => clearTimeout(timer);
      }, [requested, navigation]);
      return null;
    }
    const screen = open(Payout);

    screen.back();
    await settle();
    expect(screen.routes()).toEqual(['home', 'guarded']);
    await renderer.act(async () => finishRequest());
    await settle();
    expect(screen.routes()).toEqual(['home']);
  });

  it('pins each screen to the shape run above', () => {
    const editProfile = source('components/edit-profile-screen.tsx');
    expect(editProfile).toContain('useLeaveGuard(hasProfileChanges && !isLeaveAllowed && !isSaving, () => {');
    expect(editProfile).toContain("return showConfirmDialog({ title: 'Discard your changes?', cancelLabel: 'Keep editing', confirmLabel: 'Discard', destructive: true, }); });");

    const composer = source('app/post/new.tsx');
    expect(composer).toContain('const preventLeaveWithUnsavedChanges = hasUnsavedChanges && !isNavigationAllowed;');
    expect(composer).toContain('useLeaveGuard(preventLeaveWithUnsavedChanges, () => new Promise<LeaveAnswer>((answer) => { showActionSheet({');
    expect(composer).toContain("label: 'Discard changes', destructive: true, onPress: () => answer({ settle: () => {");
    expect(composer).toContain("label: 'Save draft', detail: 'Kept on this device.', onPress: () => answer({ settle: () => (");
    expect(composer).toContain('onCancel: () => answer(false), }); }));');

    const payout = source('app/payout-request.tsx');
    expect(payout).toContain('useLeaveGuard(submitting, async () => leaving.current);');
    expect(payout).toContain('setSubmitting(false); setRequested(true);');
    expect(payout).toContain('leaving.current = true;');
    expect(payout).toContain('const timer = setTimeout(leaveWithdraw, 0);');

    // The composer of a post of several creations holds a request in flight as the payout form
    // does, and its way out after the request lets itself through the same way.
    const together = source('app/post/together.tsx');
    expect(together).toContain('useLeaveGuard(submitting, async () => leaving.current);');
    expect(together).toContain('haptic.success(); leaving.current = true;');

    // A project's asks: what is unsaved is lost, and a save on its way goes on without the screen.
    const project = source('components/project-composer.tsx');
    expect(project).toContain('useLeaveGuard(isDirty && !done, () => { if (leaving.current) return Promise.resolve(true);');
    expect(project).toContain('showConfirmDialog(saving ? LEAVE_WHILE_SAVING : { ...LEAVE_PROJECT, confirmLabel: \'Leave\', destructive: true });');

    const creator = source('app/create/[tool].tsx');
    // The real route runs in `leave-guards-stacked-pop.test.tsx`; a second Back during the save is
    // asked the same save (REVIEW-1041, finding 2).
    expect(creator).toContain('useLeaveGuard(dirty, () => { if (closing.current) return closing.current;');
    expect(creator).toContain('const save = beforeClose.current?.() ?? Promise.resolve(true); closing.current = save;');
  });

  it('knows every guard in the app, and every guard is the shared one', () => {
    const root = path.join(__dirname, '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) files.push(path.relative(root, full));
      }
    };
    for (const dir of ['app', 'components', 'lib']) walk(path.join(root, dir));
    const calling = (pattern: RegExp) => files.filter((file) => pattern.test(readFileSync(path.join(root, file), 'utf8'))).sort();
    expect(calling(/\busePreventRemove\(/)).toEqual(['lib/leave-guard.ts']);
    expect(calling(/\buseLeaveGuard\(/)).toEqual([
      'app/create/[tool].tsx',
      'app/payout-request.tsx',
      'app/post/new.tsx',
      'app/post/together.tsx',
      'components/edit-profile-screen.tsx',
      'components/project-composer.tsx',
      'lib/leave-guard.ts',
    ]);
  });
});
