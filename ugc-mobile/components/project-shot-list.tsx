import { GripVertical, ImageIcon, Play, X } from 'lucide-react-native';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, Text, TextInput, useWindowDimensions, View, type AccessibilityActionEvent, type ScrollView } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  Easing,
  measure,
  runOnJS,
  runOnUI,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useScrollOffset,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { StableMediaImage } from '@/components/media-preview';
import { SourceToolLogo } from '@/components/source-tool-logo';
import { IconButton } from '@/components/ui';
import { hexWithAlpha } from '@/lib/eased-fade';
import { haptic } from '@/lib/haptics';
import { creationItemLabel } from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
  PROJECT_WORDS,
  SHOT_TITLE_MAX_LENGTH,
  shotFrame,
  shotName,
  shotPlaceLabel,
  type ShotFrame,
} from '@/lib/post-project-policy/post-project-policy';
import type { ProjectDraftShot } from '@/lib/post-project-policy/project-draft';
import { movedPlaces, placeOfHeldShot, shotPlaces, shotScrolledTo, shotScrollStep, type ShotPlaces } from '@/lib/shot-reorder';
import { appTheme, fieldTypeStyle, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * A project's shots in the app's editor (owner, 2026-12-23), in play order, one to a row: its
 * number and picture, a title to write, what made it. A row is moved by the grip at its end, which
 * follows the finger and scrolls the page at its edges, or by a screen reader's actions on it; the
 * rows it passes slide out of its way. Next on the keyboard goes on to the next shot's title.
 *
 * The native lists were looked at first. SwiftUI's List moves its rows by itself (`onMove`, in
 * @expo/ui), but it scrolls itself where these rows are part of a form, and Compose has no such
 * list. The drag runs on the UI thread here, as the reel's progress bar does.
 */

/** A shot's picture in its row, whole in the shape most of the shots have. */
const PICTURES: Record<ShotFrame, { width: number; height: number }> = {
  wide: { width: 80, height: 45 },
  tall: { width: 42, height: 56 },
  square: { width: 54, height: 54 },
};

const ROW_GAP = 8;
/** Larger text makes the rows taller, up to here. */
const MAX_FONT_SCALE = 1.5;
/** Where a title nobody is writing in rests on Android, which else shows the end of one too long for its field. */
const TITLE_START = { start: 0, end: 0 };
const SLIDE = { duration: 180, easing: Easing.out(Easing.cubic) };
/** The longest a frame may count for: a stall must not throw the page. */
const LONGEST_FRAME_MS = 48;

/** The page the list is on: what a held row scrolls. Its `scrollProps` go on the page's scroll view. */
export function useShotListPage() {
  const scrollRef = useAnimatedRef<ScrollView>();
  const offset = useScrollOffset(scrollRef);
  return useMemo(() => ({ scrollRef, offset, scrollProps: { ref: scrollRef } }), [offset, scrollRef]);
}

type ShotListPage = ReturnType<typeof useShotListPage>;

type ShotListProps = {
  shots: readonly ProjectDraftShot[];
  disabled: boolean;
  page: ShotListPage;
  /** The first of the shots just added, which the page scrolls to. */
  reveal: string | null;
  onMove: (key: string, to: number) => void;
  onTitle: (key: string, title: string) => void;
  onRemove: (key: string) => void;
  /** A row was taken in the hand, or let go of. */
  onHeld: (held: boolean) => void;
};

export function ProjectShotList(props: ShotListProps) {
  const { fontScale } = useWindowDimensions();
  const scale = Math.max(1, Math.min(fontScale || 1, MAX_FONT_SCALE));
  // As tall as a finger needs, with its text at the ordinary size.
  const field = Math.round(24 * scale) + 20;
  const label = Math.round(16 * scale) + 4;
  // The rows are drawn anew at another text size: where each stands is counted in them.
  return <ShotRows key={field} {...props} field={field} label={label} />;
}

