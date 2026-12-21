import React from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

function resolvePressableStyle(style: unknown) {
  return typeof style === 'function'
    ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
    : style;
}

vi.mock('expo-router', () => ({ Link: ({ children }: { children: unknown }) => children }));
vi.mock('react-native', () => ({
  Pressable: ({ children, style, ...props }: MockProps) =>
    React.createElement('pressable', {
      ...props,
      style: resolvePressableStyle(style),
    }, children),
  ScrollView: ({ children, ...props }: MockProps) =>
    React.createElement('scroll-view', props, children),
  Text: ({ children, ...props }: MockProps) =>
    React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) =>
    React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
}));

vi.mock('expo-blur', () => ({
  BlurView: ({ children, ...props }: MockProps) =>
    React.createElement('blur-view', props, children),
}));

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children, ...props }: MockProps) =>
    React.createElement('linear-gradient', props, children),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));

vi.mock('lucide-react-native', () => ({
  ChevronRight: (props: Record<string, unknown>) => React.createElement('glyph-icon', props),
  LayoutTemplate: (props: Record<string, unknown>) => React.createElement('layout-template-icon', props),
  ArrowLeft: (props: Record<string, unknown>) => React.createElement('glyph-icon', props),
  ChevronLeft: (props: Record<string, unknown>) => React.createElement('glyph-icon', props),
  Share: (props: Record<string, unknown>) => React.createElement('glyph-icon', props),
  Share2: (props: Record<string, unknown>) => React.createElement('glyph-icon', props),
  FilePlus2: (props: Record<string, unknown>) => React.createElement('file-plus-icon', props),
  Sparkles: (props: Record<string, unknown>) => React.createElement('sparkles-icon', props),
  X: (props: Record<string, unknown>) => React.createElement('x-icon', props),
}));

vi.mock('@/lib/create-menu-view-model', async () =>
  vi.importActual('../lib/create-menu-view-model')
);

vi.mock('@/lib/safe-area', () => ({
  resolvedBottomInset: (value: number) => value,
}));


import { MagicCreateMenu, createMenuPopoverMotion } from '../components/magic-create-menu';
import {
  CREATE_MENU_ACTIONS,
  CREATE_MENU_TEMPLATES,
  CREATE_MENU_ENTRIES,
  createMenuSheetFrame,
  getCreateMenuActionHref,
} from '../lib/create-menu-view-model';
import { SideInsetsContext } from '../lib/side-insets-context';
import { appTheme, themes } from '../lib/theme';

describe('create menu view model', () => {
  it('exposes exactly Generate and Post actions in generate-first order', () => {
    expect(CREATE_MENU_ACTIONS.map((action) => action.id)).toEqual(['create', 'post']);
    expect(CREATE_MENU_ACTIONS.map((action) => action.label)).toEqual(['Generate', 'Post']);
    expect(CREATE_MENU_ACTIONS.find((action) => action.id === 'post')?.body).toBe('Share finished media');
  });

  it('offers Templates after the two actions, opening the Templates screen (owner, 2026-12-22)', () => {
    expect(CREATE_MENU_ENTRIES.map((entry) => entry.id)).toEqual(['create', 'post', 'templates']);
    expect(CREATE_MENU_TEMPLATES).toMatchObject({ label: 'Templates', href: '/templates' });
    // Anime Studio is one of the choices it opens on, so the row names it.
    expect(CREATE_MENU_TEMPLATES.body).toContain('Anime Studio');
    expect(getCreateMenuActionHref('templates')).toBe('/templates');
  });

  it('maps actions to their mobile routes', () => {
    expect(getCreateMenuActionHref('create')).toBe('/(tabs)/creator');
    expect(getCreateMenuActionHref('post')).toBe('/post/new');
  });

  it("holds the sheet to the room between the window's side insets, centred there", () => {
    // A phone held upright: the width it has always had, and nothing else.
    expect(createMenuSheetFrame(390, { left: 0, right: 0 }, 0)).toEqual({ width: 366 });
    expect(createMenuSheetFrame(390, { left: 0, right: 0 }, 16)).toEqual({ width: 358 });
    expect(createMenuSheetFrame(1280, { left: 0, right: 0 }, 0)).toEqual({ width: 520 });
    // The iPhone Duo's 84pt status column on the right: 12pt clear of it, centred in what is left.
    expect(createMenuSheetFrame(390, { left: 0, right: 84 }, 0)).toEqual({ width: 282, marginLeft: 0, marginRight: 84 });
    // A camera cutout turned to the left, beside the dock's own padding.
    expect(createMenuSheetFrame(400, { left: 48, right: 0 }, 12)).toEqual({ width: 328, marginLeft: 48, marginRight: 0 });
  });
});

