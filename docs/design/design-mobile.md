# Magicbooklet Mobile Design System

Audience: designers, engineers, and AI agents working in the Expo/React Native app at `ugc-mobile/**`.

Read this before editing mobile UI. It covers what each token, primitive and screen pattern is for, and which rules the tests enforce. The values themselves live in code (`lib/theme.ts`, `components/ui.tsx`), and code wins wherever the two disagree.

Rewritten against the code on 2026-09-24 (app 0.1.6). The reasoning behind the original rules is in [ui-consistency-research-2026-06-14.md](./ui-consistency-research-2026-06-14.md). Most of what follows was shaped by the HIG audit recorded in [docs/archive/hig-alignment-2026-08-27.md](../archive/hig-alignment-2026-08-27.md).

## Purpose

Magicbooklet mobile should feel like a premium AI creator studio in your pocket, in the phone's own light or dark appearance: fast, media-led, touch-friendly, polished, and calm enough that creators can move from idea to output without fighting the interface.

The app can be visually rich, but the system underneath must be strict. Addictive and beautiful mobile apps work because they repeat familiar patterns: predictable tabs, consistent typography, obvious primary actions, clear progress, rewarding results, and low-friction recovery.

## References

- **Apple's Human Interface Guidelines come first.** Mobile UI is held to them, and the numeric floors are tests (see [What the tests enforce](#what-the-tests-enforce)).
  - The HIG pages are client-rendered.
  - The full text of any chapter is JSON at `developer.apple.com/tutorials/data/design/human-interface-guidelines/<page>.json`.
- **Look for a native API before building a behaviour** (`AGENTS.md`). Examples:
  - UIKit's zoom transition opens the reel on iOS.
  - The platform's own sheets, pickers and haptics come before anything drawn in JavaScript.