function ShotRows({ shots, disabled, page, reveal, onMove, onTitle, onRemove, onHeld, field, label }: ShotListProps & {
  /** The heights of a row's two lines. */
  field: number;
  label: number;
}) {
  const rowHeight = field + label + 12;
  const step = rowHeight + ROW_GAP;
  const count = shots.length;
  const frame = shotFrame(shots);
  const order = useMemo(() => shotPlaces(shots), [shots]);
  const inputsRef = useRef(new Map<string, TextInput>());
  // The row in the hand and the place it has reached, for the numbers and its look.
  const [hold, setHold] = useState<{ key: string; to: number } | null>(null);
  const drawn = hold ? movedPlaces(order, hold.key, hold.to) : order;

  // Where the rows belong, and where the last layout put them. A row is drawn at its own `y`, so
  // it stays where it is seen while the layout under it moves on; at rest the two are one, which
  // is where Android scrolls to when a title takes the focus.
  const places = useSharedValue<ShotPlaces>(order);
  const laidOut = useSharedValue<ShotPlaces>(order);
  const held = useSharedValue('');
  const raised = useSharedValue('');
  const heldTop = useSharedValue(0);
  const finger = useSharedValue(0);
  const grab = useSharedValue<Grab>({ y: 0, offset: 0, top: 0, listY: 0 });
  useLayoutEffect(() => {
    places.set(order);
    laidOut.set(order);
  }, [laidOut, order, places]);

  const onPass = useCallback((key: string, to: number) => {
    haptic.select();
    setHold({ key, to });
  }, []);
  const { scrollRef, offset } = page;
  const follow = useCallback(() => {
    'worklet';
    const key = held.get();
    const from = grab.get();
    const top = Math.max(0, Math.min(from.top + finger.get() - from.y + offset.get() - from.offset, (count - 1) * step));
    heldTop.set(top);
    const place = places.get()[key] ?? 0;
    const to = placeOfHeldShot(top, step, count, place);
    if (to === place) return;
    places.set(movedPlaces(places.get(), key, to));
    runOnJS(onPass)(key, to);
  }, [count, finger, grab, held, heldTop, offset, onPass, places, step]);
  const ticker = useFrameCallback((tick) => {
    'worklet';
    if (!held.get()) return;
    // Measured each time: on Android the page grows as the keyboard, put away at the pick-up, leaves.
    const view = measure(scrollRef);
    if (!view) return;
    const ms = Math.min(tick.timeSincePreviousFrame ?? 16, LONGEST_FRAME_MS);
    const from = grab.get();
    const by = shotScrollStep(finger.get() - view.pageY, from.y - view.pageY, view.height, ms);
    const list = { top: from.listY - view.pageY + from.offset, height: count * step - ROW_GAP };
    const next = shotScrolledTo(offset.get(), by, list, view.height);
    if (next !== offset.get()) {
      scrollTo(scrollRef, 0, next, false);
      // The page reports the scroll a frame later: the row must not wait for it.
      offset.set(next);
    }
    follow();
  }, false);

  const take = useCallback((key: string, at: number) => {
    Keyboard.dismiss();
    haptic.medium();
    setHold({ key, to: at });
    onHeld(true);
    ticker.setActive(true);
  }, [onHeld, ticker]);
  const letGo = useCallback((key: string, from: number, to: number) => {
    ticker.setActive(false);
    setHold(null);
    onHeld(false);
    if (to !== from) onMove(key, to);
  }, [onHeld, onMove, ticker]);
  // A row in the hand that goes from the list, its X pressed by another finger, takes its gesture
  // with it: nothing else would end the hold.
  const isHoldGone = hold !== null && order[hold.key] === undefined;
  useLayoutEffect(() => {
    if (!isHoldGone) return;
    held.set('');
    ticker.setActive(false);
    setHold(null);
    onHeld(false);
  }, [held, isHoldGone, onHeld, ticker]);
  const drag = useMemo(
    () => ({ places, laidOut, held, raised, heldTop, finger, grab, offset, follow, take, letGo }),
    [finger, follow, grab, held, heldTop, laidOut, letGo, offset, places, raised, take],
  );

  const register = useCallback((key: string, input: TextInput | null) => {
    if (input) inputsRef.current.set(key, input);
    else inputsRef.current.delete(key);
  }, []);
  // Read from here, so that a letter typed draws its own row alone.
  const latestShots = useRef(shots);
  useLayoutEffect(() => { latestShots.current = shots; }, [shots]);
  const goOn = useCallback((index: number) => {
    const next = latestShots.current[index + 1];
    if (!next) {
      Keyboard.dismiss();
      return;
    }
    const input = inputsRef.current.get(next.key);
    input?.focus();
    // It rests on its start there (`TITLE_START`), and is written on from its end.
    if (Platform.OS === 'android') input?.setSelection(next.title.length, next.title.length);
  }, []);

  // Shots just added come into view at the end of the list, which may be thirty rows down.
  const listRef = useAnimatedRef<View>();
  const shownKey = useRef<string | null>(null);
  const revealed = reveal === null ? undefined : order[reveal];
  useEffect(() => {
    // Once: the place it has later is its creator's doing.
    if (revealed === undefined || shownKey.current === reveal) return;
    shownKey.current = reveal;
    runOnUI(() => {
      const view = measure(scrollRef);
      const list = measure(listRef);
      if (!view || !list) return;
      const top = list.pageY - view.pageY + revealed * step;
      if (top < 0 || top + step > view.height) scrollTo(scrollRef, 0, offset.get() + top - view.height / 3, true);
    })();
  }, [listRef, offset, reveal, revealed, scrollRef, step]);

  return (
    <View ref={listRef} collapsable={false} testID="project-shot-list" style={{ height: count * step - ROW_GAP }}>
      {shots.map((shot, index) => (
        <ShotRow
          key={shot.key}
          shot={shot}
          index={index}
          place={drawn[shot.key] ?? index}
          total={count}
          step={step}
          rowHeight={rowHeight}
          field={field}
          label={label}
          picture={PICTURES[frame]}
          isHeld={hold?.key === shot.key}
          disabled={disabled}
          drag={drag}
          register={register}
          onNext={goOn}
          onMove={onMove}
          onTitle={onTitle}
          onRemove={onRemove}
        />
      ))}
    </View>
  );
}