describe('MagicCreateMenu', () => {
  it('does not render when hidden', () => {
    let tree: { toJSON: () => unknown } | undefined;

    renderer.act(() => {
      tree = renderer.create(<MagicCreateMenu visible={false} onClose={vi.fn()} onAction={vi.fn()} />);
    });

    expect(tree!.toJSON()).toBeNull();
  });

  it('renders actions and closes from the close button', () => {
    const onClose = vi.fn();
    const onAction = vi.fn();
    let tree: ReturnType<typeof renderer.create> | undefined;

    renderer.act(() => {
      tree = renderer.create(<MagicCreateMenu visible onClose={onClose} onAction={onAction} />);
    });

    expect(tree!.root.findByProps({ accessibilityLabel: 'Generate' })).toBeTruthy();
    expect(tree!.root.findByProps({ accessibilityLabel: 'Post' })).toBeTruthy();

    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Close create menu' }).props.onPress();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps each choice on one line that shrinks to fit its tile at large text sizes', () => {
    let tree: ReturnType<typeof renderer.create> | undefined;

    renderer.act(() => {
      tree = renderer.create(<MagicCreateMenu visible onClose={vi.fn()} onAction={vi.fn()} />);
    });

    // A single word in a tile of fixed width: at large text sizes "Generate" was broken in two.
    for (const label of ['Generate', 'Post']) {
      const matches = tree!.root.findAll((node) => node.type === 'text' && node.props.children === label);
      expect(matches).toHaveLength(1);
      expect(matches[0].props).toMatchObject({
        numberOfLines: 1,
        adjustsFontSizeToFit: true,
        maxFontSizeMultiplier: appTheme.typeScale.control,
      });
    }
  });

  it("draws the sheet in the room between the window's side insets, and as before without them", () => {
    const panelOf = (tree: ReturnType<typeof renderer.create>) =>
      tree.root.find((node) => node.type === 'view' && node.props.accessibilityViewIsModal === true);
    let upright: ReturnType<typeof renderer.create> | undefined;
    let duo: ReturnType<typeof renderer.create> | undefined;

    renderer.act(() => {
      upright = renderer.create(<MagicCreateMenu visible onClose={vi.fn()} onAction={vi.fn()} />);
      duo = renderer.create(
        <SideInsetsContext.Provider value={{ left: 0, right: 84 }}>
          <MagicCreateMenu visible onClose={vi.fn()} onAction={vi.fn()} />
        </SideInsetsContext.Provider>,
      );
    });

    expect(panelOf(upright!).props.style).toMatchObject({ width: 366, alignSelf: 'center' });
    expect(panelOf(upright!).props.style).not.toHaveProperty('marginRight');
    expect(panelOf(duo!).props.style).toMatchObject({ width: 282, marginLeft: 0, marginRight: 84, alignSelf: 'center' });
  });

  it('emits the selected action', () => {
    const onAction = vi.fn();
    let tree: ReturnType<typeof renderer.create> | undefined;

    renderer.act(() => {
      tree = renderer.create(<MagicCreateMenu visible onClose={vi.fn()} onAction={onAction} />);
    });

    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Post' }).props.onPress();
    });

    expect(onAction).toHaveBeenCalledWith('post');
  });

  it('draws Templates as a row as wide as the two tiles, its name on one line, and emits it', () => {
    const onAction = vi.fn();
    let tree: ReturnType<typeof renderer.create> | undefined;

    renderer.act(() => {
      tree = renderer.create(<MagicCreateMenu visible onClose={vi.fn()} onAction={onAction} />);
    });

    const row = tree!.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Templates');
    expect(row.props).toMatchObject({ accessibilityRole: 'button', accessibilityHint: CREATE_MENU_TEMPLATES.body });
    const style = row.props.style;
    const tile = tree!.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Post');
    // The two tiles and the 12pt gap between them.
    expect(style.width).toBe(tile.props.style.width * 2 + 12);
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
    const [name] = row.findAll((node) => node.type === 'text' && node.props.children === 'Templates');
    expect(name.props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true, maxFontSizeMultiplier: appTheme.typeScale.control });
    expect(row.findAll((node) => String(node.type) === 'layout-template-icon')).toHaveLength(1);

    renderer.act(() => {
      row.props.onPress();
    });

    expect(onAction).toHaveBeenCalledWith('templates');
  });

  it('holds the Templates row as pressed while its screen is built under the menu', () => {
    let tree: ReturnType<typeof renderer.create> | undefined;

    renderer.act(() => {
      tree = renderer.create(<MagicCreateMenu visible chosen="templates" onClose={vi.fn()} onAction={vi.fn()} />);
    });

    const row = tree!.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Templates');
    expect(row.props.style.opacity).toBe(appTheme.opacity.pressed);
    const tile = tree!.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Post');
    expect(tile.props.style.opacity).toBe(1);
  });
});