- [Material Design 3](https://m3.material.io/): Android conventions and the 48dp touch rhythm.
- [Pinterest Gestalt](https://gestalt.pinterest.systems/): media-led surfaces stay consistent through shared components, tokens and language.
- [CapCut](https://www.capcut.com/): creator tools packaged as quick starts and obvious entry points.
- Habit-forming apps such as Instagram, TikTok, Duolingo and Calm: clear reward loops, immediate feedback and repeatable navigation. Never their dark patterns, anxiety loops, or gesture-only controls.

## Product North Star

The first impression should say:

- "This is a serious creator tool."
- "I can make something quickly."
- "My work, credits, and next action are obvious."
- "The app looks cinematic, but it will not surprise me."

Every screen should support one of these jobs:

- Start creating.
- Review or continue a generation.
- Browse, save and discuss community work.
- Publish a post with a recipe, or unlock someone else's recipe.
- Manage profile, credits, and settings.

If a surface does not support one of these jobs, it should be simplified or moved deeper.

## Design Language

### Personality

Use this tone:

- Premium and cinematic: obsidian on dark, warm paper on light. The reel stays dark in both.
- Confident rather than loud.
- Media-first rather than form-first.
- Friendly enough for first-time creators.
- Tool-like enough for repeat users.

Avoid:

- Random neon decoration.
- Marketing hero sections before useful actions.
- Tiny labels that make controls feel mysterious.
- Too many competing gradients.
- Screens where every card wants to be the hero.

### Visual Model

Use a layered studio model:

1. Background: the app canvas, true black or warm paper.
2. Panels: a real step away from the canvas, lighter on dark and a tinted fill on paper.
3. Cards: repeatable work units with media, title, metadata and action.
4. Accents: the tool colours (image, video, motion, workflow, commerce) and coral.
5. Primary actions: high-contrast, easy to reach, stable wording.

Gradients are for the primary create moment, tool identity, media placeholders, and the shades that protect text over pictures. They are never a substitute for hierarchy.

## Source Files

Use the shared layers before writing anything local:

- **Tokens:** `lib/theme.ts`, which holds both palettes and the static tokens.
  - Read it through `useAppTheme()` in `lib/theme-context.tsx`.
  - The scheme is resolved in `lib/appearance.ts`.
- **Primitives:** `components/ui.tsx`.
- **Motion:** `lib/motion.ts` (`MotionView`, `usePressMotion`, `useReducedMotion`, `useOverlayPresence`).
- **Haptics:** `lib/haptics.ts`.
- **Geometry:** `lib/hit-target.ts` for touch reach, `lib/safe-area.ts` for insets, `lib/tab-bar-layout.ts` for the dock's metrics, `lib/window-class.ts` for the window's class and the one two-pane rule (`windowHoldsTwoPanes`), `lib/app-shell-layout.ts` for the navigation's form and the content frame, `lib/side-rail-layout.ts` for the side rail's column.
- **Chrome:** `components/magic-tab-bar.tsx` (the dock, and the side rail and sidebar it draws through `magic-side-rail.tsx`), `magic-create-menu.tsx`, `home-side-menu.tsx`, `top-scrim.tsx`.
- **Overlays:** `components/overlay-host.tsx`, `action-sheet.tsx`, `dialog.tsx`, `sheet-chrome.tsx`, `native-menu.tsx` (the ••• menus; Android's is drawn by `anchored-menu.tsx`).
- **Feeds and media:**
  - `components/feed-card-shell.tsx`, `home-feed-card.tsx`, `reel-chrome.tsx`;
  - `media-zoom.tsx` with `lib/apple-zoom.ts`;
  - `letterbox-bands.tsx`, `skeleton.tsx`, `reveal.tsx`, `save-heart.tsx`.

When touching a mobile screen, move the touched surface onto these shared files. Do not invent a local style system.

## What the tests enforce

The guards below fail the mobile suite, so a red guard is a real violation: fix the control, never the threshold. Adopting a further HIG rule means extending a guard, so every later screen inherits it.

| Test | Holds |
| --- | --- |
| `hig-type-and-contrast.test.ts` | 11pt minimum type, 4.5:1 contrast for text on every panel in both schemes, 44pt hit regions, no `fontWeight` on a display variant |
| `hig-dynamic-type.test.tsx` | Text always follows the OS text size, within each tier's cap |
| `hig-icon-size.test.ts`, `hig-icon-weight.test.tsx` | Icon sizes come from the ramp; one stroke weight app-wide |
| `hig-corner-radius.test.ts` | Radii come from the token scale (Radius below); rounded rectangles draw the continuous corner, capsules and circles do not |
| `hig-shared-controls.test.tsx` | The segmented control and the button slots behave as [Segmented control and buttons](#segmented-control-and-buttons) says; no screen draws a segmented control of its own (read through TypeScript's parser: a capsule tab or radio, or a capsule track of choices whose role, state or fill follows the choice) |
| `theme-color-literals.test.ts` | No raw colour outside the `EXEMPT` list |
| `theme-palette-parity.test.ts` | The light and dark palettes carry the same names |
| `motion-token-compliance.test.ts` | Press opacity and springs come from the theme; every timing names its easing |
| `hig-vocabulary.test.ts` | Haptics go through `lib/haptics.ts`; ellipses are the `…` character |
| `feed-render-cost.test.ts` | The drawing rules in [Feeds and the reel](#feeds-and-the-reel) |
| `bundle-shaping.test.ts` | Icons and fonts imported one module at a time |
| `hig-<surface>.test.ts(x)` | The fixes each surface's audit made: home, collections, profile, post composer, post details, alerts, auth, onboarding, navigation chrome, modality, full screen, branding, create hub, generative creation, edit profile |

## Tokens

`lib/theme.ts` is the single source of truth, in two layers:

- **Scheme tokens** (`colors`, `semantic`, `state`, `shadow`, `dim`, `tabBar`):
  - They exist once per scheme and are read through `useAppTheme()` (`lib/theme-context.tsx`).
  - Never read a colour from a module constant. React Compiler memoises it for the life of the process, so it would not redraw on a scheme switch. `appTheme` carries no colours at all.
- **Static tokens** (`radii`, `spacing`, `type`, `typeScale`, `icon`, `touch`, `opacity`, `motion`) are the same in both schemes and read from `appTheme` anywhere, module scope included.

### Color

The app follows the phone's appearance, and Settings → Appearance can hold System, Light or Dark (`lib/appearance.ts`). Both palettes carry exactly the same names; `theme-palette-parity.test.ts` holds them in step and `hig-type-and-contrast.test.ts` sweeps both for 4.5:1.

Core (dark · light):

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `app` | `#000000` | `#fdfbf8` | Root ground |
| `background` / `page` | `#070708` | `#fbf8f4` | Screen background |
| `panel` | `#151518` | `#f2ede6` | Cards and sheets |
| `panelSoft` | `#1f1f24` | `#ece6de` | A step further from the page |
| `surface` / `surfaceStrong` | ivory 6% / 10% | ink 4% / 7% | Soft raised fills, chips |
| `surfaceInset` | `#0b0b0d` | `#ffffff` | Inputs, wells, segmented-control tracks |
| `surfaceInverse` + `textInverse` | ivory + ink | ink + ivory | The inverted pill |
| `border*` | ivory 7 / 12 / 22% | ink 7 / 12 / 22% | Hairlines |
| `text` · `textSecondary` · `muted` · `faint` | `#fff8ed` · `#ddd6cc` · `#aaa39b` · `#8d8780` | `#1c140f` · `#3f3731` · `#5f5750` · `#675e56` | Type ramp |
| `mediaPlaceholder` | `#050506` | `#ece6de` | The ground a picture loads onto |
| `scrim` | black 58% | ink 32% | Behind a bottom sheet |

**Coral** comes in two tokens:
- `primary` is coral as a foreground: text, icons, borders and thin marks such as progress bars, dots and underlines. It is `#ff7a59` on dark and `#a83d1c` on light.
- `primaryFill` is coral as a surface: buttons and the selected segment. It is bright `#ff7a59` in both schemes, always with `onPrimary` ink (`#1a0d08`, 7.4:1). `primaryFillPressed` is its pressed step.
- They are separate because the bright coral is only 2.4:1 as text on paper.

**Tool accents** (`image`, `video`, `motion`, `workflow`, `amber`/`commerce`) and **semantic tones** (`info`, `success`, `warning`, `danger`) follow the same split: pastel on dark, deep on light, for text and marks.
- A *solid* accent fill uses `accentFill(accent)` with `onAccentFill(accent)`, the bright set, in both schemes.
- A wash is the scheme's accent at low alpha: `hexWithAlpha(theme.colors.image, 0.12)`.

**Over pictures**, text, icons, scrims and chips drawn on a photo or video frame use `mediaColors` (`onMedia`, `mediaScrim`, `mediaChip`, `mediaGround`, `mediaTrack` for the reel progress line's unplayed part…). They are identical in both schemes, because the picture decides what sits on it. A component drawn entirely over a picture (a grid tile's state chip, an Explore pin) takes `themes.dark` outright.

**Surfaces that stay dark in both schemes** are the reel (`app/viewer.tsx`), the zoom flight, the media lightbox and onboarding.
- Each is wrapped in `<ThemeScope scheme="dark">`, with a light-content status bar while in front.
- Sheets the reel opens (actions, comments, unlock) return to the app's scheme through `AppSchemeScope`.

Rules:

- Colours come from `useAppTheme()`, `mediaColors`, or `accentFill`. A raw colour literal fails `theme-color-literals.test.ts` unless its file is listed in that test's `EXEMPT` map, with the reason the colour is the point.
- Elevation in light mode is a fill step plus a hairline, never a new shadow. A shadow on scrolled content costs iOS an offscreen pass every frame. The shadow tokens keep the same shapes in both schemes, at a third of the weight on paper.
- Use one accent per screen section unless the screen is a launcher.
- Never place muted text on low-contrast gradients.

### Typography

Two faces:

- **Display: Bricolage Grotesque**, loaded from the bundle in the root layout, weights 700 and 800 only.
  - It carries the titles, the numbers and the wordmark (`BrandLockup`).
  - Until it loads, the launch splash stays up, so the first screen never swaps fonts in view. That is the native splash, then the short sting that continues it from the same picture (`components/launch-splash.tsx`), which also covers the app until its first screen is on screen.
  - The screens render under the splash before it loads, and on Android text drawn then keeps the system font until it is drawn again. `AppText` draws its display roles anew once the face is in (`lib/display-font-ready.ts`, marked by the root layout). A raw `Text` that spreads a display role does not: use `AppText` for any title a screen can draw at launch.
- **Everything else: the system font** (San Francisco, Roboto), so running text, labels and buttons match the OS and scale with it.

Roles (`appTheme.type`):

| Role | Size / line | Face | Use |
| --- | --- | --- | --- |
| `display` | 36 / 42 | Bricolage 800, tracking −0.6 | Rare hero moments: the welcome screen, a large empty state |
| `pageTitle` | 30 / 36 | Bricolage 800, −0.3 | Screen title, once per screen |
| `sectionTitle` | 22 / 28 | Bricolage 800, −0.1 | Grouped content |
| `cardTitle` | 18 / 24 | Bricolage 700 | Cards and panels |
| `metric` | 34 / 40 | Bricolage 800, −0.3 | Balances and stats |
| `body` | 16 / 24 | System 400 | Running text |
| `bodySm` | 14 / 21 | System 400 | Compact explanatory copy |
| `label` | 13 / 18 | System 700 | Form labels, small controls |
| `button` | 15 / 20 | System 700 | Buttons |
| `caption` | 12 / 17 | System 600 | Metadata only |

Rules:

- Use `AppText` with a variant rather than restyling type inline.
- **Never give a display variant a `fontWeight`.** Each display role names its weight through the font file and sets `fontWeight: '400'`. Asked for another weight, iOS ignores it but Android drops the face altogether and draws the system font.
- **Dynamic Type is always on**, capped per tier (`appTheme.typeScale`):
  - titles and metrics follow the OS setting up to 1.35×;
  - controls and metadata up to 1.6×;
  - running text up to 2×.
  `AppText` applies its variant's cap; opting out fails `hig-dynamic-type.test.tsx`.
- **Headers:** `display` and `pageTitle` are announced as headers automatically. Pass `heading` for any other heading.
- **Truncated text isn't selectable.** Text with `numberOfLines` stops being selectable, because Android draws selectable text past its truncation.
- **Letter spacing and case:**
  - The tracking on the display roles belongs to the face; don't add letter spacing anywhere else.
  - Use sentence case. All caps is only for a one-to-three-word `Kicker`.
- **Adding a font:** import each weight from its own module (`@expo-google-fonts/<family>/<weight>`) and take `useFonts` from `expo-font`. Every font the bundle requires ships inside the app binary.

### Spacing

A 4pt base with an 8pt rhythm, named by role (`appTheme.spacing`):

| Token | Value | Use |
| --- | --- | --- |
| `unit` | 4 | The base step |
| `compact` | 8 | Tight icon/text gap |
| `gap` | 12 | Default gap inside a component |
| `screen` | 16 | Screen horizontal padding |
| `card` | 16 | Card padding |
| `panel` | 20 | Large panel padding |
| `section` | 32 | Between sections (`Screen` applies it) |
| `page` | 48 | Large vertical separation |

Rules:

- No arbitrary values such as `gap: 13`, `padding: 19` or a new 18pt screen margin.
- Scroll padding goes in `contentContainerStyle`.
- Tab roots reserve the dock's height from `getMagicTabBarMetrics` (`Screen insideTab` does it).

### Radius

Three shapes on one scale, the web's too (`design-web.md` → Radius), drawn as Apple draws them (the HIG's Buttons chapter; SwiftUI's `Capsule` and `RoundedRectangle`, and iOS 26's `ConcentricRectangle`). Until November 2026 the app drew 36 radii, 263 of them as bare numbers.

- **Capsule** (`pill`): anything pressed on one row (buttons, chips, segmented controls and their thumbs, toggles, search fields, the creator bar with its settings chip and Generate, Enhance, the dock's tabs) and every circle (icon buttons, avatars, badges, dots, progress tracks). Rows in a vertical stack (menu and drawer rows, list rows, a grid of options) are rounded rectangles, as the HIG prefers for a stack.
- **Fixed**, the outermost container's own step, by its size (table below).
- **Concentric**, a shape nested 12pt or less inside a rounded container: the container's radius less the gap, snapped to a step and never under 8, so the two curves share a centre. Write it from the tokens: the Android menu's rows are `MENU_RADIUS - MENU_PADDING`, 20 less 4. A bar of capsules on one row, such as the creator's, is a capsule itself.
- **A capsule whose label can wrap** takes half its minimum height as a fixed radius instead of `pill` (`xl` on a 48pt control), so it is a capsule on one line and grows into a rounded rectangle, not a stadium that cuts its words, when a large text size wraps the label. Enhance does; its label is also capped at the control tier.

| Token | Value | Use |
| --- | --- | --- |
| `xs` | 8 | Tiny thumbnails, icon wells inside a field |
| `sm` | 12 | Compact rows and fields, thumbnails, option cells, a field inside a section |
| `md` | 16 | Inputs, notices, list rows, tiles, feed and Explore media |
| `lg` | 20 | Sections, standard cards and large tiles, media frames |
| `xl` | 24 | Panels and cards that stand alone, dialogs, the top corners of sheets |
| `pill` | 999 | Capsules and circles |

The web's 32 step (its bars of capsules held 8px in) has no app token yet: add `xxl` with the first app surface that needs it.

Every uniformly rounded rectangle declares iOS's continuous corner (`borderCurve: 'continuous'`, which Android ignores). Capsules and circles keep circular ends, so a capsule matches the circles beside it and a placeholder the avatar it stands in for (`SkeletonBone` chooses by its radius). SwiftUI's own `Capsule` defaults to continuous ends; the app keeps them circular. React Native puts the continuous corner on the fill; a visible border on a view that does not clip is stroked circular, within a fraction of a point at these radii, and per-corner radii (a sheet's top corners) are drawn circular whatever `borderCurve` says, so they need none (`RCTViewComponentView.mm`).

A radius is a token, the `/ 2` of a size (never of a token), or an expression of tokens, never a number. `__tests__/hig-corner-radius.test.ts` reads `app/`, `components/` and `lib/` through TypeScript's parser and holds every `border*Radius` (logical corners included), every `radius`, `mediaRadius` and `cornerRadius` handed to a component, and every `*_RADIUS` constant to that, every uniform rounded rectangle to its curve and every capsule or circle to no continuous one. Its counted exceptions: the aspect-ratio mark; the Android zoom flight's animated clip; `MediaPreview`'s picture with its fallback and its player's frame (expo-image takes no `borderCurve`, so the three keep one circular corner and no state changes shape); the unlock page's player frame, which takes the still's place; and the remix row's poster.

### Elevation

Dark surfaces separate by fill and hairline first. `theme.shadow` holds shadows by role (`panel`, `floating`, `sheet`, `drawer`, `dock` for surfaces that float over content), and they are drawn at a third of the weight on paper.

Rules:

- **No box shadow on anything that scrolls.** iOS renders it with an offscreen pass every frame. Feed cards are flat.
- **The create disc uses a path shadow over its opaque coral fill, not `boxShadow`.** React Native computes a shadow path only over an opaque background.
- Don't write shadow strings inline.

### Motion

Motion explains a change of state; it is never decoration. The tokens are in `appTheme.motion`:

- **Durations:** `navigation` 140 ms, `navigationSwell` 90, `state` 180, `reveal` 360. Every timing names its easing.
- **Springs over eased curves:**
  - `pressIn` is close to critically damped, so a surface lands under the finger at once.
  - `release` is underdamped, so it settles back with a small visible rebound.
  - `panel` is for drawers and sheets, damped enough that a 360pt panel never overshoots its edge.
  - `navigationSettle` settles the dock's selection.
- **Press scales:** controls 0.9, buttons 0.96, cards 0.975. A 1–2% change reads as nothing under a thumb.
- Use `usePressMotion`, `MotionView`, `useSpringState` and `useOverlayPresence` from `lib/motion.ts` rather than new animation code.
- **Reduced motion** (`useReducedMotion()`) swaps travel for a fade or a cut. Tab switches drop their animation, and `SaveHeart` becomes a plain swap.
- **List entrances:** `Reveal` fades a list's first page into place once, at mount. Recycled cells never replay it.
- **Opening the reel:** a tile opens it with UIKit's zoom transition on iOS (`Link.AppleZoom`, `lib/apple-zoom.ts`) and with the zoom flight in `components/media-zoom.tsx` elsewhere. The reel's chrome draws inside the zoom window, so the hand-over changes no pixel. On iOS the picture leads: the reel's black comes in behind it between 0.5 and 0.85 of the push's progress (`AppleZoomOpenGround`), as on Expo SDK 55, where on SDK 58 it had come up solid with the reel's first frames (2026-12-09). On a wide window the Details panel's ground comes in with it, and the panel's page, which is solid, waits with Back for the push to have crossfaded to the reel (`lib/viewer-top-controls.ts`). Until the black is whole the bands show UIKit's own ground, white for a frame or two in the light scheme. The source and viewer must agree on the uncropped media aspect ratio. When descriptor dimensions are missing, `StableMediaImage` records the native decoded dimensions in a bounded URL-keyed cache; both ends use `useDecodedImageAspectRatio` as their fallback, without resizing the feed crop. This retains Expo Router’s installed native zoom binding. Verified on iOS 26.4 with the square “Have the woman wave” creation: before the fallback, its opening crossfade overlapped differently scaled pictures; after a fresh reload, frame-by-frame opening and Back recordings show aligned pictures. Android’s existing flight remains the fallback; this change was not device-verified on Android.

### Haptics

`haptic.select`, `light`, `soft`, `medium`, `success` and `error` from `lib/haptics.ts` are the whole vocabulary. On Android each maps to an OS constant (`ANDROID_EFFECTS`).
- Use them for selection changes, save, generate, publish and errors.
- Never on scroll or on every tap.

## Icons

Use `lucide-react-native`. A Babel plugin rewrites each import to that icon's own module.

- **Sizes** come from `appTheme.icon`, stepped to sit beside the type ramp:
  - `xs` 14 beside `caption`;
  - `sm` 16 beside `label` or `bodySm`;
  - `compact` 18 beside `body`;
  - `default` 20 for a glyph alone in a row (a chevron, a row's trailing control);
  - `feature` 24 beside `sectionTitle`, and for `IconButton` (Back, Close, ⋮);
  - `hero` 32 for hero and empty states.

  A size off the ramp fails `hig-icon-size.test.ts`.
- **Stroke:** one weight for the whole set, 2.2. The `LucideProvider` in the root layout sets it once, so call sites pass a size and never a stroke.
- **Labels:** icon-only buttons need an `accessibilityLabel`. Pair unfamiliar icons with text.
- **Selected state** shows through colour, fill, background or a badge, never a different icon family.
- **Metaphors:**
  - Home `Home`, Explore `Compass`, Alerts `Bell`, Profile `User`.
  - Create `Plus`, `Sparkles`, `WandSparkles`.
  - Image `Image`; video `Play`, `Video`; motion `Rocket`.
  - Community `Heart`, `MessageCircle`, `Share2`.
  - Account `Settings`, `Wallet`, `Crown` (credits).
  - Navigation `ChevronLeft`, `ChevronRight`, `X`.

## Accessibility And Touch

- **Hit regions:** 44 × 44pt minimum (`MIN_HIT_TARGET_PT`).
  - A control drawn smaller extends its reach with `verticalHitSlop()` from `lib/hit-target.ts`.
  - `appTheme.touch` sizes controls at 48 by default and 56 when roomy, which also meets Material's 48dp.
- **Contrast:** 4.5:1 for text on every panel surface, in both schemes.
- **Text size:** it scales with the OS; see Typography.
- **VoiceOver and TalkBack:**
  - Label icon buttons.
  - Give an `accessibilityHint` where the result isn't obvious.
  - Announce headers.
  - Expose selected and disabled state.
- **Reduce Transparency:** the dock turns it into an opaque fill on iOS.
- **Keyboard:**
  - Screens that take input use `Screen keyboardAware`, and forms keep taps with `keyboardShouldPersistTaps="handled"`.
  - A sheet with a text field renders through the overlay host, because Android reports no keyboard height inside a React Native `Modal`.
  - Focus order follows visual order.
- **Text over pictures:** it sits on a shade (`mediaColors`, the caption scrim). Critical copy never goes on noisy media.
- **Selectable text:** errors, IDs and prompts are selectable where useful.

## Navigation Model

### The dock

In a window under 600pt wide, every phone held upright, `components/magic-tab-bar.tsx` draws a floating dock with five places: Home, Explore, the coral Create disc, Alerts and Profile.

- Labels are always visible. The active tab takes the coral tint, and Alerts carries the unread badge.
- **iOS** draws the dock in Liquid Glass where the OS has it, and otherwise a fill tinted from the content behind it. It honours Reduce Transparency.
- **Android** draws its own opaque dock.
- The dock **hides, never unmounts,** while the Create workspace is up. A blur view torn down mid-fade crashes.
- Credits (`(tabs)/pricing`) is a tab route with no dock button. The credits pill in Home's top bar opens it.
- Don't add a destination to the dock without removing one.

### The side rail and the sidebar

From 600pt wide the navigation stands at the left of the tab screens in place of the dock. `lib/app-shell-layout.ts` picks the form, and `MagicTabBar` draws it through `components/magic-side-rail.tsx`. Under 600pt it is the dock, exactly as above: phones held upright never change.

- **The rail**, 80pt wide, from 600pt: an unfolded foldable, a tablet in split view, a phone held sideways (too short for the sidebar's list, and the dock would take a quarter of its height). Each icon has its one-word label under it, as in Material's navigation rail, where the window has room for it (spacing, below).
- **The sidebar**, 216pt wide, from 768pt wide and 480pt tall: a tablet either way up. The labels sit beside the icons, as on the web's sidebar. The button at its head folds it to the rail and opens it again, and the choice is kept on the device (`lib/sidebar-preference.ts`). A window too narrow for the sidebar shows the rail whatever the choice.
- Both hold the same controls in the same order: the sidebar's fold button, Create with its running ring, Home, Explore, Alerts with its badge, Profile, and at the foot the side menu's button. Create leads, as a rail's main action does in Material. Its menu holds the dock's choices, opened beside the control instead of from the foot of the window (Create menu below).
- **The side menu's button stays at the foot** (W3, 2026-12-03). Beside the rail or the sidebar, Home's and Explore's headers draw no menu button: the foot's is the one way in, so the window never shows two. The foot, not the head, for three reasons. The web's sidebar pins its secondary link (Help & feedback) at its foot, and the side menu holds the same kind of place. The head already holds the fold button and Create, the rail's main action. On a tablet held sideways the foot is where a thumb rests. Material puts a rail's menu at its head, where it opens a drawer standing in for the rail; this one holds the places the rail does not.
- **One column at two widths** (`lib/side-rail-layout.ts`). The icons keep their place when the sidebar folds: only the surface's width and the labels change, the labels crossfading over 240ms opening and 200ms folding, and a cut under Reduce Motion. The screen beside it is laid out once for its new width, at the start.
- **The spacing fits the window** (`sideRailColumn`). The column takes the roomiest of four spacings that fits between the top the screens beside it start under (`resolvedTopInset`) and the system's bar at its foot as reported (`reportedBottomInset`: the dock's Android floor of 48 is for a bar that floats over the content, and the rail does not). Places stand 64pt apart, then 56, then 48 without the labels under the icons, then 44 with no space at either end. A tablet gets 64. A phone held sideways gets 48 (the Pixel 9a, 923 × 411) or 44 (a Galaxy S24, 780 × 360), and every control, the menu at the foot included, is on screen with no scroll. Every control is 44pt or more in every spacing, a screen reader names each place by its label in all of them, and the sidebar keeps its labels beside the icons.
- **What covers it:** Create's workspace keeps the whole window (`CoversNavigation` in `app/(tabs)/creator.tsx`) and hides the rail the dock's way: invisible and inert, never unmounted. The routes that cover it are one list, `TAB_ROUTES_COVERING_NAVIGATION` (`lib/app-shell-layout.ts`), which the tabs layout reads for each scene's margin and for the bar's `hidden`, and which the frame guard holds to the routes that draw `CoversNavigation`. Pushed screens, the reel, sheets, the create menu and the side menu all open over the whole window.
- The edge drag that opens the side menu starts at the screen's edge beside the rail, not on the rail.
- TalkBack reads the rail before the screen. The rail's view stands 1pt above the window because Android orders siblings by their left edge, then their top, and the screens' container is as tall as the rail and wider.
- **Why not the platform's own:**
  - React Navigation's `tabBarPosition: 'left'` sets every scene beside the bar, Create's included, so Create could not cover it without laying every mounted scene out again at each open.
  - Expo Router's native tabs offer UIKit's sidebar (`sidebarAdaptable`, through react-native-screens 4.23), but only on iPadOS. They have no Material navigation rail on Android, and they would replace the dock on phones too, with no room for the Create disc and its ring.
  - So the rail is JavaScript, and it ships by OTA.

### The content frame

Tab screens are laid out in the **content frame**, the room the navigation leaves them, never in the window. `lib/app-shell-layout.ts` answers it (`appShellFor`): the navigation's form, the width it takes at the side, the frame, and the room a tab screen keeps free at its bottom (`tabContentBottomRoom`, the dock's own numbers beside the dock). The tabs layout provides it, and a screen reads it with `useContentFrame()` (`lib/use-content-frame.tsx`); `useReadableColumn` and `Screen` read it too. Outside the tabs (a pushed screen, the reel, a sheet) the frame is the window, less its side insets (below).

- Beside the dock the frame is the whole window less its side insets. Beside the rail or the sidebar it is the window less their width, which includes the left safe-area inset they pad, and less the right inset. A tab screen there keeps only the bottom inset free at its foot (`tabContentBottomRoom`).
- **The side insets** (W8, 2026-12-04). One rule for both sides of a wide or turned window: the room a screen lays out in is the window less `insets.left` and `insets.right` (a camera cutout turned to a side: 54pt on the Pixel_9a emulator's phone; the iPhone Duo's 84pt column on the right of both screens). Whatever a person presses or reads stands inside them; a picture, a backdrop or a panel's ground may run under them. Where both are 0, every phone held upright, nothing moves.
  - The shell holds it (`SideInsets`, `sideInsetsFor` in `lib/app-shell-layout.ts`): the window still decides the navigation and the class of layout, the insets only take room from the frame (`frameLeft`, `frameRight`), and the tabs layout gives a tab's scene both margins (`tabSceneMarginLeft`, `tabSceneMarginRight`), so Home's context rail and comments panel, Explore and the rest start inside the right inset.
  - A screen drawn over the tabs keeps clear of the insets itself, reading them with `useScreenSideInsets()` (`lib/use-content-frame.tsx`; the root's `SideInsetsProvider` gives the window's to everything under it, and inside the tabs it answers none, the scene's margins having taken them): the reel's chrome and its Details panel (`reelPanelLayout` takes the right inset into the panel, whose ground runs to the edge), the zoom, a post's page, the creator page, search, sheets (`sheetPanelFrame`) and Create (its inputs and the result pane, `createPanes`).
  - A pushed screen whose root spans the window stands it inside them with `SideInsetArea` (`components/side-inset-area.tsx`, W7, 2026-12-04): its ground runs under them, what it lays out stands in the room, and `useScreenSideInsets()` answers none below it so a `Screen` inside does not take them twice. A list's or a scroll view's own padding reads `useScreenSidePadding(base)`. The composer, credit history, edit profile, support, onboarding, the sign-in wall, update-required, the profile media feed, the templates' screens and the not-found page do so, and the dock's Create menu sheet is held to the room (`createMenuSheetFrame`). `__tests__/screen-side-insets-coverage.test.ts` fails a route under `app/` that reads none of them, names no component that does, and is not on its list of routes that draw no screen.
- `AppShellProvider` (`lib/app-shell-provider.tsx`) provides it from the window, the left inset and the sidebar choice. `lib/use-content-frame.tsx`, which the screens import, has no native imports, so a screen's tests load it as it is.
- A tab screen still reads the window for the text size (`fontScale`) and the pixel density (`scale`), and for anything in the window's coordinates (`measureInWindow`). `__tests__/tab-screens-read-content-frame.test.ts` fails any other window read on a tab screen.
- What a tab screen opens over the whole window keeps the window: the reel and its zoom, sheets, menus, the side menu and the navigation itself (the dock, the rail, the sidebar).
- **Pushed screens stand beside the rail or the sidebar** (W7, 2026-12-04; the hub's W1b decision): where the window has either, the root Stack (`ShellStack`, `components/pushed-screen-shell.tsx`) stands a pushed screen (a creator's page, a post page, Settings, search, credit history, support) in the room the tabs have, with a header of its own there, and keeps the rail or the sidebar drawn beside it (`PushedScreenRail`), the tab it came from still selected. A press on the rail leaves the pushed screens for the tab pressed, in one action, so a screen's leave guard (edit profile's unsaved changes, a payout request being sent) stops it whole and asks. It stays through the pop back to the tabs (not onto Create, which covers the navigation), stands under a reel opened from the page, hidden on Android while the reel is up and never over an earlier reel brought back by Back, and stays drawn, taking no touches, under edit profile's sheet on iOS. Screens in the room read it as tab screens do (`useContentFrame`, `useReadableColumn`). The reel, Create's creators, the post composer (it holds a draft behind a leave guard, so no rail of tab presses stands beside it), onboarding, the sign-in wall and update-required keep the window (`ROOT_ROUTES_KEEPING_THE_WINDOW` in `lib/app-shell-layout.ts`), and so does edit profile on iOS, where it is a sheet. A phone's dock is unchanged.
- **What each tab draws in it** (W3, 2026-12-03):
  - Home: its 430pt column, centred, under a top bar without the menu button. Where the frame holds two panes (840 by 480 or more), the column and the context rail beside it, the pair centred (W2, 2026-12-03; Home below), and a post's comments in the rail's place while they are open (W4, 2026-12-03).
  - Explore: the header, the search bar, the filter chips and the sticky bar span the frame at its 8pt gutter. The title starts at the gutter, and the compact search button stands at the frame's right.
  - Profile: the grid spans the frame under the header's readable column, and the signed-out page is centred in it.
  - Alerts and Credits: the readable column, centred.
  - Skeletons, empty and error states, pull to refresh, the sticky headers and the floating notices (the undo notice, the new-posts pill) are laid out in the frame too, so nothing is drawn under the rail. A screen's room at its foot is `tabContentBottomRoom`.
- **Columns beside the sidebar, open and folded.** Folding the sidebar widens the frame by 136pt: 584 to 720 on a tablet held upright, 1064 to 1200 held sideways.
  - Explore keeps its count through the fold (three upright, five sideways), and its pins widen. In any window that holds the sidebar the count is taken from the frame the open sidebar leaves (`showcaseColumnCountWidth`), so it holds in every such window, not only the two tablets (W6). The masonry places each post in a column by height, so a new count would move every post. Upright, a fourth column at 720 would draw pins of 168, under the 180 floor. Sideways, a cell of 215 would give 1200 six pins of 189, but the count would then change as the sidebar folds.
  - Profile takes a column more (four to five upright, seven to eight sideways), keeping tiles of 130 to 140. Its grid keeps its order through a change of columns.
  - `__tests__/content-frame-rules.test.ts` holds both, and the frames a camera cutout insets: 777 beside a phone's rail held sideways, 989 and 1125 beside the emulator's tablet sidebar.

### Create menu

The disc opens two choices and one place to go, each with its description (`lib/create-menu-view-model.ts`):
- **Generate**: "Image, Video, and Motion" (Create until 2026-11-02, when the owner chose Generate: under the Create disc it read as the same word twice).
- **Post**: "Share finished media".
- **Templates**: "Anime Studio and more" (owner, 2026-12-22), a row under the two tiles as wide as both, with a chevron. The tiles are verbs, and this is a place named by its name, so it is no third tile.

Keep generating and publishing visibly different.

- **From the dock**, it is a sheet from the foot of the window, as it always was.
- **Beside the rail or the sidebar** (W3, 2026-12-03), the same panel opens as a menu at the Create control (`CreateMenuPopover` in `components/magic-create-menu.tsx`, placed by `placeMenuBeside` in `lib/anchored-menu-layout.ts`), as the web's hangs from its Create button from 768px.
  - It sits to the control's right, level with it and never over the navigation. It is 360pt wide at most and kept inside the window.
  - Its heading, choices, words and accessibility are the sheet's.
  - It grows from the control on the menus' spring, from 86% with a fade and its origin at the disc, and can be turned back at any point. It leaves faster (110ms). Under Reduce Motion, both are a 120ms fade.
  - No scrim: a touch outside closes it as the finger lands and reaches nothing below. Its close button, Android's back key and a choice close it too.
  - One Modal holds both forms, so a fold with the menu open keeps it open and changes only its form.
  - It is a menu at the control, not a sheet, because the control stands at the side. On a tablet, a sheet would rise at the far edge from the hand that pressed.

### Side menu

Home's menu button with the dock, and the button at the foot of the rail or the sidebar beside them, open a drawer (`components/home-side-menu.tsx`) with Invite & Earn, Recipe Sales, Unlocked recipes, Settings, and Help & Support. Templates left it, and the creators' toolbar, on 2026-11-28: no template is published, so it only ever opened "No templates yet"; its screens stay for links into them. Secondary destinations belong there or behind Profile, not in the dock.

On a phone the drawer is one scroll with Sign in or Sign out at its end. On a foldable or a tablet that button is a footer pinned under the rows, below a hairline, and the rows scroll between it and the status bar: held sideways a tablet is too short for the whole drawer, which cut the button in half at rest and scrolled the brand under the clock (Phase 0, 2026-12-01). There the last row runs under the footer (on a tablet held sideways, 800dp, Help & Support; on an unfolded foldable held sideways, 701dp, Settings too), so the drawer keeps the platform's scrollbar in view (`persistentScrollbar` on Android) to say the rows scroll: a row can end exactly at the hairline, with nothing cut to show there is more.

### Stack screens

These screens push over the tabs:
- `create/[tool]`, `post/new`, `post/[id]`, `viewer` (the reel);
- `creators/[username]`, `showcase/[id]`;
- `edit-profile`, `settings`, `blocked-users`, `help`, `invite`, `unlocks`, `unlock/[unlockId]`, `credit-history`;
- `marketplace/[assetId]`, `seller-dashboard`;
- `templates`, `templates/[slug]`, `template-runs/[runId]`;
- `profile-media-feed`, `delete-account`.

`auth`, `onboarding` and `update-required` sit outside the tab flow. The last two turn the back gesture off.

Every pushed screen has a real way back, including its loading and error states. Forms and settings should not feel like feed pages.

**A creator's page** (`components/creator-profile-screen.tsx`) is drawn on a phone's page, 430pt at most and centred, in two columns. A wider window gives it the room beside the rail or the sidebar (W7) and as many columns as keep a tile about a phone's (`CREATOR_GRID` in `lib/profile-grid-layout.ts`): three unfolded and on a tablet held upright, five held sideways beside the sidebar, six beside the rail it folds to. The header's card, the sticky tabs, the tools rows and the empty and blocked states stand in the grid's frame, their edges on the tiles' outer edges, as the web's page holds its header and grid in one frame (W7, 2026-12-04); the bio keeps the readable column's 640pt line. The loading skeleton takes the page's columns. A change of columns keeps the first tile on screen where it was, as on Profile (rule 5 of `lib/keyed-masonry-layouts.ts`).

## Overlays

- **Menus** (`components/native-menu.tsx`, described in `lib/native-menu.ts`): a ••• opens a menu anchored to it. On iOS it is a SwiftUI `Menu`, which from iOS 26 grows out of the button and back into it. On Android the app draws it (`components/anchored-menu.tsx`): Material 3's dropdown, as Expo UI binds it, lets an app set its fill colour and nothing else.
  - The Android menu is a panel in the `panel` colour with a hairline and the `floating` shadow, a 20pt radius, and rows of 48pt with a 16pt radius of their own (the panel's less its 4pt padding, so a pressed row follows the panel's corner). Every row leads with its icon, the Lucide twin of the row's SF Symbol (`lib/native-menu-icons.ts`); a pick-one row leads with its checkmark instead.
  - It grows out of the button that opened it: scale from 0.86 and opacity, on the `menu` spring (about 150 ms), and leaves in 110 ms. Under Reduce Motion it fades in place. It dims nothing.
  - It opens under its button, above it where there is no room below, and over it where there is room on neither side; never under a system bar. A touch outside closes it as the finger lands and reaches nothing below, and Android's back key closes it.
  - It shares its button's right edge on the right half of the screen and its left edge on the left. Where that edge has no room (the ⋮ of a left-hand card in Explore's grid) it stays against its button's side of the screen, so it never hangs under another card's ⋮ (`lib/anchored-menu-layout.ts`).
  - It is hosted through `OverlayHost`, so it cannot be opened from inside a React Native `Modal` (a second window on Android, above the host).
  - A menu is what a ••• reveals. An action sheet is for a choice that follows an action, such as leaving unsaved work or confirming an unlock.
  - A button with words of its own opens one too, where it shows the values the menu picks and they need no room of their own on the screen (HIG, Pop-up buttons): Anime Studio's "10 s · 480p". The app draws that button on both platforms, so its width follows its words and the text size; on iOS the SwiftUI menu lies over it, clear, and is what takes the touch and what VoiceOver reads (`trigger="button"`). A few options that fit on screen stay a segmented control.
  - Destructive rows are red and still confirm through `showConfirmDialog` after they are chosen. Red is for a row that removes or reports: delete, archive, report, block. Not interested and Hide are feed preferences and stay plain, on a card, in the reel and on the web (`isDestructiveViewerAction`).
  - The row that hides a creator names them the way a card does, "Hide @handle" (the display name for an account with no handle), on a card, in the reel, in the fallback sheets and on the web. One rule words it on each side (`lib/hide-creator-label.ts`, and the web's file of the same name), and both suites hold their rule to `contracts/hide-creator-label-v1.json`.
  - A row that can never apply is left out, not dimmed: your own post has no Hide, Report user or Block user row, on a card, in the reel and on the web. It has no Report content row either, on a card, in the reel or on the Details page, which leaves a card's menu the one row, Not interested, as on the web (its feed card, Explore tile and reel carry the same rows, and its creator page and the reels opened from a creator page and from saved posts carry the safety rows as the creator screen and the reel do here; `docs/design/design-web.md`, Feed). Two rules answer for every one of these menus (`isOwnFeedPost` and `canHideFeedCreator` in `lib/feed-feedback-menu.ts`). A dimmed row means "not now" and says why in its second line.
  - An iOS menu row has no second line, so a choice that needs one to be understood (who can see a post, in the composer) stays a sheet.
  - Rows the screen already shows go in the icon row at the top (Save, Comments, Share on the reel), three at most. Both platforms draw that row.
- **Action sheets** (`showActionSheet`, `components/action-sheet.tsx`) draw in-window through `OverlayHost`, so a sheet opened from another sheet draws above it.
- **Dialogs** (`showConfirmDialog`, `showMessageDialog`, `components/dialog.tsx`) use a `Modal`. A dialog has no text field and has to sit above everything.
- **Sheets with a text field** (comments, editors) render through `components/overlay-host.tsx`, never a React Native `Modal`, for the keyboard reason above.
- **Sheet chrome** (`components/sheet-chrome.tsx`) is the one dismissal contract every bottom sheet shares.
  - The grabber really drags.
  - A swipe down or a tap on the backdrop dismisses the sheet.
  - Its top corners are `radii.xl`.
  - On a wider window it is held to 560pt and centred, with its scrim still across the whole window (`SheetPanel`, `sheetMaxWidth` in `lib/window-class.ts`; foldables and tablets plan, 2026-12-02). A compact window's sheets span it as before. An Android phone held sideways is a wide window (phones are not locked to portrait yet, decision 1 of the plan) and gets the cap, as it gets Explore's wider columns.
  - A sheet that draws its own panel appends `useSheetPanelFrame()`. The comments sheet does in its sheet presentation (W4, 2026-12-03), on Home, the reel and Profile's media feed alike; the same panel's other presentations, the post page's inline thread and the panels beside the reel's media and Home's feed, keep their own width. `__tests__/sheet-panel-width.test.tsx` counts each file's grabbers against its panels and frames, so a new sheet held by neither fails.

  Drawing a grabber without the drag is worse than drawing none.
- Keep sheet action lists short, put destructive or final actions last, and never use a sheet for ordinary page navigation.

## Component System

New or migrated UI uses these primitives from `components/ui.tsx`. A missing one gets added there first.

| Primitive | Use |
| --- | --- |
| `Screen` | The standard shell: scroll, safe areas, `screen` padding, `section` gaps, and the readable column on a foldable or a tablet (Screen patterns, below). `insideTab` reserves the dock; `keyboardAware` suits input screens |
| `AppText` | All text: a variant and a theme colour, with header semantics and scale caps built in |
| `BrandLockup` | The product name: `compact` in chrome, `hero` on the welcome screen |
| `Kicker` | A one-to-three-word eyebrow in caps |
| `SectionHeader`, `SectionTitle` | Eyebrow, title, body and an optional action for a page section |
| `Card` | A repeatable unit: `default`, `soft` or `inset`, padding `sm`/`md`/`lg`, an optional tool accent |
| `SurfaceSection` | A titled panel grouping related controls |
| `DisclosureSection` | A section that expands and collapses (advanced settings) |
| `ChoiceChip` | One choice among a few, with real selected state |
| `SegmentedControl` | One choice among two to five closely related options: `radio` for a setting, `tab` for the view below it (below) |
| `Pill` | A static tag, optionally with an icon |
| `MetricCard` | A number with its label, an optional icon, body and action |
| `ReadinessRow` | A pre-flight line: neutral, ready, warning, danger |
| `ToggleRow` | A labelled switch with an explanation |
| `PrimaryButton` | The one main action of a decision area. It takes a coral fill or a tool accent, a leading `icon` and a `trailingIcon`, `size="roomy"` in a footer; while it waits the spinner takes its glyph's place beside the label, and `loadingLabel` narrates a wait ("Publishing…") |
| `SecondaryButton` | Supporting actions; never competes with the primary. The same slots and sizes, and an `accent` that tints it for one tool's action (Enhance shot, Use enhanced) |
| `ToggleButton` | A button that turns something on: the primary until it is on, a supporting action after (Follow, then Following), one view throughout and selected once on |
| `IconButton` | An icon-only control, a filled 48pt circle; `plain` in a header bar. Its label is required. `iconButtonMenuTrigger` draws a native menu's ⋮ the same way |
| `AppTextInput` | Label above; `hint`, an announced `error`, a `footer` for counts, a clear button |
| `MediaFrame` | A picture or video with its aspect ratio held before load |
| `StatusBlock` | Empty, info, success, warning and error states: a title and a next step |
| `WebLinkButton` | Opens a web page (help, legal) |
| `CreatorAvatar` | A creator's photo with an initial as fallback |

### Segmented control and buttons

A control's shape lives in its primitive, so a screen cannot drift from it: a value guard holds a radius, not a control a screen draws for itself (the web's sign-in switch drifted that way). Until November 2026 the app drew its segmented control seven times by hand, with three track fills (`panel`, `surfaceInset`, `surfaceStrong`), three label sizes (12, 13 and a 12/800 raw `Text`), a haptic on two of them and three ways of saying which was chosen; about twenty buttons re-spelled the button primitives at 44, 48, 50 and 54pt, most with no press state but opacity.

**The segmented control** (`SegmentedControl`), one look:
- A capsule track in `surfaceInset` with the `border` hairline, and the choice in use a capsule of `primaryFill` with `onPrimary` ink, 4pt inside it, so the two curves share a centre (`radii.pill` both, no continuous corner). The others carry no fill until pressed (`pressed`).
- As tall as a button beside it: the track is `touch.default` (48pt) and a thumb 38pt, and each segment answers to the whole track through its slop, so the hit region is 48pt with no dead edge.
- Labels in the `label` role, on one line, truncating where they do not fit, as UIKit's own control does. They never shrink to fit: React Native 0.83 reads no `minimumFontScale`, so a shrinking label had no floor but 4pt, under the 11pt one.
- `role="radio"` (the default) picks a setting: Appearance, Autoplay previews, a draft's shot mode, Enhance's Full or Light. `role="tab"` switches the view below it: Profile's collections, sign in or sign up, a creator's tabs, the comment order, a search's order (Best match or Latest beside the Posts and Recipes headings of Explore's search, drawn once the server's answer says which order it is in). Segmented controls: "Consider a segmented control to switch between closely related subviews." On iOS a tab segment is a button with the selected state, since iOS gives "tab" no trait and VoiceOver read one as its bare label ("Selected, Sign in, button", as React Navigation's tabs read); Android announces "tab".
- `fill` shares the row equally ("keep segment size consistent"); `fill={false}` sizes each segment to its word, at least 48pt, for a control beside a title (the comment order) or another control (Full or Light beside the Enhance writer chip and Undo). `fill="by-content"` fills the row and gives each segment the room its label needs, as UIKit's `apportionsSegmentWidthsByContent` does, where equal parts would cut the longer labels: a creator's four tabs with their counts.
- Choosing the segment in use does nothing; a real change ticks (`haptic.select`), so a screen never ticks for it.

The coral thumb is the app's own (iOS's system control draws a neutral one): six of the seven copies drew it, and `primaryFill` is the token for "buttons and the selected segment" (Color above). The web draws the same control the same way (`design-web.md` → Components).

**Buttons** come from `PrimaryButton`, `SecondaryButton` and `IconButton`, one height and one press feel per role:
- **Height:** 48pt (`touch.default`) for every button; `size="roomy"` (56pt) only for the one action that closes a screen's or a sheet's footer (the composer's Next and Publish beside its Visibility, Save item). Buttons side by side share a height (Buttons: "use style — not size — to visually distinguish the preferred choice").
- **Press:** the shared spring (`usePressMotion`: 0.96 for buttons, 0.9 for icon buttons) with the pressed opacity and a pressed fill (`primaryFillPressed` on a coral primary, `pressed` on the neutral secondary and icon buttons; a tint keeps its wash), and the `light` haptic on a primary, and on a toggle either way.
- **Glyphs:** `icon` before the label and `trailingIcon` after it, drawn in the label's colour at the label's size (`icon.compact` beside a primary's `button` text, `icon.sm` beside a secondary's `label`); an element is drawn as given (`SaveHeart`'s pop). While a button waits the activity indicator takes the leading glyph's place, beside its label or `loadingLabel` (Buttons: "hiding the button image"); one with no glyph and no `loadingLabel` waits as a bare spinner. An empty label leaves the glyph alone, named by `accessibilityLabel` (the details page's Comments while there are none).
- **Labels:** several words wrap between them at large text sizes, as the HIG prefers to truncating. One word stays whole, on one line, and truncates where it does not fit, since a word wrapped in a third of a phone's width breaks inside itself ("Comme / nt"). No label shrinks to fit: React Native 0.83 reads no `minimumFontScale`, so the shrink had no floor but 4pt.
- **`IconButton`** is a filled 48pt circle (`surfaceStrong`), its glyph at `icon.feature`, the size every Back and Close is drawn at (`lib/platform-glyphs.ts`). `variant="plain"` leaves the circle out until it is pressed, for a button in a header bar whose own surface holds it (the composer's header, the media feed's, the creator page's glass circle): the HIG's exception for "a button in a toolbar". An `accent` tints it with the accent's wash and hairline, as it tints a secondary. Its hit region is its 48pt circle, with no slop: above the 44pt floor and the same for every Back, Close and ⋮ (the hand-drawn ones reached 56 to 60pt, each its own). A native menu's ⋮ among icon buttons takes `iconButtonMenuTrigger`: iOS draws it in SwiftUI from those values, not from `renderButton`, and the creator page's kept the old ringed circle beside the new Share until it did.
- **`ToggleButton`** turns something on: the primary until it is on, a supporting action after (Follow, then Following). It stays one view as it flips, so VoiceOver and TalkBack keep their place on it and read it selected; Follow drawn as two buttons swapped by state lost that focus at every press, and ticked one way only. It keeps its words beside the spinner while the change is sent, so it does not narrow. The creator page's Follow is words alone: with a glyph it put Share and ⋮ under the avatar on a 375pt iPhone.
- `CheckRow` is a box to tick with its words beside it: the whole row is the touch target, at least 44pt tall, and it speaks as a checkbox. The studio templates' "If refused, edit it automatically and try again" uses it.
- `style` places a primitive (`flex`, `alignSelf`, an absolute position) and never restyles it, and a button given a place fills it, so a row of `flex: 1` buttons shares one height when one of them wraps; `accessibilityLabel` and `accessibilityValue` speak a button whose label is a number (Comments).

Still drawn by hand: the two tab headers' icon buttons (Explore's side-menu button and Home's top-bar controls, 20pt glyphs; next, with a look on both tabs), Explore search's Back, and the Reference details sheet's outline and danger actions (Replace media, the Seedance asset, Remove, Cancel upload), which want a danger tone the primitives do not have yet. On purpose: Profile's Active, Archived and Failed chips (filters with counts, which wrap at large text sizes), Explore search's scope (Top, Creators, Posts, Recipes; a segmented control by the HIG, never disabled since 2026-11-13, so it can move to the primitive next), the recipe's Latest or Purchased chips, the creator bar's settings chip and Generate (a bar of capsules of its own), the edit-profile sheet's Cancel and Save (a sheet's bar buttons), inline actions in Alerts rows, and everything drawn over a picture (the reel's rail, the lightbox), which takes `mediaColors`.

Beyond `ui.tsx`:

- `feed-card-shell.tsx`: the frame every feed card shares.
- `skeleton.tsx`: loading bones shaped like the content, breathing on one shared pulse.
- `refresh-book.tsx`: pull to refresh with the refresh book (`useBookPull`, `BookPullArea`, `RefreshBookChip`): a book in a 56pt coral circle with the Create button's glow that comes down with the reader's pull, its top page lifting as the pull nears refreshing, and turns its pages at the top of the list while the list refreshes (owner, 2026-11-22: the system's arrow replaced, the indicator easy to see, after Reddit's). iOS keeps the platform's pull, its spinner drawn clear: the circle rides down with the content (the list's scroll offset, read on the UI thread) and rests in the gap the control holds open below the status bar. Android's pull is the app's own, a gesture-handler pan over the list that takes a move down at the list's top at 6dp, before the list's own 8dp scroll slop, leaves sideways and upward moves and any touch away from the top to what is under the finger, and refreshes when let go 110dp on; the list does not move under it, as Android's never did. The platform's control could not do this: React Native passes it colours and a size only, and it asks every touch tracker above it, gesture handlers included, to stand down as its pull starts. It stays under the pan for a drag that comes down away from the top and runs on past it, which no pan can take over once the list has scrolled: its circle is drawn coral, the book's size, and comes to rest where the book's does, which takes its place at release. The circle rests under Home's top bar and Explore's chips (`androidRestTop`); a "New posts" tap shows it where the pill was. Once up it stays one page turn at least; under reduced motion it still follows the pull, without the page lift or turning. Home, Explore, Studio and Alerts, your Profile, Credit history and Templates use it; another creator's profile and the comments sheet keep the system's. Rules and timing: `lib/refresh-book.ts`.
- `media-sketch.tsx`: the loading sketch, a pencil drawing a small landscape on a glass chip in the middle of a picture still on its way, over its blurred placeholder. `StableMediaImage` draws it where a caller opts in (`loadingSketch`; the feed frames, video tiles, the profile grid, the lightbox, the composer's outputs and the creator's reference thumbnails), only once the picture has kept the reader waiting 350 ms (a picture from the cache never shows it), and never in a box under 56pt; it shrinks to fit a reference thumbnail. A video tile slow to start draws it in place of its spinner; the reel's video pages leave it off their poster, since the clip's own loading sparkles are there. Home's "Make this" shelf leaves it out: its captions fill the middle of the card. Every sketch on screen draws on one shared clock. Rules and geometry: `lib/media-sketch.ts`.
- `media-loading-sparkle.tsx`: the loading sparkles, in place of the spinner on the black screens before media shows: the full-screen viewer opening a post it has not loaded ("Loading preview"), a reel video before it can play, and the shared video player (`RecoverableVideoPreview`: the lightbox, the unlock page cover, Studio's previews). Three of the logo's four-pointed sparkles in a row, in its coral gradient, the booklet's violet and its cream (taken from the icon), twinkle in turn, each growing and brightening a little after the one before, and fade as the media comes in (owner, 2026-11-23: "we can go with the sparkle trio . that looks minimal", after a pencil on a dark card "feels like a big obstruction" and one big sparkle bursting like the launch sting). They are 18pt tall in a box of 160 × 80pt or more, shrink with a smaller one down to 0.6 of that, and a box smaller still keeps the platform spinner. They wait 350 ms, as the sketch does; the viewer's two (its black screen and its post's clip) share a hand-off, so when the black screen gives way to the post's page mid-wait the page's carry straight on, and no other player's ever does. A screen reader hears them as the spinner, from a small view at the centre, so the screen's own controls stay reachable around them. A failure or the screen going ends them at once, and a wait that starts again during the fade carries on showing; under Reduce Motion they only brighten and dim, in place (their clock runs whatever the setting says), and go without fading. A player's status maps to their state through `mediaSparkleStateFor`; a load the reel's progress bar causes (a drag, a tap, a screen reader's step) shows none, since the frame under the finger is already there. Their colours are `mediaColors.sparkle*`. Rules and geometry: `lib/media-loading-sparkle.ts`.
- `reveal.tsx`: the first page's entrance.
- `save-heart.tsx`: the optimistic save pop.
- `top-scrim.tsx`: the fade under the status bar on scrolling tab roots.
- `double-tap-pressable.tsx`: a double-tap on media.
- `post-view-count.tsx`: **a post's views** (owner, 2026-11-23; the rule shared with the web in `lib/view-count/`): Lucide's `Eye` and the compact figure, 1 to 999 as they are, then 1.2K, 12K, 1.2M, rounded before the unit is picked (999,950 reads 1M, never "1000K"). Nothing at 0 and nothing on a post that is not public or taken down, its creator included: never "0 views". A count is information, never an action: no Pressable, no press state, no button role, and on a tile it lets every press through to the tile. A screen reader hears the whole number ("1,234 views"): the count's own label in a row or the rail, the tile's button label on a tile ("Post, Launch frame, Public, 1,234 views"). Where it shows: the post page's action row, at its end and right-aligned (`PostViewCount`, as tall as the actions around it, with no border, so it reads as no button; after Comment it pushed Details alone onto a second line on a 360pt phone, so where the actions fill their line the count goes under them on the right and never takes an action's place); the reel's rail, under Save and Comment, an eye a step smaller than the actions' glyphs with the figure in the rail's count type (`reel-chrome.tsx`, a bundled raster like the rail's other icons); a profile grid tile's bottom left, on the tiles' dark glass chip (`PostViewCountChip`: on a creator page over the picture, or under a written post's writing, which ends above it, on your own profile's Posts beside the state badge, over the tile's shade, and none for a post the public cannot see whatever its visibility says, which the owner's list sends without a count; its figure follows the text size up to metadata's cap of 1.6×, a written post's writing ends above it at that size, and over a picture with page dots it sits above the dots); the creator page header's Views, after Posts, which goes when the total is 0 (its figures keep to one line, shrinking at the largest sizes); and a Home card's action row, at its far end in one box with the recipe chip (`home-feed-card.tsx`), the count first, as the web's card has them: where a 360pt phone has no room for the two after the actions, they go under them together on the right, and never push an action onto a line of its own; at the largest text sizes the chip goes under the count, both on the right, inside the card. Not on Explore, Search, the marketplace, or the Saved and remix lists. Counts can lag up to 10 minutes.

Feed hierarchy: creator attribution, title, media, optional story preview, actions, and the recipe chip where it says something. Text-only posts keep their body directly below the title. Other cards lead with media or an icon, then title, a short body, and one clear action. Avoid cards inside decorative cards, mixed radii in one list, and more than one primary action per card.

The public writing on a media post is labelled **Story** in the composer and Details. **Read more** in Home and Profile has its own compact tap target and opens the existing Details page directly, with the previewed Story first or the full Prompt expanded when that is what the card showed; tapping the title, media, or preview text opens the media or post normally. Text-only posts open their dedicated post screen. Feed previews stay clamped. Media taps retain their normal opening transition. Read-more navigation uses Expo Router’s existing native stack and the horizontal list’s native `contentOffset` for the first frame, with no new animation or native module. Back from Details returns to the remembered media page.


Button copy uses verbs ("Generate image", "Publish post", "Save", "Remix"). A bare "Open" is fine only when the destination is obvious.

## Screen Patterns

These describe the app as of 0.1.6; each screen's `hig-*` test pins the details.

**The readable column** (foldables and tablets plan, 2026-12-02; `useReadableColumn` in `lib/use-readable-column.ts`, the rules in `lib/readable-column.ts`). On a foldable or a tablet a screen of rows and fields sits in one centred column at most 640pt wide (`READABLE_COLUMN_MAX_WIDTH`), so a label stays near its chevron and a field near its button. A phone's window is the column, so a phone draws every screen as it always has.
- A scroll view is never made narrower for it: the screen adds the hook's `inset` to its content's side padding, so the scroll view still spans the window (a drag in the margin scrolls it, as beside UIKit's readable content guide, which React Native does not expose), and nothing remounts when a fold or a turn changes the window's class. A block inside the content that would otherwise span the window is held to the column by a margin or a maximum width (Home's shelf, Profile's header over its full-width grid).
- `Screen` takes it, so Settings, Invite and every page built on `Screen` follow. Credits, Alerts, Help & Support (its tabs, the chat and its composer, Updates and Roadmap), Edit profile, the post composer, the Create workspace, the Templates list and Anime Studio add it themselves.
- Bars keep the window's width, as navigation bars and toolbars do: the native headers, Edit profile's and the composer's header bars, a footer's border and fill. The buttons in a footer sit in the column (the composer's Next and Publish, Create's Generate bar, the composer's Undo offer), so no button stretches across a tablet.
- Anything a screen sizes from the window takes the column's `width` instead: Credits' pack cards, a support photo's widest.

### Home

`components/home-dashboard.tsx`. Job: the community feed, with the next thing to make one tap away.

1. **Top bar.**
   - With the dock, the menu button (side menu) sits on the left. Beside the rail or the sidebar it is the navigation's, at its foot, and the bar has none.
   - The credits pill sits on the right: crown, balance, and `+`. It shows a dash until the balance loads, because a 0 reads as an empty account. A visitor who must sign up to create gets the Sign in pill there instead; beside the context rail that ask is the rail's sign-up card, and the bar keeps only search.
   - The title slot is deliberately empty.
2. **"Make this" shelf** (`components/home-shelf.tsx`, from `GET /api/home/shelf`). Real creations a viewer can make their own in one tap (the feed's remix), two cards and a sliver of the third, then a "Start from scratch" tile with the three tools. A signed-in member also gets at most two offers the server picks: Post until they have posted, then Earn (switched off until a paid sale and payout have worked), and Invite at the end. It cycles: one card every four seconds, forward for ever through a second drawn set that folds back unseen (`lib/home-shelf-auto-advance.ts`, owner 2026-11-28), never under Reduce Motion, and with no page control, since it is not page by page. A card with a clip plays it, muted and looping, while it holds one of the shelf's playing slots: the row puts up every clip card in view each time it comes to rest (after the snap, `lib/home-shelf-row-rest.ts`), and while the shelf is mostly on screen those cards join the feed's in one election (`lib/home-feed-playback.ts`) where each surface spends an allowance of its own (`lib/media-performance.ts`: the shelf every clip the row shows, which is two; the feed one; owner 2026-11-29), so the shelf and the feed play at once. The whole screen is held to three players, playing and prepared together, because a device has only so many decoders: what the shelf plays comes off the feed's read-ahead while the shelf is up. The Autoplay previews setting (`usePreviewPlaybackAllowed`, the feed tile's own gate) and Reduce Motion apply as to a feed card, and on mobile data under Wi-Fi only the shelf plays one clip. A clip that fails gives its slot to the next clip in view (the card has no Retry: it is the Make this button). It keeps one height in every state, because the list anchors on the header: bones while the first answer loads, the three tools as cards when there are no creations, and, while renders run, a line that opens Creations in the subtitle's place (beside the context rail its running rows say it, and the shelf keeps its subtitle).
3. **Lanes:** For You, Notes (posts with writing), Recent, Unlocks. A lane is a new feed, so switching remounts the list at its top.
4. **The feed.** A FlashList of posts on the page background, separated by hairlines:
   - media cards open the reel;
   - written posts open the post page;
   - the comment control opens comments directly: the comments sheet in one pane, the thread beside the feed in two (below);
   - the unused space within a card opens that card's post, while its labelled controls keep their own actions. There is no footer beneath the action row: remix descriptions, recipe summaries and unlock labels belong in the post details.
   - Remix is on every card whose post can be remixed, whoever is looking (`lib/showcase-remix-access.ts`). A post made from a creation that has a recipe includes its Remix with the recipe: when the recipe is free, the tap takes it on its way to the editor; when it is paid, the control shows a lock in place of the remix glyph and the unlock's price in credits in place of the word, in the commerce colour, and opens the unlock sheet, which carries on into the editor once paid; credits are never spent by a tap in the feed. An upload, a written post, or a template's result (its recipe and model are the template's) has nothing to remix and shows no Remix.
   - A post's recipe has no row of its own. It is a chip, last in the action row, and only where it says something the row does not (`homeRecipeChip` in `lib/home-feed-view-model.ts`): the price in credits for a paid recipe that does not lock Remix, and "Free recipe" on a card with no Remix. Beside Remix a free recipe is not named, because that tap takes it. The chip opens the post's details. It is last so that on a narrow phone it is the one control that wraps. The web's card follows the same cases (`contracts/feed-recipe-chip-v1.json`), and a recipe that costs nothing is "Free recipe" on every listing in both (`FREE_RECIPE_LABEL`).

Rules:

- The For You first page is kept on the device, so a cold start draws the last posts while the feed refreshes.
- The list header's height must not change with load state, because FlashList anchors on it.
- **On a foldable or a tablet the feed is one centred column** (`homeFeedColumn` in `lib/readable-column.ts`; foldables and tablets plan, 2026-12-02). A phone draws Home as it always has: its page is the window, 430pt at most, from the left edge.
  - A wider window centres that same 430pt page: the top bar, the shelf, the lanes, the cards, the skeleton and the empty and error states share its edges, so a card's byline, ⋮ and actions stay over its picture.
  - The shelf keeps to the column, as the web's does from 40rem: a phone's row, two cards and a sliver, scrolling within the column's content edges rather than out to the window's. Its first card rests on the title's edge and the sliver ends on See all's, so nothing of a card shows cut off in the middle of the screen beside the column (`keepsToColumn` in `components/home-shelf.tsx`).
  - The column stays 430 and does not widen with the window: a picture is as wide as the column, so a wider one would change every card's height at each fold and unfold, and Home's ranked lanes do not keep the reader's post through that (`maintainVisibleContentPosition` is off there). At 430 a turn between two tablet or foldable windows changes no card, and a fold changes them by the 5% it always did. This is the owner's "cap and centre" (2026-11-07, the web's Post Library: images symmetrical, never cropped to a sliver).
  - A picture is no taller than 80% of a wide window's height (`feedMediaMaxHeight`): past that its frame keeps its shape, narrower, centred under the byline (`capMediaFrame`), never cropped further. It binds only on short wide windows; a tablet or an unfolded foldable never reaches it at 430.
  - **Known limit:** a phone held sideways is such a window (411dp tall), so turning one shortens its tall pictures (a 4:5 one from 466 to 329) and, with nothing re-anchoring the list, a reader ten posts down lands two or three posts further on; turning it upright puts them back. It ends when phones stay upright (the plan's decision 1, its lock parked in `experiments/android-large-screen-activity/`); keeping the place through the turn would need a re-anchor like Explore's rule 4.
- **Two panes: the context rail beside the column** (W2 of the foldables and tablets plan, 2026-12-03). Where the frame holds two panes, Home draws the web's rail beside its feed (`homePanes` and `homeColumnPlace` in `lib/readable-column.ts`, `components/home-context-rail.tsx`).
  - Two panes need a frame 840pt wide and 480pt tall: a tablet held sideways (1064 beside the open sidebar, 1200 beside the folded one; 989 and 1125 on the emulator, whose camera cutout insets the sidebar) and an open Duo beside the folded sidebar (871, checked on the emulator at 951 × 669). A tablet held upright (584, 720), an unfolded foldable (621) and an open Duo beside the open sidebar (735) keep one pane, drawn as before.
  - The column keeps its 430 and the rail is 336, 24pt to its right. The pair, 790, is centred in the frame: at a fold, a turn or a sidebar fold the column only moves sideways and no card changes height, so the reader's post stays where it was.
  - What it holds, top to bottom:
    - For a visitor who must sign up to create (`signUpNeededToCreate`), the sign-up card, with the welcome-credits promise when it is on, at the server's amount (`lib/welcome-offer.ts`; the phone's own record of a sign-in is `lib/welcome-promise.ts`).
    - "Your creations", wherever Profile would show a library (an account's, or a guest's own): up to three runs still rendering, as Profile's Rendering strip lists them, a count of the rest, and the newest six tiles of Profile's grid, three to a row. Each opens what it opens on Profile, and See all opens Creations.
    - The models: "What's new", the web's card (New models first, the kinds taking turns), or "Models" with the catalog's head when nothing is New. Four rows, each opening its creator on that model.
  - Only what the app already reads: the workspace is Profile's Creations library through Profile's own query and cache, kept fresh by Profile's revalidation and read again when the count of running renders changes; the models are the catalog the creators stored on the device, asked once whether it still stands (a 304 when it does) and never written (`lib/home-rail-models.ts`); a read that failed part-way (the revision, or one kind's page while the others loaded) keeps what loaded on show and is read on when Home is shown again or the app comes back, at most once in 30 seconds. A compact window never mounts the rail, so a phone runs none of its readers.
  - Every block has bones while it loads and Try again when it fails. A block with nothing to say is not drawn, and a rail with no block is not drawn: the column is then centred as in one pane. Until the rail has answered it counts as drawn, so the column does not move when its blocks arrive.
  - Nothing is said twice: beside the rail the visitor's Sign in pill gives way to the rail's sign-up card, and the shelf's renders line to the rail's running rows once the rail lists them (while its library loads or after it failed, the line stays, so Home always says a render is going).
  - It is a pane of its own: it scrolls by itself and stays in view while the feed scrolls, and the feed keeps its scroll, pull to refresh and scroll-to-top (the rail sets `scrollsToTop={false}`, so on iOS the status bar's tap still scrolls the feed). The floating pieces (the new-posts pill, the undo notice, the refresh book) stand over the column, and so do the list's footers (the next page's spinner, its Retry, the lane's end). A screen reader reads the rail after the feed, each block's title a header, the first one saying the rail's name with it ("Beside the feed, Your creations"): React Native gives a scroll view's label to neither reader. Every control answers a 44pt reach in its own laid-out box, See all included (its row is 44pt tall), since a slop reaches no further than the parent's bounds on Android.
  - **Known limit:** Android draws the pull-to-refresh circle at the frame's centre, which beside the rail is 35pt inside the column's right edge rather than over its middle.
- **Two panes: comments beside the feed** (W4 of the foldables and tablets plan, 2026-12-03). Where the frame holds two panes, a post's comment control opens its thread in the rail's place, beside the post, as the web's post page has its thread beside the media (`components/home-comments-pane.tsx`, `lib/home-comments-pane.ts`). Everywhere else it is the comments sheet, held to 560 and centred on a medium window.
  - The thread is the comments sheet docked: the same `PostComments` (`presentation="panel"` on the sheet's surface, `surface="sheet"`), with the sheet's rounded top and hairline, from the rail's top down to the window's foot. Its header names the post as its card does (`homeFeedPostTitle`) beside a 44pt close; under it the thread's own header (Comments · N and the order), the list and the composer. No sheet covers the feed, and the column neither moves nor changes width.
  - Which post it belongs to, said twice: the post's comment control is drawn selected while its thread is open (coral on the selected tint, and said as selected), and the header names the post. The control is a toggle: pressed again it closes the thread, and another post's control swaps that post's thread in, in place. A written post's thread opens there too, where a phone opens its page.
  - The rail gives way under it, still mounted, faded out and out of reach of fingers and screen readers, and comes back when it closes. The pair's place holds while the thread is open or leaving, so beside a rail with nothing to draw (the column then centred) the column makes room as it opens, the one case where it moves, and goes back to the middle only once the thread's exit has ended (`onPanelShowingChange`), never across it.
  - It closes by its close, by Android's back key while Home is in front, by another tab, and when its post leaves the feed's data (deleted, no longer public, hidden, its creator blocked: taken out of the lane's pages in place). It stays open while the feed scrolls, under a screen pushed over Home (a post's page, a profile), through a lane switch (to a lane the cache answers at once too, empty or holding only posts of this one) and through a refresh, which ranks the first page afresh and may come back without the post (`homeThreadPostLeftFeed`: a change after the lane was seen being read is the read's answer, so a removal made while a read is under way is missed and the thread stays, the side to be wrong on). A thread brought back from sign-in for a post the feed does not hold stays too.
  - The keyboard: the panel runs to the window's foot, where the sheet's keyboard lift is measured from, so the composer rises above the keys inside it through the thread's own keyboard area, on both platforms. The window does not resize (edge to edge), so the feed does not move. Never a `Modal`. With the keyboard up the feed stays in reach, and a tap on a card, a chip or another post's comments acts at once (the list's `keyboardShouldPersistTaps` is `handled` while the thread is beside it); a tap on the feed's own ground puts the keyboard away.
  - A fold, a turn or the sidebar folding with the thread open keeps one thread, since one host draws both presentations. Two panes to two: the panel moves with the rail's place, its draft and its scroll kept. Two to one: the same thread goes on as the sheet, with its draft and the reply it answers. Back to two: the panel again. A change of posture is no entrance.
  - A draft is kept across those changes of layout only. The close, Back, another post's comment control (a swap) and another tab end the thread, and its draft with it, as the sheet's close and Back do on a phone (`PostComments` holds the draft as its own state, with no store). Beside the feed more of those are in reach while typing than under the sheet's scrim; keeping the last draft per post is the owner's call (W4's review, finding 4).
  - Back is asked newest claim first, so an overlay opened over the panel (a card's feedback sheet) takes it before the thread. A fold or a turn while such an overlay is open claims Back for the thread again, above it: Back then closes the thread under the overlay first. Known, rare, left for W6.
  - Motion: the rail and the panel cross on one value. The panel comes in over 240 ms from 16pt to the right while the rail fades out under it in the first 60%, and leaves in 180 ms, on the side menu's curve and the native driver. It is interruptible (opened again during its exit it keeps its thread and draft), and under reduced motion it neither slides nor waits. Focus moves to the panel's header once it is in, whose label ("Comments on …") names the pane: `region` names no pane on either platform (no trait on iOS, a plain view on Android), and back to the comment control when the reader closes it; not after a sign-in, whose screen takes focus.
  - A guest's way to sign up is the thread's own: it closes the panel and goes to sign-in, and Home opens the thread again on the way back.
  - **Not here:** Profile's media feed keeps the sheet; a two-pane panel there is for W7 or W6.

### Explore

`app/(tabs)/showcase.tsx`. Job: browse community media and open it.

1. The title and, with the dock, the workspace menu (beside the rail or the sidebar it is the navigation's, at its foot), then a bar drawn as the search field ("Search", the field's capsule and magnifier) that opens search (finding 11); once the header has scrolled away a compact search button stands in for it. Home keeps its magnifier. Search is a screen of its own, `app/search.tsx`, pushed over the tabs from Home's magnifier and Explore's bar (finding 7) through one shared opener that pushes nothing more while a push is on its way or the screen is up, so a double tap never stacks two (`lib/open-search-screen.ts`): the navigator's own push and pop, the back swipe (from the edge, and from anywhere over the results as iOS allows; the sideways chip and tab rows keep their drags), Android's back key, no tab bar over the results, and a post or profile opened from it comes back to it; Close pops once however often it is pressed; each opening starts on an empty field (the last search is the first recent row), and the keyboard rises once the push has slid in (`transitionEnd`, with a fallback). `q` and `type` open it on a search, as a search link would (`lib/search-screen-route.ts`, `q` clamped to the server's 100 characters): the app's own scheme already reaches it (`magicbooklet://search?q=…`); an https link reaches it only once `/search` is in `contracts/universal-links-v1.json`, which the server's association file is built from, and in the Android intent filters of `app.json`, a store build. A link's search is not the person's commit: it is never kept among the recent searches until the person opens a result from it or presses Search themselves; a link's text too short for its tab opens as any opening does, typing, the keyboard up. Its body (`components/explore-search-overlay.tsx`) has the web page's tabs, orders and words (`lib/public-search-policy/`): it has two modes (`lib/search-typing-mode.ts`, search UX audit 2026-11-13, finding 1; the web keeps live results). **Typing**, from the moment the field takes the focus or is typed in until a search is committed: the screen shows suggestions only, as one list under the tabs, in place of results (`components/search-typeahead-list.tsx`, `lib/use-search-typeahead.ts`, the shared rules in `lib/public-search-policy/search-typeahead.ts`), and no search is sent, only suggestion requests: first "Search for “…”" (the text as it stands), then the recent searches the text begins with a clock mark (`searchTypeaheadMatchingRecents`, shared with the web's box, three at most), then creators, models and tools, and completions (asked with the catalog since 2026-11-15, `catalog=1`: models and tools from two characters, each with the picture of a post made with it in a rounded square, its glyph in the same frame where it has none, `components/search-row-picture.tsx`; a catalog model nobody has posted with says "Video model · Generate with it", never "0 posts", and opens its creator with the model chosen, `/create/video?model=…`, never an empty Posts page; a row that carries its own search, `query`, searches that on Posts narrowed to it, whatever was typed; a model or tool with nothing to open in the app is left out, and a completion that is a drawn row's name is not offered again: `searchTypeaheadSections`' `platform`); in a completion or a recent row the part not yet typed is drawn bold and the typed part plain (`searchTypeaheadTextRuns`, the web's rule too), while the row's accessible name stays whole; each row is a button of 52pt or more that says what it does, and a row's words wrap rather than lose the text at the largest sizes, except "Search for", which keeps one line at every size, cut in the middle (its text changes with each letter while it keeps its place, so a row that grew a line would move every row under it unseen by the tap rule). "Search for" is offered, and the Search key commits, only for a text the picked tab searches (two characters on Top and Creators, three on Posts and Recipes); below that the Search key does nothing and the keyboard stays, a tab pressed picks the tab and the typing goes on, and a text with nothing suggested for it shows the idle invitation; a recent search pressed under the empty field that the picked tab would not search runs on Top, picked with it. A drag of the list puts the keyboard away and the list stays. **Results**, after a commit: the Search key, the "Search for" row, a completion, a recent search, a model or tool (Posts narrowed to it), or a tab pressed with text in the field; each puts the keyboard away and asks at once (no pause for typing). Tapping the field goes back to typing for the text it holds, and each opening of the search starts in typing (a search closed on its results is not sent again, nor its old results drawn); a search still on its way when the screen goes back to typing is cancelled; a creator row opens the profile and leaves the typing as it was, so Back finds the same list. iOS sends the field's text again as its on-screen keyboard goes: only a change of the text counts as typing. While typing, the list's own rules hold: until the answer to the text now in the field lands, the rows of the text before stay on show (busy to a screen reader, looking the same; a model or tool stays only while the text still names it, and a row pressed does what it shows); a tap counts only on a row that has stood where it is for 250 ms, so one aimed at a row that a letter or an answer has just moved opens nothing, and the rows that do not take a tap yet show no press and are drawn as every other row (owner, 2026-11-16: nothing in search dims; until then they were drawn at the theme's disabled strength), only the rows a change moved; rows an answer only adds under the list as it stood (under "Search for" and the recents) take a tap at once, but only in places no row has stood in since the list's order last stood still for 250 ms (`searchTypingAppendedFrom`, `searchTypingHeldLength`): a letter that shortens the list and an answer that lengthens it again put a new row where a finger may be on its way to the old one, and that row waits its 250 ms. The list starts at the top of the scroll view whenever it comes on show; answers are kept for a deleted letter only while the typing lasts and for 30 seconds at most; "N suggestions" is announced for this text's own list once it has stood for 500 ms, when the count changes, counting the answer's rows only ("Search for" and the recents are not suggestions); a failed answer leaves "Search for" alone. An empty field shows the recent searches and, under them, the ideas to start from (`components/search-starter-sections.tsx`, `lib/use-search-starter.ts`, rules in `lib/public-search-policy/search-starter.ts`; findings 2 and 8): "Popular models and tools" (a row runs the search the server counted: the entity's own query on Posts, narrowed to it), "Creators to follow" (opens the profile, with Follow beside each) and "Try searching for" (capsules that search their text afresh, filters cleared); a list the answer says is this week's is titled so ("Popular this week", "Creators popular this week", "Popular searches this week": only where `periods` says `week`, `searchStarterShownSections`), and each model, tool and search draws the picture the answer gives it (a capsule's round at its start), its glyph in the same frame where there is none; asked once each time search opens and again when the signed-in account changes, and cleared as search closes (an opening never draws an earlier one's list); a model or tool row whose query Posts cannot run (under three characters) runs on Top with nothing narrowed, and one no tab can run is not drawn; a list with nothing draws no heading, and a failure, the kill switch or a server without the route leaves the invitation. A search that finds nothing says "No results", then "Try one of these instead" over the same ideas. An empty tab says what another holds, from Top's answer for the same query (on hand, or one request marked as a probe, `probe=1`, so the server leaves it out of the search log; asked once, and again only if it was cut off before it settled): "No recipes for “nano”", "12+ posts match" and a See posts button that opens Posts without a filter left on, so it holds what was said (`searchEmptyTabPointer`, the web's rule); a filtered search keeps its own words. Related searches (`relatedSearches`, asked with the first page of Top or Posts) are a row of chips over the answer that scrolls sideways, six at most, under "Related searches"; one pressed is searched on the picked tab where it runs there, its filters kept, entered as `related`. The blended order (`blend=1`, `searchBlendApplies`) is asked with every page of a ranked Top or Posts search of two words or more, and a post it brings by meaning alone carries no mark. A creator row has Follow at its end, beside the row's press (`components/search-follow-button.tsx`: the creator page's `ToggleButton`, its haptic, and its sentence under the row when a follow is refused; a visitor or a guest is asked to sign up and comes back to the creator; none on the viewer's own row): it follows in place, never opens the profile or reports an open, and agrees with a follow made on the profile pushed over the search (`lib/use-search-creator-follow.ts`). Related posts (`related` on the answer, asked for with `related: true`) follow the rule the web's page follows (`lib/public-search-policy/public-search-policy.ts`, "Related posts"): every search the app sends is committed, so each is asked with them where they apply; drawn as a last group, "Related posts", in the two-column cards the search's own posts use, under the results or under "No results", only when there are some, and announced ("3 related posts") since they can arrive after the results have been read. The words are the web's, from `lib/public-search-policy/public-search-policy.ts` (search UX audit 2026-11-13, batch A): the placeholder plain "Search" (no product name), the idle invitation (never a rule about characters), "Clear all" for recents, "Best match" and "Latest", a failure said once with Try again. Top and Creators are searched from two characters, Posts and Recipes from three; a picked tab stays picked and undimmed and, under its minimum, shows the idle invitation, and under three characters a search that finds no creator shows the invitation, not "No results". Each Top section has "See all" by its heading and, when full, a full-width "See all posts" (and so on) button under it. A search is kept among the recent ones under the typed query, unless what the person committed to or opened was shown under the corrected spelling and found something (a creator opened keeps the typed query). Recent searches show under an empty field only, as on the web. Each result's label holds everything its card shows. Posts, the search's own and the related ones, are drawn as Explore draws its pins (`components/search-post-masonry.tsx`, `lib/search-post-masonry.ts`; search UX audit 2026-11-13, finding 3): a masonry of pictures at their own shape (Explore's heights, `getShowcaseMediaHeight`), each pin placed in the shorter column, counted with the lines it draws under its picture (`searchPostPinFooterHeight`), so the answer's order still reads across, Explore's badge (free recipe, a price in credits, Remixable) and video mark over the picture (`components/showcase-pin-marks.tsx`, which Explore draws from too), and under it the creator by @handle with when it was posted, as the feed says it ("@luna · 3d ago", so Latest can be read off the screen), and a quiet "Made with …" line: the model or tool the search is narrowed to when the post carries it, else the model the feed names on its cards, else an outside tool the creator named, never the app itself (`lib/app-source-tool.ts`: every post made here records the app as its tool), and nothing where the post says nothing or for a text post (no reason is made up). A text post keeps its plate, title and writing, at a fixed shape. Nothing plays in search of its own accord; a post opens out of its pin by zoom, and a pin a reel closes into carries on with the clip the reel was playing until the results are dragged, as a Saved tile does, its ▶ standing aside while the clip moves (`components/returned-video-corner-mark.tsx`). The whole pin is one button whose name holds everything it shows. Two columns, one from the first accessibility text size (`lib/search-post-grid.ts`: React Native's fontScale 1.5 and up; xxxLarge is about 1.35, AX1 about 1.65). Opening a post pushes it over the search, which stays mounted under it: Back finds the same results at the same place. Top leads with the models and tools the query names, each a row that opens Posts narrowed to it; Posts has filter switches in one row that scrolls sideways (`ChoiceChip`s that say whether they are on, Images and Videos one choice, Has recipe, Following for an account, the made-with filter as a chip that removes it, Clear filters); a corrected spelling is said in a line with "Search instead for “…”" beside it (a live region on Android, announced on iOS); and recent searches show under an empty box. It draws each of these only once an answer has carried it, so against a server from before them it shows none. A model's or tool's result row on Top draws the picture the screen holds for it (from the start's answer and every suggestion answer, the shared `searchEntityPicturesWith`), in the frame the start and the typing list draw it in, and its kind's glyph where nothing named one; a newer answer that says the model has no picture drops the one held, and the pictures start over when the account changes; while another order or a filter loads, the cards stay at full strength with a small spinner beside their heading (2026-11-16).
2. Filters: All, Unlocks, Free, Paid, Remixable.
3. A masonry grid of media posts. Text-only posts live on Home's Notes lane and the post page.
4. A skeleton grid while loading, and paging at the foot.

Rules:

- A post whose preview is still rendering keeps its place in the grid.
- A tile opens the reel with a zoom from the tile itself.
- **Columns follow the window, not the device** (`lib/window-class.ts`, foldables and tablets plan, 2026-12-01).
  - A phone keeps two columns.
  - A wider window gets as many as keep a pin about a phone's size (`SHOWCASE_GRID`), counted in the content frame: three unfolded (621 beside the rail), three on a tablet held upright beside its sidebar open or folded (584, 720), five held sideways (1064, 1200), four on a phone held sideways (777 beside its rail).
  - A pin's picture is capped at the phone's tallest shape (320 over the 189.7-wide pin), not at a fixed 320. A fixed cap cut tall pictures into wide strips on two stretched columns.
  - It is never taller than half the frame, nor under 320 (`showcaseWideMediaCap`): a short wide window, a tablet held sideways with its sidebar folded, widens the pins without growing taller, and by shape alone a 9:16 clip was drawn 470pt tall in a 600pt window.
    - **Known limits** (PR 1061's review, note 1). Rule 4 estimates a pin measured before a fold and not drawn since as growing with its width, which a capped picture does not: a tall pin above the reader's post on the Duo is estimated about 45pt taller than it draws after an unfold, and the content above moves by that when the reader scrolls back up to it. A change of the window's height alone (a Stage Manager window made taller) redraws the capped pins without the place being kept, since rule 4 follows a change of width. Both settle once the pins are drawn; an estimate that applies the cap would need the masonry to know each pin's shape.
  - A fold, an unfold or a turn keeps the reader on the post they were looking at, drawn in the same frame (rule 4 in `lib/keyed-masonry-layouts.ts`, followed by `useKeyedMasonryPlace`).
  - In a wide grid the first page (12 posts) fills less than a screen, so Explore reads its second page as it opens (`lib/feed-pagination.ts`).
- **Search's posts follow the window too** (`lib/search-post-grid.ts`). A phone keeps two across, and one at the accessibility text sizes. A wider window draws Explore's columns (`SHOWCASE_GRID`) at the standard sizes; at the accessibility sizes it keeps each card wide (277 to 420pt, `SEARCH_POST_GRID_LARGE_TEXT`), two unfolded and on a tablet held upright, four held sideways, rather than stretch one card across a tablet. Pictures keep the phone's tallest shape there, and never more than half the frame's height, as Explore's pins do (`searchPostMaxMediaHeight`); a phone keeps its 320. The posts are a view in the search's scroll view, not a list, so a change of columns redraws them in place and keeps the screen's offset, not the post.

### The reel

`app/viewer.tsx` and `components/reel-chrome.tsx`. Job: watch full-screen and act on a post.

- **Scheme:** dark in both schemes, with a light status bar while in front.
- **Paging:**
  - Vertical paging between posts, with one video playing at a time.
  - A swipe left opens the post's details page; a sideways drag that starts on the progress bar scrubs instead.
- **Right rail:** Save, Comment, Share, Details, and Remix or Recreate (coral).
  - Every action is a bare glyph on the picture, with a count or a word under it; Save's and Comment's line is kept, empty, at 0, so a first save or comment moves no glyph (the rail stands on its bottom). Only the primary action is a button: its glyph in ink on a coral disc (Remix or Recreate, and Publish on an owner's unposted creation). Details and an owner's Visibility and Recipe stood on dark discs with a ring until 2026-12-09, when the owner found the eye going to the discs instead of the post. Every bare glyph is 28pt (`RAIL_GLYPH_SIZE`) and white, but for Save's heart, which is coral once saved and half-white where it cannot be pressed (filled marks, read by their shape); an owner's Visibility and Recipe are white too, and keep their glyph while a change is saved: their shape and the word under them say the state, and the amber and green they wore on the disc stood at 2.7:1 against the halo on a pale picture. Save and Comment were 30pt until the same day.
  - A glyph on the picture carries a dark halo, 1.2pt on every side at every size (the generator divides the halo's stroke by the glyph's scale), baked into its raster (`scripts/generate-reel-icons.mjs`, `lib/reel-icon-assets.ts`): 4.76:1 against a white glyph over a white picture, and `reel-glyph-contrast.test.ts` holds the colour of every outline glyph to 4.5:1 against it. The halo's alpha is its layer's, not each stroke's, so strokes that cross are no darker. A word or a count has a close, dense shadow in the same spirit, with room around it so iOS does not cut the shadow off in a box. Adding a glyph to the rail means adding its halo raster.
  - The post's views sit under Save and Comment, and are no button (`post-view-count.tsx` says where else they show).
  - Own posts add Publish and a visibility control.
  - Paid posts add Unlock.
  - Remix follows the same rule as Home's cards: a free unlock is taken by the tap, a paid one opens the unlock sheet first.
  - **The Remix of a post made elsewhere** (owner, 2026-12-26; the rule is the shared `lib/platform-remix/`, the app's reading of it `lib/platform-remix-view-model.ts`): on media made on another platform whose creator allows remixes, and whose recipe holds a remix link, the same coral button reads "Remix link", or the lock and the price where the recipe is paid and not theirs. Never "Remix", which starts one here.
    - The press takes a free recipe, or opens the unlock sheet for a paid one (which says the recipe holds a link out before anything is paid), reads the recipe, and asks: "Remix on Higgsfield? This opens higgsfield.ai, outside Magic Booklet." Only "Open link" leaves. Nothing is asked about a post or a picture the reader has swiped from meanwhile, or over another screen.
    - One press runs on a post at a time, and every button for it turns while it does: the reel's and the Details panel's stand side by side on a wide window. Each answer is waited on for 15 seconds.
    - The recipe as it reads now decides, not the list the button was drawn from: one that has become free is taken, one that has gained a price is offered at it, and one whose link is gone says "No remix link here". Nothing is bought before the price is read, and a purchase always names the price it was asked at.
    - A hyphen in a site's name never ends a line of the question: a phone's line breaker may break there, and the second line would read as another site's.
    - A link can be for some of a post's pictures. On the others the button stays in its place at the disabled opacity, so the rail does not move as a gallery is paged. The ••• row, which knows no picture, says "No remix link here" there, before it sells or asks anyone to join.
    - On the Details page the main button has the width to say more: "Remix on Higgsfield" with the leaving mark, one press, for a platform in the module's list; "Remix link" for any other site, which the question then names whole (a phone's button has no line sure to hold a whole host at every text size, and a host cut or broken over two lines reads as another site's); "Remix link · Free" or "Remix link · 900 credits" before the recipe is had; "Go to remix link" for an address the module will not name, which scrolls to the link in the recipe and shows its whole address there (from the reel too, where the press opens this page at the link), and takes a screen reader to it.
    - Home's cards draw no Remix for such a post, as the web's feed cards draw none. The reel's ••• menu has the row, and so does a creator's own revealed mature post, whose row leads to its Details page. Home's ••• and a profile card's have none.
- **On wide windows** (`lib/reel-chrome-layout.ts`, foldables and tablets plan, 2026-12-02). A phone (any window under 600pt) keeps the places above: the rail 14pt in from the right edge, the caption from 18pt to 88pt in.
  - Wider, the chrome follows the media's frame, not the screen's edges: on a tablet held sideways the caption sat at the far left and the rail at the far right, 200–400pt from the picture (Phase 0).
  - The frame is the picture's own rectangle, widened to at least 360pt about its centre. A post is framed by its first picture for all its pages, so the rail never moves while paging through it; a written or audio post, and a picture of unknown size, is framed at 9:16.
  - The rail stands 6pt outside the frame's right edge, on the black, when the band there holds it at its buttons' usual 64pt, as reels on large screens draw their actions. Beside a picture narrower than 360pt that is the widened frame's edge, about 70pt from the picture on a phone turned sideways. Kept on the screen at its widest buttons (76pt: a long label at a large text size), it may move into the frame's corner, never past the counter. With no room (a picture as wide as the window), it stays inside the frame's right edge, as on a phone. Either way it stands on the caption's bottom line, not the phone's 96pt above the inset.
  - The caption starts 18pt inside the frame, keeps 10pt clear of the rail at its widest, and is between 200pt and 480pt wide: a frame too narrow for a 200pt caption beside a rail inside it is widened until it holds both. The counter and the progress bar keep to the frame, and so does the plate of a written, audio or status slide. A notes slide's card is at most 520pt wide, centred.
  - **Short windows** (a phone turned sideways, 360 to 430pt tall): the rail closes its gaps from 12pt to 4pt, then splits into up to three columns, the first nearest the picture. Outside the frame it rises no higher than the badge row; inside it, no higher than under the counter. Every count is counted as drawn, so a save or a comment never changes the fit under the finger. At the default text size every rail that ships fits every phone held sideways (a guest's six slots, an owner's linked creation with four labelled buttons), and a guest's at 1.3 too; larger text can lift a rail a few points past its limit on the shortest (640 × 360), until phones are held to portrait (Phase 2).
  - The reel, the window a post grows in out of its tile and the reel's loading shell draw the same layout from the same post, so the zoom's hand-off moves nothing.
- **Side by side on expanded windows** (`lib/reel-panel-layout.ts`, `components/reel-details-panel.tsx`, Phase 3, owner 2026-12-02). From 840pt wide and 480pt tall (`windowHoldsTwoPanes` in `lib/window-class.ts`, the rule Create's result pane follows too), a post's details stand in a panel at the right of the reel instead of the page a swipe left reaches.
  - The panel is about a third of the window, between 360pt and 440pt. The reel's media is laid out, flown into and closed out of what is left (`reelScreenFor`). A picture the close flies alone still lands in a tile anywhere on the window; a close the reel shrinks itself (a clip, a post swiped to) stays in its pane, and fades instead where its tile lies under the panel (`crossesIntoPanel`), the tile shown again under the fade. Without a panel every close is judged on the reel's screen, as on a phone.
  - It holds what the details page holds: how the post was made, its references, the recipe and its unlock (unchanged: free is one tap, paid asks first), and the way into comments. It is dark, as the details page is.
  - The rail drops Details. Comment, and the details' Comments button, open the thread in the panel in place of the details, under the details' header with Back to the details (Android's back key too, before it closes the reel). The thread is read only when opened, and the video keeps playing beside it. A swipe to another post closes it: the thread belongs to the post it was opened on. Beside the reel's closing slide the panel stands empty.
  - It fades in, sliding 12pt, as the reel lands, and out as its close sets off, so it never pops in beside a reel still growing out of its tile. While a first load runs its place is held, so the reel does not move over when the post arrives.
  - A post lands in it with its facts alone; the rest of the page is added a part at a time while the reel rests on the post, at the steps and on the rest the swipe-left pages are built on (`lib/reel-slide-build.ts`), and its reads (the recipe, the settings) start with the second part. A reader swiping on builds and reads nothing more. A post opened on one of its sections (a recipe link leads with the recipe) is drawn whole at once, so its lead card does not push the page down.
  - A phone, a medium window (an unfolded foldable, a tablet held upright) and a short wide one (a phone turned sideways) keep the swipe-left page. A turn between the two keeps the post: a details page open on the swipe comes back to its media beside the panel, and as Details again without it; an open thread stays open, in the sheet or the panel. A slide keeps the shape a phone draws it in through the turn, so a clip keeps its place rather than starting over.
- **Chrome:**
  - The creator and caption sit on a shade at the bottom.
  - Pictures and videos that don't fill the screen sit on plain black bands (`mediaColors.mediaGround`), as in a video player. The same black fills any contained picture or video elsewhere, such as reference tiles and creator-profile videos. Nothing is blurred: `media-blur-guard.test.ts` allows no `blurRadius`.
  - A top shade sits under the status bar.
  - **Back and the sound control** (`components/viewer-top-control.tsx`, `lib/viewer-top-control-surface.ts`): 48pt targets at the top corners. Where the system has Liquid Glass (iOS 26 on) the reel's Back and Mute are the navigation bar's own items, on the system's glass (`lib/viewer-native-back.ts`), and the ones the app draws itself there (the loading shell's, those beside the details panel) match them: glass, or a dark disc under Reduce Transparency. The inert copies in the window a post grows in stand on a dark disc (`components/zoom-post-chrome.tsx`). Everywhere else (Android, iOS before 26) they are bare glyphs in the rail's halo on the top shade, with no disc (2026-12-09, for the same reason as the rail's). Over a white picture the halo on the shade keeps them past 4.5:1 (`hig-full-screen.test.ts`).
- **Progress bar** (`components/reel-progress-bar.tsx`, rules in `lib/reel-progress-view-model.ts`): a video's thin coral line under the caption, on the unplayed `mediaColors.mediaTrack`.
  - It follows the clip. A sideways drag on it scrubs: the line thickens with a thumb, the time shows on a `mediaChip` above it, and the rail and caption step aside. A tap seeks; letting go plays on, or stays paused if the clip was.
  - A swipe up or down that starts on it still moves the reel.
  - Its 44pt touch area ends below the caption's own touch areas, the remix credit line's 14pt slop included, and runs down into the inset; on a phone with a small inset or none the caption is lifted to make room (`reelCaptionBottom`). A home indicator or a navigation bar leaves the caption where it was.
  - A place dragged or tapped to is not counted as watched, in the reel, in the tile a close lands in, or in the reel opened again from that tile.
  - Screen readers: an adjustable "Video progress", stepping a tenth of the clip.
- **Loading:** before the data lands, the reel shows the tapped tile's own picture (and its playing video), never a spinner.

### Post page and details

`app/post/[id].tsx` and `components/post-details-page.tsx`.

- Written posts read as a page, not a reel. Page 0 is the post, and a swipe left reaches the same details page media posts have: how it was made, references, and the recipe with its unlock.
- Under the line that says what it was made with, a post made from a creation shows its settings in the web post page's words, "9:16 · 1K · JPG" (owner, 2026-11-03: a standard detail, no unlock; `lib/generation-setup/`, shared with the web), in `bodySm` and `muted` like the line above it, and VoiceOver hears each value named. Every card carries them, from the feed, a profile, Saved or the read by id; a card without them (Home's first page kept from an earlier launch) has its details page read the post for them once it is on screen (`lib/use-post-generation-setup.ts`, once, by `lib/one-time-post-read.ts`), with the line's place held meanwhile so nothing under it moves. Each setting shows only where the run's model offered a choice for it (no sound on a model with no sound switch, no "JPG" on a model with one format). None for an upload, a written post, a template's result or a post under its NSFW cover; iOS's reveal draws the revealed post's line, and Android never reveals.
- Every state keeps a way back: loaded, loading, or gone.
- **Expanded windows** (840pt and wider, 480pt and taller, `lib/reel-panel-layout.ts` on `windowHoldsTwoPanes`): a written post's page is two panes, the post and its thread on the left and its details on the right, with no page to swipe to. A media post is the reel's (this route sends it there), and the reel's details panel is its two-pane view.

### Comments

`components/comments-sheet.tsx`. Threaded comments in a sheet (held to 560 and centred on a medium or wider window), or in a panel drawn in place on an expanded window (`presentation="panel"`: the header over the list, as in the sheet): the reel's details panel, and the thread beside Home's feed in two panes, which keeps the sheet's surface (`surface="sheet"`, Home above):

- replies sit under their parent, and the thread pages as you scroll;
- report, remove and delete appear where allowed;
- writing needs an account, and a guest goes to sign-in and comes back to the thread.

Since November 2026 it reads as the web thread does (`design-web.md` → Post page → The thread), under the same rules and words, kept in parallel in `lib/comments-view-model.ts`:

- **Order:** Top (the most liked, then the most replied to) or Newest, the segmented control beside the title. The comment the post's creator pinned leads both under "Pinned by the creator", above the reader's own just-posted comments.
- **A row:** the handle, a Creator mark on the post's creator, the age and "(edited)", then the text, folded to four lines behind Read more past 320 characters or four lines. Under it, in 48pt targets: Like with its count, Dislike with none (the server never sends one), the creator's heart, Reply. A like and a heart show at once and are put back with a dialog if the server refuses; a guest's press goes to sign-in. The heart is a button only for the post's creator, on other people's comments and replies; everyone else sees it filled, "Loved by the creator".
- **Reply** is on replies too: the answer goes to the thread's top comment and its draft opens with the handle it answers, which a change of target replaces and which alone cannot be sent.
- **The ••• menu** (`lib/comment-menu.ts`) leads with Pin or Unpin (the creator, on a top-level comment) and Edit (the author), neither destructive, then Delete, Remove from post, Report and Block.
- **Edit** uses the composer: "Editing your comment" with Cancel over the field, the comment's words in it, and a check in place of Send, off until the words change. The composer is borrowed, never emptied: a comment or reply being written is put aside when an edit starts and comes back when it is saved or cancelled, and leaving an edit that has changes (Reply, or Edit on another comment) asks "Discard your changes?" first, Keep editing or Discard.
- **Presses that overlap:** a like or dislike pressed while the last one is still on its way shows at once and is sent when that answer lands, the latest press kept; the heart waits on its own answer only. A comment just pinned moves to the head of the thread at once, before the thread is read again.

### Post composer

`app/post/new.tsx`. Two steps. The header names the step ("Step 1 of 2 · post details", "Step 2 of 2 · recipe optional") over a two-part progress bar. "Mark as NSFW / mature" sits at the top of both.

**Step 1, "Create post"** (or "Edit post"):

1. **Post format:** Media post or Text post. It is shown only for a new post that doesn't come from a generation.
2. **Media** ("Upload images or videos"): the pictures or videos being posted, cover first and up to five. A generation's media stays attached as it is.
3. **Title:** required. A creation with no title of its own (or its template's) starts from a suggestion with "Suggested from your prompt. Edit it if you like." under it: the prompt's opening clause, or words naming what was made ("AI video", "Motion transfer") when the prompt gives none or the creation is a motion transfer. While a paid recipe is on, a title cut from the prompt becomes the recipe's kind title ("Image recipe", with "Suggested. A paid recipe keeps your prompt off the post."), because a paid recipe sells its prompt, and the prompt's title comes back when it goes; a free recipe hands its prompt to anyone, so its title may come from the prompt (owner, 2026-10-29), and a kind title from before that comes back to the prompt's when the recipe changes (`ugc-mobile/lib/post-publish-policy/`, shared with the web; the app follows on its next OTA). An edit shows no "Suggested" line.
4. **Made with:** optional attribution (tool and model), collapsed until opened. For a generation it is fixed to Magicbooklet and the model, and read-only. A post names a tool only when one is chosen: an empty Made with sends none, as on the web, and neither does a text post.
5. **Story:** optional; the idea, process or story behind the post.

A text post has no media, Made with or Story: its title comes first, then its post text, both required. The footer's **Next** checks the details. It stays pressable: a missing field gets its message inline and the focus, and the composer stays on step 1.

**Step 2, "Review & publish"** (or "Edit post"):

1. **Your name and handle** (only for a public post from a profile that cannot publish publicly yet: no claimed handle, or no display name): two fields filled in from the sign-in, the handle suggested from the name or the email. Until both are valid the summary reads "Needs attention" ("Add your name and handle to publish publicly.") and Publish public waits; pressing it saves them to the profile first, then publishes. A taken handle comes back on its field and nothing is published. A private post asks nothing.
2. **Summary:** the cover and title (the title goes back to step 1 to edit), "Ready to publish" or "Needs attention", and chips for the visibility and the recipe ("No recipe", "Free recipe", "Paid recipe · 900 credits"). A public post is held to the server's public-post rule first (`contracts/public-post-quality-v1.json`): a placeholder title, or a text post without enough useful text, reads "Needs attention" in the rule's words. A private post is not checked. A public post whose Free or Paid recipe has a title shorter than the listing rule's minimum (owner, 2026-11-03: the rule stays; `RECIPE_TITLE_MIN_LENGTH` in `lib/post-publish-policy/`, 6) reads "Needs attention" with "A recipe needs a title of at least 6 characters.", the same words step 1 shows under the title while a recipe is on, and "Post without recipe" under the summary chooses No recipe and sends the post in one press. An edit that would take off the recipe the post has asks "Remove this recipe?" first, saying who keeps a copy, and its save does not ask again. The server's refusal of the same rule (`code: RECIPE_TITLE_TOO_SHORT`) offers the same button in the banner.
3. **Recipe** (optional), in the recipe glossary's words (recipe audit 2026-10-27: a recipe, its items, its Recipe preview, credits):
   - **Access:** Free recipe ("Reward useful work"), Paid recipe ("Set a credit price") and No recipe ("Just the post"), three equal cards in one radio group (`radio`, checked and selected), as the web's `RecipeAccessCards` draws them on a phone.
   - **Price** (Paid only), directly under the cards: "Price in credits" (900 by default and as the placeholder; from 10, in steps of 10), then the money line, "Buyers pay 900 credits · You earn ~$7.65 (85%) · Payouts from $100", then "Before buying, people see your recipe preview and item titles — never what's inside." The web's line says "Buyers pay $9.00": the app never puts a cash price beside a recipe (App Review 2.1(b), 0.1.6), while what the seller earns is money, as Your Sales says it. A price the server would refuse says "Paid recipes start at 10 credits, in steps of 10." under the field.
   - **From this creation** (a recipe from a creation, a new post's or an edit's; owner, 2026-11-03): a creation's new post starts on Free with the creation's exact prompt as the locked item "Exact generation prompt", drawn with neither Edit nor Remove where its title and its text are both the creation's; an edit takes the prompt from the creation's own read. A recipe people have, or had before it was taken off (`resourceBundleEverUnlocked`), is never given the exact prompt, by the composer or the server: it opens as sold, with nothing unsaved, and its seller adds a prompt item as any other (#677's re-reviews). A creation an operator removed or its creator archived gives the recipe nothing: no locked card is added or kept, a new post of it starts on No recipe, and the server takes such a card out of any save. Every creation's recipe has it: one with a prompt item of its own keeps that one alone, and one whose own prompt is removed gets the exact one back (Undo puts theirs back in its place), as the server holds every save to (`lib/creation-recipe/`). "Exact prompt included." shows only while an item holds it. The saved inputs the server copies (`recipeCopyable`) show as thumbnails, "N saved inputs", an audio input as audio, and "Include creation references", off unless chosen, asks the publish or the save to copy them, and says that a remix gets an empty box for each input left out (#678). They are content: they show in What people receive as a read-only row ("Creation references", "Reference media · 2 files", taken out by the toggle) and make a recipe on their own. Once every offered input has its copy among the items it reads "Saved inputs included in this recipe. They are listed with the items below."; until then the toggle offers the rest, and a save that could not copy some says so in a dialog.
   - **What people receive:** the items, "Add item", and "Add your first item" while there are none. A post made from a creation says "Remix comes with this recipe: people who unlock it can remix your post.": any recipe on such a post includes its Remix, so there is no remix switch. Once people have the recipe, "3 people have this recipe. They keep the version they got and see your changes." sits above the items, and the recipe is edited like any other.
   - **Recipe preview** (required, 180): the one public text, with "Everyone sees this before unlocking." under it. It is suggested from the items as the first is saved ("Includes the prompt, reference media and the model settings.", the same sentence as the web's) and follows them while it still says what was suggested; once the creator writes their own it is theirs. An edit starts from the stored summary, else the preview, and saves it as both.
   - **Readiness:** "Finish the recipe" with what is missing ("Add at least one item."), "Set a valid price", or the recipe's ready state.

**Adding an item** opens a sheet (overlay host): "Add an item" lists Prompt or script, Reference media, Model settings and Guide or notes, then "More types" (expanded state spoken) for Workflow or project, Source assets, External link, Remix link and Other, each kind with a glyph of its own. Its editor holds "Item title" (public: "Everyone sees this before unlocking."), "Note shown after unlock", and the item's content. Reference media, Source assets and Other take files from **Photo library** (the system photo picker, several photos and videos at once) or **Files** (the document picker, for audio and documents); "Up to 50 MB each" is said before picking, and a photo over it is left out and named. A field's error shows only once the field is touched; until then a plain line beside the disabled "Save item" says what is missing ("Add a file to save this item.").

The footer holds the visibility (Public, Link only or Private; "Anyone with the link" in its menu, owner 2026-12-02) and the publish action: Publish public, Save private, or Save changes when editing. Unlike Next, the publish action waits: it is disabled while the summary says "Needs attention", while media is being picked, while the name and handle are being saved, and while a failed upload waits for Retry or Remove failed.

The header's back arrow returns to step 1 with everything kept, and Close leaves from either step. With unsaved changes, Close first asks "Leave this post?": Discard changes, or Save draft (kept on this device). The back swipe is off while there are unsaved changes, so Close is the way out.

Rules:

- "Post to feed" after generating and "Post this creation" in the reel both open the composer at step 1. Neither publishes immediately. On a two-pane window the creator has no Post to feed: a finished run offers its post on a card in the result pane (Create workspace below), which publishes from there and opens the composer, on the same draft, from More options.
- Only step 2 publishes. Step 1's button is Next, never a publish word. It once carried step 2's title and read as if the tap would publish.
- A creation's exact prompt is always in its recipe, locked (owner, 2026-11-03); its saved inputs attach only when the creator chooses them.
- Marketplace details appear only once a free or paid recipe is chosen.
- A template result posts its final media only; step 2 says so in place of the recipe choices.
- A recipe people have bought can be corrected: each save is a new version, and they keep the one they got.
- Saving an edit with "No recipe" over the recipe the post had asks first: "Remove this recipe?", "Its 4 items and files will be deleted." (and, when people have it, "The 3 people who have it keep their copy; it comes off sale."), Remove recipe or Keep recipe, which puts the choice back.
- A public post needs a claimed handle and a display name. Step 2 asks for them (above) when the profile was read; a refusal for an incomplete profile, which now happens only when it could not be read, offers Complete profile under the message. It opens Edit profile over the composer, which is there as it was when the profile saves or closes.
- When a save may have used the staged uploads (no answer, a server error, or the Made with refusal, which the server makes after moving them), the next publish uploads the new media again from the device, under the usual progress and Cancel. After any other refusal it sends the same uploads again.
- Removing something offers Undo just above the footer, where it stays in reach.
- A saved draft reopens on the step it was left on. Without one, the Recipe action (in the reel's rail and on the profile's creations; spoken "Manage recipe" or "Add a recipe") and the seller dashboard's Edit listing open step 2 (`focus=resources`). Either way, step 2 opens only when the details are complete; otherwise step 1 opens with the missing fields marked.
- After publishing, Profile opens on Posts with the new post in view; a saved edit returns to the screen that opened it. The share sheet comes first only when the composer was opened from Share on something not yet public (`shareAfterPublish=1`, which opens an edit on Public) and the post ended up public.
- On a foldable or a tablet the form, the Undo offer and the footer's buttons sit in the readable column (above); the header bar and the footer's bar keep the window's width.

### Projects

A project (owner, 2026-12-23) is a post with an optional final cut and up to 50 shots, each a creation of its creator's, in play order. Its limits, words and rules are the web's too (`lib/post-project-policy/`; `design-web.md` → Post page → A project).

- **Its card** in Home, on a profile, on a creator's page and in search is one item, the cover, with a chip that counts the shots (`components/project-chip.tsx`): "Project · 29 shots" over a feed card, the number alone over a small tile. In the reel and on a card the shots take Remix's place, "29 shots", since each is remixed on its own.
- **Its shots** lead its Details page (`components/project-shots.tsx`): a grid in the shape most of them have, two widescreen shots or three upright ones across a phone, four rows first and the rest behind Show all. The places are held while they are read, so nothing under them moves.
- **A shot, full screen** (`app/post/shots/[id].tsx`, `components/shot-viewer.tsx`): it plays on black in both schemes, with its title, what made it, its exact prompt once the recipe is taken, and Remix in one place under them. A swipe goes to the next; "Shot 3 of 29" is an adjustable control for a screen reader. One clip plays at a time, and the pictures either side are drawn once the screen has opened. On a wide window the words stand beside the picture. The shot is in the address (`?shot=3`), so Share sends a link that opens on it. Share is there wherever the project has a link, its creator's own included, and a share or a Remix counts for the project, for the page the shot was opened from and for the feed that dealt it. The exact prompt is offered to someone known to be without the recipe: while it is read, or to its holder, nothing is. A project read again while a shot is open keeps that shot, or the last there is. One no longer to be seen (covered as mature, made private, deleted) leaves the screen with that read, whatever was read before: back to the Details it was pressed on, which say "These shots are no longer on show.", or from a link to the post's own page. A lost connection goes on showing what was read. A mature project's shots come by hand from the page that uncovered it, are kept in no cache, and are covered again with it: with the app out of sight, or when the ten minutes that page began are over. The shot goes from the screen at once, under a screen opened over it too, and that screen stays.
- **Where one starts:** Profile's Creations, Select, then the bar: Post together for two to five, **Make a project** for any number, in the order they were chosen (`components/post-together.tsx`); and "Made it from many creations? Make a project" on New Post.
- **Its editor** (`app/post/project.tsx`, `components/project-composer.tsx`), new and existing alike: title, Story, the final cut, the shots one to a row, who sees it, the mature mark, and one button in a bar that says what is missing or what will be saved.
  - **The final cut** (`components/project-final-cut.tsx`, `lib/use-final-cut.ts`) comes from the phone's own picker and goes up as it is chosen. The row under it says how far it is, and offers another try, Replace, and the way back to the one the project had. Nothing in the box moves while a file goes up; one that fails adds its reason and the button to try again.
  - **A shot is moved** by its handle, with no wait (`components/project-shot-list.tsx`): the row lifts and follows the finger on the UI thread, the others make room and the numbers count live, and near the page's edges it scrolls, faster nearer the edge, until the end of the list is in sight and no further: the shot stops with its list, so a page that went on would carry it away from the finger. The handle is an adjustable control for a screen reader, with Move earlier, Move later, Move to the start and Move to the end, and says where the shot went. A held row is marked by its border and its ground, over the others, and by no shadow: one inside a scroller is redrawn on every frame. SwiftUI's list has a move of its own (`onMove`), which needs a list that scrolls itself and has no match on Android, so this one is ours.
  - **A removal or a reversal** offers Undo above the bar, and puts a shot back where it was, with its title.
  - **A title** too long for its field rests on its start on both platforms (Android would show its end), and Next on the keyboard goes on from the end of the next one.
  - **Adding shots** (`components/project-shot-picker.tsx`) opens a sheet over the finished creations, one height whatever it holds, with the ones the project has marked and the ones it cannot hold saying why. Closed while it adds, it adds nothing.
  - A save asks before it is left and goes on if it is; one that then ends otherwise than asked (refused, kept as a draft, marked mature) says so wherever its creator is. One that lands while another page stands over the editor goes on from there once the editor is in front again. The library's choice of creations ends with the project made of it, so a save that fails leaves it to start again from. Leaving with changes asks first, and the back swipe is off meanwhile. A session that ends under it leaves everything written in place, asks its creator to sign in, and comes back to the same editor; another account opens it anew.
- **On Profile** a new project is on the grid at once, on a plate that says "Preparing…" until its cover is made; the list is read again every five seconds until it is, for two minutes (`lib/use-project-cover-refresh.ts`). Any other post led by a clip joins the grid with its poster.
- **A creator's page** has a Projects tab for a creator with one. Its four tabs share the row by their words, and at larger text sizes the counts are spoken and not drawn. While projects it counts are still to be read, it never says there are none.

### Create workspace

`app/(tabs)/creator.tsx` and `components/media-creation-screen.tsx`. Job: the minimum input, the options when wanted, generate, then continue.

Create is a prompt-first single page for Image, Video and Motion, not a wizard.

- **Structure:** the tool switcher, the prompt, the model and its common settings, and references. Advanced settings are collapsed by default. Readiness and the generate action close the page. On an unfolded foldable or a tablet held upright the page and its floating Generate bar sit in the readable column (above); an expanded window puts them in a pane beside the result (below).
- **Cost:** it is visible before generating and matches the credits pill.
- **Inputs:**
  - The first-time path is prompt, then generate.
  - References are optional, except Motion's required character image and reference motion video, which come before the prompt.
  - Upload guidance says what is accepted and why.
  - Reference details shows the whole reference, picture or clip, centred across the sheet on black bands (`MediaPreview` with `letterbox`), because it is what the model is given. A clip in a reference tile is centred the same way.
  - Opening a remix shows the post as its creator made it, as the web's creators do (owner, 2026-11-04). Every way in counts: a Remix tap on any screen, Recreate, a link. The creator restores its source and drops a session an earlier opening saved, with an input or the prompt taken out (`claimRemixFreshStart` in `lib/remix-opening.ts`, once per route). Its own saves still serve that opening until a run in it succeeds: a creator keyed afresh on the same route (a new identity's screen) and effects that run again read them.
  - A remix's source row offers **Use as reference** (owner, 2026-11-02, as the web's creators do; `lib/remix-original-reference.ts`): the original picture goes among the image run's references, the original clip among the video run's clips where the model takes them, or as the motion run's clip in place of the one attached. The row then reads "Using original"; the reference's tile removes it. A clip comes with the length its post measured from that same file where it has one, so the phone reads nothing; otherwise it is read as a picked clip's is. Nothing is uploaded: it goes by its link and the creation it came from, the saved remix session keeps it for a resume, and when the creator may remix the original the start is handed a link to it (`resolveRemixResultMedia`).
  - A remix not given the creator's inputs (owner, 2026-11-03; the slots are `lib/remix-input-slots/`, shared with the web) opens with an empty box in place of each input the source keeps back, never its file, name or length; a buyer of the post's recipe gets back the inputs the recipe holds copies of, and boxes for the rest.
    - **The box** (`RemixInputSlotTile` in `components/media-creation-screen.tsx`): a dashed tile drawn as the rail's add tile is (`CompactRailAddButton`, the same border and fill), 96pt wide, titled by the @handle the prompt mentions it by, or else by its role's name ("Reference image 2"), with what it takes under it ("Add your image", "Add your video", "Add your audio", "Add your pictures"); the image rail's is as tall as its pictures (`compact`), the video rail's as its add tile. It sits after the rail's pictures and clips, after its tracks, or among the subjects. A frame, a motion run's character and its clip are no tile: the frame's or the input's own box (`CompactReferenceSlot`) takes the slot's title and action. A press picks the remixer's own (one picture, clip or track, or a subject's two to four pictures), the box shows that upload's progress, and the media takes the box's place named as the web names a fill (`remixSlotFillNaming`). A box something the draft holds already answers (a picture named `product`; a clip or a track only on a model that takes it under a handle) is neither drawn nor counted (`remixSlotAnsweringHandles`, the web's rule too).
    - **The banner:** "Remix source", over the page with the restore banner: "The creator kept 2 inputs to themselves. Add your own in the empty boxes.", counting the boxes the model draws. Its close puts it away for the rest of the remix session, a resume included; the boxes stay.
    - **The held Generate:** a mention of an empty box holds the run, in the prompt's message: "Add your own for @product in its box, or take @product out of the prompt." A box the chosen model has no place for (none of its kind, a story's pictures, or a clip the prompt names on a model whose clips take no handle) is drawn nowhere until a switch back, and its mention says "Seedance 2 has no place for @dance. Switch back, or take @dance out of the prompt." Enhance is told of every box its words mention, so a rewrite keeps the mention. A remix whose kept-back inputs could not be read is a failed restore (the banner's Retry restore), and the session keeps it (`inputSlotsUnread`), so every later visit reads the source again until a read names its boxes and brings back its copies; never boxes for good.
- **Models:** the model chip opens Choose model, a sheet of plain rows with hairlines between them (owner, 2026-12-25), in the catalog's order and the web's three parts (`lib/model-list-sections/`): Recommended, More models newest first, and "Older versions (10)", folded until pressed and open to begin with only when the model in use is one of them. A row names the model, the one word that says what to pick it for ("Anime", "New") in the sheet's accent, and a short line; at its end, the tick on the model in use, the price of the run a pick would leave Generate on ("19 credits") and the settings it is for ("480P · 5s"). Neither price nor balance moves a row. Prices load once the sheet has settled, the top rows first, in a space kept for them; a model with no price for this run shows none and can still be picked. Pressing Older versions brings its rows into view, and a search shows one flat list from its first result, older versions included. Order, words and lines are published with the catalog, so they change without an app update.
- **Enhance** never looks like the primary action.
- **Enhance's row:** under Enhance, Full or Light (the segmented control) says how much a press rewrites, and the writer chip beside it (a `SecondaryButton` with a chevron) says who writes it: Fast or an Advanced model, chosen in an action sheet that prices each and says that Fast writes a press an Advanced model cannot answer, refunding the difference (`lib/enhance-writers/`, shared with the web; the choice is kept on the device, `lib/enhance-writer-choice.ts`). Enhance names the writer and its price, "Enhance · Fast · 2 credits", so a choice kept from an earlier day is never a hidden charge, and an Advanced press that Fast wrote says so among the prompt's notes, with the refund (owner, 2026-12-20).
- **After generating:** the screen offers Post to feed (once there is a generation), Open Alerts, and Back to creator. It may also ask to turn on notifications. Progress survives leaving the screen and can be found in Alerts. The result is shown whole, across the column and centred on black bands (`letterbox` again), so a picture or clip of any shape is seen complete before it is posted. On an unfolded foldable or a tablet held upright that page sits in the readable column too, so the result's frame is the column's width, not the window's.
- **Beside the result on expanded windows** (`lib/create-pane-layout.ts`, `lib/generation-run-view.ts`; foldables and tablets plan, Phase 3, owner 2026-12-02). From 840pt wide and 480pt tall (`windowHoldsTwoPanes`, the reel's details panel's rule too) the image, video and motion creators are two panes, as the web's creators are from 1120px:
  - The inputs, their Generate bar with them, are a pane on the left: 42% of the window, between 400pt (a large phone) and 520pt. The run is a pane on the right, the rest of the window, behind a hairline, its heading level with the page's title.
  - The pane draws the run in the views the full-screen page draws, chosen in the same order (`generationRunView`): the wait, the result, a failure, a check that stopped, a start not confirmed. It draws one only while there is one to show (on its way, a check that stopped, a start not confirmed, the server's answer, or the words the run ended in), never a refused start as a run still going. It says what went wrong in the run's own words, kept apart from the page's message, which an upload or a limit reuses. It never opens over the page, and it drops the ✕ and the buttons that only hide the run or clear it (Back to creator): a result or a failure stays in it until the next run, under the settings the run was started with, not the draft edited since. The result is as tall as the pane can show it with its first action under it, the pager allowed for when a run made several (`createResultMediaHeight`; with the publish card, below, `createResultMediaHeightOverMeasuredCard` or `createResultMediaHeightBesideCard`), whole on black bands, except over the card, where its frame takes the result's own shape. The pane gives way to the keyboard as the page does, so its actions stay in reach while the prompt is typed in.
  - **The publish card** (`components/creation-publish-card.tsx`, `lib/use-creation-publish-card.ts`, `lib/creation-publish-card.ts`; W5 of the large-screen plan, owner 2026-12-03: "Yes, option (b)"). A finished run offers its post in the pane, as the web's creators do, in place of Post to feed and Share: a title (the suggested one, under the composer's own hint, "Suggested from your prompt. Edit it if you like."), "Posting as Name · @handle", who can see it (the composer's visibility sheet), the recipe as a line ("Free recipe", "Exact prompt included.", the saved inputs with their remove buttons), Allow remixes, the mature switch, Publish, and More options.
    - It is no second form. It holds the composer's own draft, started, restored, checked and sent by the composer's own functions (`lib/creation-publish.ts`), kept on the device under the composer's key, so More options opens the composer on what was typed, with no "Draft restored" (`from=creator-card`). The handed-over draft is where that visit starts: Back with nothing changed asks no question, and "Discard changes" goes back to the draft as the card had it, never to an empty one. Its request is the composer's plus `onlyIfUnposted`: a creation posted elsewhere while the card stood open is shown as Posted, as that post is stored (the answer's `visibility` and link, never this draft's), and nothing is written over. A publish that got no answer reads the creation again: Posted if it has a post, otherwise "We could not confirm this post" with Try again, the same request. A profile that cannot be read stops a public post with a reason and Try again; a private one needs none.
    - What the card does not draw it does not publish unseen: a draft with a story, a description, recipe items or a hand-written preview has "Review and publish", and a first public post (no name and handle yet) has "Add your name to publish"; both open the composer's last step. Free or Paid and the price are the composer's; the card says which the recipe is.
    - Where it stands (`createPublishPlacement`): beside a tall or square result (width over height up to 1.05) once the pane is 616pt wide (a 1062pt window), the result at its own height for its column; under the result otherwise, and while the shape is not known, with Publish pinned at the pane's foot so the result, the title and the button are seen together. Over the card the result is as tall as the pane leaves it once the pinned Publish (with its note, when it has one), the pager when the run made several, and the card down to the end of its title (the field, its hint and "Posting as") are counted, all measured as laid out, so a larger text size gives the title its room and Publish never covers it (`createResultMediaHeightOverMeasuredCard`; until the first layout a fixed allowance stands in, `createResultMediaHeightOverCard`). While the title is typed, Publish and the title keep the heights they had when the field took the focus: the suggestion's hint going at the first letter, or a line coming over Publish, never resizes the picture under the caret, which takes the new room once the field lets go or the keyboard goes, since Android keeps the field focused when Back puts the keyboard away; the keyboard coming back over that field holds them again (`createResultOverCardMeasuresWhileTyping`, `useKeyboardHidden`). The keyboard pads the area inside the measured one and never changes it. For a run of one whose creation states its size, the frame takes that shape, narrower than the pane for a tall one, with no band beside it (`createResultFrameOverCard`, `createResultOwnAspect`); a shape only the settings line names, or a run of several, keeps the pane-wide frame and its bands. Both looks are from the check at 960×700dp and text at 1.3 (2026-12-11; owner 2026-12-12: "Fix both"). The shape is the creation's own size, else the one its settings line names.
    - Once made: "Posted to the feed" (or "Shared by link", "Saved as a private post"), View your post, Share the link (only for a post with a link to hand out: not a private one, nor one archived or held, which reads "This creation already has a post") and the notifications offer. A post the card made is said to VoiceOver and TalkBack (`announceQueued`), and no draft is written back once it is made. A creation that already has a post opens on this.
    - Generate, in the bar and in the pane, waits while a publish is on its way. Nobody signed in, or a creation that cannot be read, keeps Post to feed and Share, which open the composer.
    - One pane never draws it: the run there is in a Modal, where Android's keyboard cannot be followed under a text field (`.claude/rules/mobile-runtime.md`), so phones, a medium window and a phone held sideways keep Post to feed.
  - A run that ends beside the page is announced ("Your image is ready.", "We couldn’t create this image.", `announceQueued`, both platforms); the wait's clock is not read out each second there, as the person may be typing beside it.
  - Before the tool has run, the pane says where the result will land: "Your image", the run's settings, and "Describe it in the prompt, then press Generate to see it here." (Motion: "Add a character and a motion clip, then press Generate to see it here.")
  - The Generate bar stays Generate, priced, over a result or a failure, since both are in view; while a start or a check is on its way it waits as "Generating…", with the page's own message over it (an upload that failed, why the tool cannot change yet). It does not say a failure the pane is saying (`creatorBarMessage`), as the web's bar does not beside its result; anything else it still says.
  - A turn keeps the draft and the run. The pane is drawn beside the page, never around it, so nothing on the page remounts. A run still on its way is open over the page again if the window narrows; once a run beside the page is over, nothing is left open over the page, so a later narrowing (a turn, a fold, split screen) shows the page and its bar ("View result"), never a finished run sliding up over work begun beside it.
  - A phone, a medium window and a short wide one (a phone turned sideways) are as before: the readable column, and the run over the page. `createLayout` answers every such window with the window's width and the column's margin, and the tests hold each to it (`create-pane-layout.test.ts`, and the screen's render at 360, 390, 701, 800 and 923pt wide).
- **Templates** (`components/media-template-screens.tsx`): a template's demo clip or its poster, an uploaded input, each step's output and the final result use that same frame. An uploaded clip is drawn without player controls, because its slot is one button that opens the picker.
- **Anime Studio** (`components/anime-studio-screen.tsx`) is one box, one button and one line under it (owner, 2026-12-22: "can we make this layout simpler"). The header alone names the screen. The box holds everything a scene is made from: the idea, a Start frame button that becomes the picture, and a chip with the length and quality that opens their menu. An end frame is offered only once there is a start frame (the model takes none alone): a dashed place marked End, beside the picture and of its size, so picking one moves nothing. Two pictures and the chip share a line on a phone 360 points wide; at large text the chip takes a line of its own. The button is whatever can be done next (Make it with its price, Get credits, Get the price again, Try again, Sign in to make it), and the line says why, or what the price covers. While a scene is being made nothing in the box could be used, so the scene's card stands in its place, and the box comes back when it ends.
  - In every studio template a tick box stands between the box and the button, "If refused, edit it automatically and try again", ticked (owner, 2026-12-27; `CheckRow`). It takes the place of a line that called a second try free: nothing beside a paid button says free, which reads as costing no credits. The words take any length, and are counted from near their limit rather than cut at it.
  - The scene's card tells its making step by step, as messages (owner, 2026-12-27: "logs like messages"; `components/studio-run-steps.tsx`): when, from the start, what was done, the picture or clip it made, the credits it took, and a chevron where there is more to read. The words are the server's. The time since the start counts beside the stage while the scene is made. A finished scene leads with its clip, its steps folded under "How it was made", and a 480p clip has Make final under it, whose button says what it waits for (the price, then the start).
- **Preview frames:** a `MediaPreview` given a height is as wide as its column at that height; with no height it is a 4:5 card of the column's width, as on the marketplace and unlock screens. A picture is cropped to fill the frame unless it is given `letterbox`. A clip is never cropped: the player shows it whole, so a clip of another shape than its frame always sits on black bands, in both schemes and with or without `letterbox`. What the player draws over that black (its loading sparkles, its failure notice) takes the dark palette in both schemes, as in the lightbox.

### Profile

`components/profile-dashboard.tsx`. The title (`pageTitle`, announced as a header), the profile header with edit, then Saved / Creations / Posts as a segmented control, then the grid.

- A signed-out profile invites sign-in without looking broken.
- Each segment's empty state says what will appear there.
- Creations and Posts each have independent Active / Archived filters, counted with the server's totals (the profile's `stats`, the rules the lists apply) and with the loaded items only where a server sends none. Creations adds Failed between them while a run failed, and keeps it while it is chosen, so clearing the last failure leaves its empty state in place; its rows are the failed runs, paged on their own (`status=failed`) so a large library is not read to find them, each opening the run's status page, and the Rendering strip stays above them. Archived creations are paged on their own too (`archived=only`), and open their scoped management feed for restoring, which reads the same pages. The filter reuses the existing accessible Pressable radio controls and theme tokens on both platforms, and its row wraps at larger text sizes; no new native module or gesture is needed.

- **On a wider window** (foldables and tablets plan, 2026-12-02; `lib/profile-grid-layout.ts`):
  - The grid follows the window, not the device (`lib/window-class.ts`). A phone keeps its three columns, drawn exactly as before. A wider window gets as many as keep a tile about a phone's (`PROFILE_GRID`), and never one over 160pt (frames of 704 to 710 take a fifth column, W6), counted in the content frame: four unfolded (621 beside the rail), four and five on a tablet held upright beside its sidebar open and folded (584, 720), seven and eight held sideways (1064, 1200), evenly spaced to the same 18pt edges.
  - The title, the header and its cards, the segmented control, the filter chips and an empty state sit in the readable column (640pt, centred, `readableColumnMaxWidth`), above a grid that spans the window. On a phone they run edge to edge as before.
  - A fold, an unfold or a turn keeps the tile at the top of the screen in place, drawn as the list lands: FlashList's own `maintainVisibleContentPosition` (on for this list) follows it by key, and rule 5 of `lib/keyed-masonry-layouts.ts` moves FlashList's offset in the same pass so it finds the tile however far down the grid (`__tests__/flash-list-grid-resize.test.ts`). The tile moves only by as much as the header above it grew or shrank: Profile's header reflows into the 640pt column on a fold or an unfold, and nothing scrolls the list for that (a creator page's header is a list item, so its tiles do not move).

### Alerts

`app/(tabs)/studio.tsx`. Titled "Alerts".

- Generation progress and history come first. Preferences follow, grouped as Generation updates, Creator activity, and Unlocks & credits, with the device's push state.
- Failures say what still works ("In-app history still works") and how to retry.
- Completed generations open their output.
- On a foldable or a tablet the list sits in the readable column (above).

### Credits

`app/(tabs)/pricing.tsx`. "Top up credits":

- the store's packs and Check for missing credits, which asks the server to find a charged pack whose credits never landed. Every pack is a consumable, so nothing on the page offers a store restore: App Review rejected 0.1.11 under guideline 3.1.1 for the old "restore" label (2026-12-07), and `__tests__/app-review-consumables-wording.test.ts` keeps that wording out of the app;
- a clear state for each reason a purchase can't happen, such as purchases unavailable in this build, turned off on the device, or packs unavailable;
- a guest can buy first and create an account later.

Buying and checking for missing credits show loading, success and error states. On a foldable or a tablet the page sits in the readable column (above), and the pack carousel's cards are sized from the column, as they are from the window on a phone.

**Credit History** (`app/credit-history.tsx`, from the balance card's Credit history row and from Profile's Credits card) lists every credit in and out, newest first, for a guest and an account alike: signed amounts, rows that are not buttons, load more, pull to refresh, and the words of the web's `/credits`. On a foldable or a tablet its list sits in the readable column, as Credits does.

### Settings

`app/settings.tsx`.

- Appearance is a segmented control with radio semantics (System, Light, Dark), and the change lands in the same frame.
- Below it come the account rows (profile, credits, invite, alerts), help, the legal pages, and account deletion.
- On a foldable or a tablet its rows sit in the readable column through `Screen` (above): they stretched 1250pt across a tablet held sideways, each chevron far from its label (Phase 0).
- A guest gets **Delete guest data** in the account deletion row's place: red, with no chevron because it acts in place, and a confirmation first that says the guest's creations, uploads and credits go for good and that creating an account first keeps them. The phone then starts again as a fresh guest on Home. An account's deletion stays on `app/delete-account.tsx`, which tells a guest who reaches it by link that no account is signed in and points here.
- **Blocked users** (`app/blocked-users.tsx`, under Privacy, for a signed-in account): whom you have blocked, newest first, each with Unblock. It is the one way to take a block back, because a blocked creator is left out of every feed, search and profile that would show them. Unblock asks first (`showConfirmDialog`), and the row leaves at the answer, not at the server's reply: a button that waits on the network reads as a tap that did not land. Rows being unblocked are left out of the list, not taken off it, so a refusal draws the row again in its place whatever else is on its way; on success the feeds a block emptied are read afresh, and a list cut at its limit is read again for the blocks before the ones shown. A list that cannot be read says so and never reads as empty. Its words live in `lib/blocked-users-view-model.ts`; the web has the same list at `/profile/blocked`.

### Onboarding

`app/onboarding.tsx`. It stays dark in both schemes, because its art is made for black. The app takes the phone's appearance from the first screen after it.

## Feeds And The Reel

What scrolls and swipes has a frame budget, and every rule here came from a measured regression on the phones. `feed-render-cost.test.ts` pins them.

- **Keep feed rows flat and unclipped.** Home and Profile share a byline → title → rounded media → story preview → outlined actions layout; text-only posts show the body below the title. Only the media is rounded; its preview and zoom source use `FEED_CARD_MEDIA_RADIUS`, and `feedCardMediaWidth` subtracts the shared inset so the image and measured source have the same width. `overflow: 'hidden'` on a card costs iOS an offscreen pass per card per frame.
- **No box shadows on scrolled content.** The create disc uses a path shadow over its opaque fill.
- **Gradients use React Native's own** on anything that mounts while scrolling or swiping: `experimental_backgroundImage` with `linearGradient()` from `lib/eased-fade.ts`, drawn by the render server. expo-linear-gradient paints on the main thread each time its view appears, which cost 16–27 ms per rail switch and per reel open on the iPhone.
- **Pause what nobody sees.**
  - Nothing on Home turns by itself: the shelf moves only when the person moves it.
  - The dock subscribes to the sampled colour only where it paints it.
- **One video plays at a time.**
  - The feed elects one player.
  - Set player properties once rather than on every hand-off, because AVPlayer writes stall iOS scrolling.
- **FlashList for every feed.**
  - The list header keeps its height through loading.
  - Masonry cells keep their place when a preview arrives.
- **Measure before and after** on the phones: Instruments on the iPhone, Perfetto on the Android. Keep only changes with a measured gain; feel is the final judge.

## Habit And Retention Patterns

Use positive loops:

- Immediate reward: after generation or publishing, show the result.
- Progress visibility: active jobs are easy to find.
- Saved inspiration: saving is one light tap with a visible pop.
- The remix loop: community work becomes a new creation quickly.
- Gentle status: credits and render state are visible but not stressful.

Avoid:

- Anxiety-based reminders.
- Streak mechanics unrelated to creator value.
- Surprise credit usage.
- Hiding failures.
- Gesture-only critical navigation.

## UX Writing

Voice: clear, short, creator-focused, specific about result and consequence.

Examples:

- Good: "Generate image". Avoid: "Submit".
- Good: "Add start frame". Avoid: "Upload".
- Good: "Costs 18 credits". Avoid: "Premium".
- Good: "Could not upload. Try a JPG, PNG, or HEIC under the limit." Avoid: "Upload failed."

Rules:

- Use action verbs, and explain cost before commitment.
- Explain model settings in terms of the result.
- Error messages say what happened, what still works, and what to do next.
- Empty states offer a next action.
- One name per thing across the app: the tab and its screen title both say Alerts.
- Ellipses are the `…` character, and a waiting button says what it is doing ("Publishing…").

## State Patterns

Every screen or component that fetches or mutates data covers:

- Empty.
- Loading: a skeleton in the content's shape, not a spinner, where the layout is known. A refresh shows the refresh book and a picture slow to arrive the loading sketch (Component System, above).
- Saving or uploading.
- Success.
- Error, with a retry.
- Signed-out, and guest where it differs.
- Insufficient credits where relevant.

Generation state language:

- `Ready`: inputs valid and cost known.
- `Uploading`: the file is moving to storage.
- `Starting`: the request was accepted.
- `Processing`: the model is working.
- `Completed`: the output is ready.
- `Failed`: explain and offer recovery.

## When Editing Mobile UI

1. Start with the job of the screen.
2. Reach for `Screen`, `AppText`, `Card`, the buttons, chips, inputs and status blocks first.
3. Take every value from `appTheme` and every colour from `useAppTheme()`.
4. Keep the existing behaviour unless the task changes the UX.
5. Move only the touched surface onto shared primitives, unless a shared primitive must change.
6. Check both schemes, a small width, the largest text size, and the loading, error and signed-out states. Check on a device or simulator, not only in tests.

Before a change is done, answer yes:

- Is the primary action obvious within three seconds?
- Does the screen use the shared tokens and primitives, in both schemes?
- Are type roles consistent, and does the text scale?
- Are icons Lucide, from the ramp, and labelled where needed?
- Are touch targets at least 44pt?
- Is cost visible before paid or generation actions?
- Are the empty, loading, error and success states covered?
- Does the screen respect safe areas and the dock?
- If it scrolls or swipes, does it follow [Feeds and the reel](#feeds-and-the-reel)?
- Does it still feel premium, calm and media-led?

## Final Principle

Magicbooklet mobile should be addictive because making and sharing content feels immediate, not because the interface is noisy. Make the useful path obvious, make the advanced path discoverable, and make every repeated element look like it came from the same product.