/** Where a row was taken: the finger, the page's scroll, the row in its list, and where on the screen the list began. */
type Grab = { y: number; offset: number; top: number; listY: number };

/** What the rows share of a drag. */
type ShotDrag = {
  places: SharedValue<ShotPlaces>;
  laidOut: SharedValue<ShotPlaces>;
  held: SharedValue<string>;
  raised: SharedValue<string>;
  heldTop: SharedValue<number>;
  finger: SharedValue<number>;
  grab: SharedValue<Grab>;
  offset: SharedValue<number>;
  follow: () => void;
  take: (key: string, at: number) => void;
  letGo: (key: string, from: number, to: number) => void;
};

const MOVES = [
  { name: 'increment', label: 'Move later' },
  { name: 'decrement', label: 'Move earlier' },
  { name: 'first', label: 'Move to the start' },
  { name: 'last', label: 'Move to the end' },
];

const ShotRow = memo(function ShotRow({ shot, index, place, total, step, rowHeight, field, label, picture, isHeld, disabled, drag, register, onNext, onMove, onTitle, onRemove }: {
  shot: ProjectDraftShot;
  index: number;
  /** Where it stands while another is moved past it: its number. */
  place: number;
  total: number;
  step: number;
  rowHeight: number;
  field: number;
  label: number;
  picture: { width: number; height: number };
  isHeld: boolean;
  disabled: boolean;
  drag: ShotDrag;
  register: (key: string, input: TextInput | null) => void;
  onNext: (index: number) => void;
  onMove: (key: string, to: number) => void;
  onTitle: (key: string, title: string) => void;
  onRemove: (key: string) => void;
}) {
  const theme = useAppTheme();
  const [isWriting, setIsWriting] = useState(false);
  const { key } = shot;
  const { places, laidOut, held, raised, heldTop, finger, grab, offset, follow, take, letGo } = drag;
  const y = useSharedValue(index * step);
  useAnimatedReaction(
    () => (held.get() === key ? null : places.get()[key] ?? null),
    (at, before) => {
      // Its first place is where it was drawn, and one let go of settles by itself.
      if (at !== null && before !== null && at !== before) y.set(withTiming(at * step, SLIDE));
    },
  );
  const style = useAnimatedStyle(() => {
    const top = (laidOut.get()[key] ?? index) * step;
    return {
      top,
      zIndex: raised.get() === key ? 1 : 0,
      transform: [{ translateY: (held.get() === key ? heldTop.get() : y.get()) - top }],
    };
  });

  const canMove = !disabled && total > 1;
  const gesture = useMemo(() => Gesture.Pan()
    .enabled(canMove)
    .minDistance(1)
    .maxPointers(1)
    .shouldCancelWhenOutside(false)
    .onBegin((event) => {
      'worklet';
      if (held.get()) return;
      const top = (places.get()[key] ?? index) * step;
      // By the finger in the row and the row as it is drawn: what is measured lags behind a page just scrolled.
      grab.set({ y: event.absoluteY, offset: offset.get(), top, listY: event.absoluteY - event.y - y.get() });
      finger.set(event.absoluteY);
      heldTop.set(top);
      raised.set(key);
      held.set(key);
      runOnJS(take)(key, index);
    })
    .onUpdate((event) => {
      'worklet';
      if (held.get() !== key) return;
      finger.set(event.absoluteY);
      follow();
    })
    .onFinalize(() => {
      'worklet';
      if (held.get() !== key) return;
      const to = places.get()[key] ?? index;
      y.set(heldTop.get());
      y.set(withTiming(to * step, SLIDE));
      laidOut.set(places.get());
      held.set('');
      runOnJS(letGo)(key, index, to);
    }), [canMove, finger, follow, grab, held, heldTop, index, key, laidOut, letGo, offset, places, raised, step, take, y]);

  const onAction = (event: AccessibilityActionEvent) => {
    const last = total - 1;
    const to = { increment: index + 1, decrement: index - 1, first: 0, last }[event.nativeEvent.actionName];
    if (to !== undefined && to !== index && to >= 0 && to <= last) onMove(key, to);
  };

  const name = shotName(shot.title, index);
  const made = shot.creation ? creationItemLabel(shot.creation) : null;
  const Glyph = shot.mediaKind === 'video' ? Play : ImageIcon;
  return (
    // On the page's own ground: the card's colour lets what is behind it through, and a moving shot passes over others.
    <Reanimated.View
      testID="project-shot-row"
      style={[{ position: 'absolute', left: 0, right: 0, height: rowHeight, borderRadius: appTheme.radii.md, borderCurve: 'continuous', backgroundColor: theme.colors.background }, style]}
    >
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: 8,
          borderRadius: appTheme.radii.md,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: isHeld ? theme.colors.primary : theme.colors.borderSubtle,
          backgroundColor: isHeld ? theme.colors.surfaceStrong : theme.colors.surface,
        }}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            ...picture,
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            borderRadius: appTheme.radii.xs,
            borderCurve: 'continuous',
            backgroundColor: theme.colors.surfaceInset,
          }}
        >
          {shot.previewUrl ? (
            <StableMediaImage
              url={shot.previewUrl}
              cacheKey={`project-shot-draft:${key}`}
              diagnosticsSurface="project-editor"
              style={{ position: 'absolute', inset: 0 }}
            />
          ) : <Glyph size={appTheme.icon.sm} color={theme.colors.faint} />}
          <View style={{ position: 'absolute', top: 3, left: 3, minWidth: 20, alignItems: 'center', paddingHorizontal: 5, borderRadius: appTheme.radii.pill, backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.72) }}>
            <Text maxFontSizeMultiplier={1.2} style={{ color: mediaColors.onMedia, fontSize: 11, lineHeight: 16, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{place + 1}</Text>
          </View>
        </View>
        <View style={{ flex: 1, minWidth: 0, paddingLeft: 10 }}>
          <TextInput
            ref={(input) => {
              register(key, input);
              return () => register(key, null);
            }}
            value={shot.title}
            onChangeText={(title) => onTitle(key, title)}
            editable={!disabled}
            maxLength={SHOT_TITLE_MAX_LENGTH}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            placeholder={PROJECT_WORDS.shotTitlePlaceholder}
            placeholderTextColor={theme.colors.faint}
            accessibilityLabel={`Title of ${shotPlaceLabel(index, total).toLowerCase()}`}
            returnKeyType={index + 1 < total ? 'next' : 'done'}
            submitBehavior="submit"
            selection={Platform.OS === 'android' && !isWriting ? TITLE_START : undefined}
            onFocus={() => setIsWriting(true)}
            onBlur={() => setIsWriting(false)}
            onSubmitEditing={() => onNext(index)}
            style={{ height: field, padding: 0, color: theme.colors.text, ...fieldTypeStyle('bodySm'), fontWeight: '700' }}
          />
          <View style={{ height: label, flexDirection: 'row', alignItems: 'flex-start', gap: 5 }}>
            {made ? <SourceToolLogo label={made.name} size={16} /> : null}
            <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE} style={{ flex: 1, color: theme.colors.muted, ...appTheme.type.caption, fontVariant: ['tabular-nums'] }}>
              {made ? made.text : shot.isDeleted ? PROJECT_WORDS.deletedShot : ''}
            </Text>
          </View>
        </View>
        <IconButton icon={X} label={`Remove ${name}`} variant="plain" disabled={disabled} onPress={() => onRemove(key)} />
        <GestureDetector gesture={gesture}>
          <View
            collapsable={false}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={`Move ${name}`}
            accessibilityValue={{ text: shotPlaceLabel(place, total) }}
            accessibilityState={{ disabled: !canMove }}
            // An empty list, never undefined, which Android would not clear.
            accessibilityActions={canMove ? MOVES : []}
            onAccessibilityAction={onAction}
            testID="project-shot-grip"
            style={{ alignSelf: 'stretch', width: 44, alignItems: 'center', justifyContent: 'center', opacity: canMove ? 1 : 0.3 }}
          >
            <GripVertical size={appTheme.icon.compact} color={theme.colors.muted} />
          </View>
        </GestureDetector>
      </View>
    </Reanimated.View>
  );
});