/**
 * Beside the rail or the sidebar the menu opens at the Create control, as a
 * menu beside the navigation, rather than as a sheet from the foot of a wide
 * window (foldables and tablets plan, W3). It is the web's from 768px: the same
 * panel, hung from the Create button with no scrim (`AppShellCreateMenu`).
 */
describe('MagicCreateMenu beside the rail or the sidebar', () => {
  type Box = { x: number; y: number; width: number; height: number };
  // The rail's Create control beside a 701 × 841 window and the rail's right
  // edge, read in the window as the press measured them.
  const rail = { anchor: { x: 12, y: 40, width: 56, height: 56 }, edge: 80 };
  const windowLayer: Box = { x: 0, y: 0, width: 701, height: 841 };
  const panelSize = { width: 360, height: 276 };
  type MenuProps = React.ComponentProps<typeof MagicCreateMenu>;

  function renderMenu(props: Partial<MenuProps>, layer: Box | null = windowLayer, panel: typeof panelSize | null = panelSize) {
    const element = (next: Partial<MenuProps>) => (
      <MagicCreateMenu visible onClose={vi.fn()} onAction={vi.fn()} {...next} />
    );
    let tree: ReturnType<typeof renderer.create> | undefined;
    renderer.act(() => {
      tree = renderer.create(element(props), {
        createNodeMock: (node) => {
          const testID = (node.props as { testID?: string }).testID;
          if (testID === 'create-menu-layer' && layer) {
            return { measureInWindow: (done: (...box: number[]) => void) => done(layer.x, layer.y, layer.width, layer.height) };
          }
          if (testID === 'create-menu-popover' && panel) {
            return { measure: (done: (...box: number[]) => void) => done(0, 0, panel.width, panel.height) };
          }
          return null;
        },
      });
    });
    const update = (next: Partial<MenuProps>) => renderer.act(() => tree!.update(element(next)));
    return { tree: tree!, update };
  }

  const flat = (style: unknown): Record<string, unknown> => (
    Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : ((style ?? {}) as Record<string, unknown>)
  );
  const popoverOf = (tree: ReturnType<typeof renderer.create>) => tree.root.findAll((node) => (
    String(node.type) === 'view' && node.props.testID === 'create-menu-popover'
  ));
  const scrimsOf = (tree: ReturnType<typeof renderer.create>) => tree.root.findAll((node) => (
    typeof node.type === 'string' && flat(node.props.style).backgroundColor === themes.dark.dim.color
  ));

  it('holds itself to a short window, a Galaxy S24 held sideways, and scrolls its choices under the heading', () => {
    // 360pt tall: with Templates under the two tiles the panel is about 356pt,
    // more than the room between the window's bars and the menu's margins.
    const shortWindow: Box = { x: 0, y: 0, width: 780, height: 360 };
    // The room: the window less its bars (24pt each in this suite) and the menu's margins.
    const room = 360 - 24 - 24 - 2 * appTheme.spacing.compact;
    // Measured as the panel lays out under its cap.
    const { tree } = renderMenu({ beside: { anchor: { x: 12, y: 150, width: 56, height: 56 }, edge: 80 } }, shortWindow, { width: 360, height: room });
    const [panel] = popoverOf(tree);
    const style = flat(panel.props.style);
    expect(style.maxHeight).toBe(room);
    // Placed inside that room, from its top, rather than past the window's foot.
    expect(style.top).toBe(24 + appTheme.spacing.compact);
    const [choices] = panel.findAll((node) => String(node.type) === 'scroll-view' && node.props.testID === 'create-menu-popover-choices');
    expect(choices.props.style).toMatchObject({ flexShrink: 1 });
    expect(choices.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Templates')).toHaveLength(1);
    // The heading and its close button stay above the scroll.
    expect(choices.findAll((node) => node.props.accessibilityLabel === 'Close create menu')).toHaveLength(0);
  });

  it('opens beside the navigation, level with the Create control, and grows from it', () => {
    const { tree } = renderMenu({ beside: rail });
    const [panel] = popoverOf(tree);

    expect(flat(panel.props.style)).toMatchObject({
      position: 'absolute',
      // The rail's edge and a margin: the navigation stays in view, not covered.
      left: 80 + appTheme.spacing.compact,
      top: 40,
      width: 360,
      // Its leading edge, level with the control's centre.
      transformOrigin: [0, 28, 0],
    });
    // A menu, not a sheet: nothing dims the window behind it.
    expect(scrimsOf(tree)).toHaveLength(0);
  });

  it("places the control in the menu's own layer, wherever the window's origin is read from", () => {
    // Android reads a window from below its status bar: the layer and the
    // control both come back 24pt higher, and the menu still meets the control.
    const { tree } = renderMenu(
      { beside: { anchor: { ...rail.anchor, y: rail.anchor.y - 24 }, edge: rail.edge } },
      { ...windowLayer, y: -24 },
    );

    expect(flat(popoverOf(tree)[0].props.style)).toMatchObject({ left: 88, top: 40, transformOrigin: [0, 28, 0] });
  });

  it('waits out of sight until it has been measured, then takes its place', () => {
    const { tree } = renderMenu({ beside: rail }, windowLayer, null);
    const [panel] = popoverOf(tree);
    expect(flat(panel.props.style)).toMatchObject({ opacity: 0 });
    expect(flat(panel.props.style).left).toBeLessThan(-1000);

    renderer.act(() => panel.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, ...panelSize } } }));

    expect(flat(popoverOf(tree)[0].props.style)).toMatchObject({ left: 88, top: 40, opacity: 1 });
  });

  it("offers the sheet's choices in the sheet's words, held the same while one opens", () => {
    // What a screen reader and a finger meet: roles, names, hints and states.
    const reading = (tree: ReturnType<typeof renderer.create>) => tree.root
      .findAll((node) => typeof node.type === 'string' && (
        node.props.accessibilityRole !== undefined || node.props.accessibilityLabel !== undefined
      ))
      .map((node) => ({
        type: node.type,
        role: node.props.accessibilityRole,
        label: node.props.accessibilityLabel,
        hint: node.props.accessibilityHint,
        live: node.props.accessibilityLiveRegion,
        text: typeof node.props.children === 'string' ? node.props.children : undefined,
      }));
    const words = (tree: ReturnType<typeof renderer.create>) => tree.root
      .findAll((node) => node.type === 'text')
      .map((node) => node.props.children);
    const tileStyle = (tree: ReturnType<typeof renderer.create>, label: string) => flat(
      tree.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === label).props.style,
    );

    const sheet = renderMenu({ chosen: 'post' }).tree;
    const beside = renderMenu({ beside: rail, chosen: 'post' }).tree;

    expect(reading(beside)).toEqual(reading(sheet));
    expect(words(beside)).toEqual(words(sheet));
    expect(words(beside)).toEqual(expect.arrayContaining(['Create or publish', 'Generate', 'Post']));
    for (const label of ['Generate', 'Post']) {
      const { width: _sheetWidth, ...sheetTile } = tileStyle(sheet, label);
      const { width: _besideWidth, ...besideTile } = tileStyle(beside, label);
      expect(besideTile).toEqual(sheetTile);
    }
  });

  it('closes on a touch outside as the finger lands, and from its close button', () => {
    const onClose = vi.fn();
    const { tree } = renderMenu({ beside: rail, onClose });
    const outside = tree.root.find((node) => (
      String(node.type) === 'pressable' && node.props.accessible === false && typeof node.props.onPressIn === 'function'
    ));

    renderer.act(() => outside.props.onPressIn());
    expect(onClose).toHaveBeenCalledTimes(1);
    renderer.act(() => tree.root.findByProps({ accessibilityLabel: 'Close create menu' }).props.onPress());
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('becomes the sheet when the navigation it hung from goes, and back, in one Modal host', () => {
    const { tree, update } = renderMenu({ beside: rail });
    expect(popoverOf(tree)).toHaveLength(1);

    // A fold to a phone's width with the menu open: no control to hang from.
    update({ beside: null });
    expect(popoverOf(tree)).toHaveLength(0);
    expect(scrimsOf(tree).length).toBeGreaterThan(0);
    expect(tree.root.findAll((node) => node.type === 'text' && node.props.children === 'Create or publish')).toHaveLength(1);

    update({ visible: false, beside: null });
    expect(tree.toJSON()).toBeNull();
  });

  it('draws nothing while closed', () => {
    const { tree } = renderMenu({ beside: rail, visible: false });
    expect(tree.toJSON()).toBeNull();
  });
});

describe("the create menu's motion beside the navigation", () => {
  it("grows in on the menus' spring and leaves faster than it came", () => {
    expect(createMenuPopoverMotion({ opening: true, reducedMotion: false })).toEqual({
      kind: 'spring',
      ...appTheme.motion.spring.menu,
    });
    expect(createMenuPopoverMotion({ opening: false, reducedMotion: false })).toEqual({
      kind: 'timing',
      duration: appTheme.motion.duration.menuExit,
    });
    // The spring is at rest by about 200 ms; the exit is over in 110.
    expect(appTheme.motion.duration.menuExit).toBeLessThan(200);
  });

  it('fades in and out in place under Reduce Motion', () => {
    for (const opening of [true, false]) {
      const motion = createMenuPopoverMotion({ opening, reducedMotion: true });
      expect(motion).toEqual({ kind: 'fade', duration: 120 });
    }
  });
});
