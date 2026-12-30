'use client';

import Link from 'next/link';
import { ChevronLeft, ChevronRight, Coins, Gift, Play, Send, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

import { getAccentClasses, Text, type UiAccent } from '@/components/DesignSystem';
import { HoverVideo } from '@/components/HoverVideo';
import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import { useMediaLoadingPreferences } from '@/components/useMediaLoadingPreferences';
import { CREATOR_TOOLS } from '@/lib/creator-tools';
import { HOME_SHELF_MIN_CREATIONS, type HomeShelfAction, type HomeShelfCreation, type HomeShelfItem } from '@/lib/home-shelf';
import {
  HOME_SHELF_AUTO_ADVANCE_MS,
  nextShelfScrollLeft,
  shelfAutoAdvanceRuns,
} from '@/lib/home-shelf-auto-advance';
import {
  HOME_SHELF_RING_ROUNDS,
  homeShelfRing,
  homeShelfRingReadable,
  homeShelfRingTurn,
  homeShelfRingTurnBack,
} from '@/lib/home-shelf-ring';
import { useWelcomePromise } from '@/lib/welcome-promise';
import {
  getHomeShelfRemovalsVersion,
  isRemovedFromHomeShelf,
  subscribeHomeShelfRemovals,
} from '@/lib/home-shelf-removals';
import {
  formatHomeShelfPrice,
  homeShelfActionCopy,
  homeShelfBadge,
  homeShelfCreatorLabel,
} from '@/lib/home-shelf-copy';

/**
 * The "Make this" shelf at the top of the home column (`home-shelf.ts` says
 * what goes in it, `home-shelf-copy.ts` what it says). Three cards and a sliver
 * of the fourth on a laptop, two and a sliver on a phone, scrolled by touch,
 * trackpad or the arrows.
 *
 * The row cycles: one card every four seconds, and after the last card the
 * first again, still moving the same way (`home-shelf-auto-advance.ts`, owner
 * 2026-11-28). It never rewinds. It is drawn as a ring (`home-shelf-ring.ts`):
 * the lineup twice, every card a real one, and the cards gone off the left
 * edge drawn again at the end whenever the row settles past the middle of its
 * track, while its offset goes back by as many steps before the browser
 * paints. The loop does not end: it yields while a pointer or the focus is
 * inside the row, while the shelf is off screen and while the tab is in the
 * background, and picks up again on its own each time. Under Reduce Motion it
 * never steps at all.
 *
 * The first clip card in view plays a muted preview, on a phone as with a
 * mouse, never under Reduce Motion or Save-Data — whichever drawing of the
 * lineup it belongs to, so a clip coming round again plays as soon as it is
 * first in view, and goes on playing as the row carries it along. One clip
 * plays on the page at a time: as between the feed's own cards, the one that
 * starts last pauses the rest (`useInlineMediaPlayback`), except that the
 * shelf's clips are ambient: one gives way to a feed clip playing on screen
 * and waits for it to stop, so a window showing both does not see the feed's
 * clip cut at every step of the row (owner, 2026-12-14). A step
 * hands the clip on the same way a drag does — the observer below picks the
 * new first card in view once the step settles.
 */

const ACTION_LOOK: Record<HomeShelfAction['id'], { icon: LucideIcon; accent: UiAccent }> = {
  post: { icon: Send, accent: 'video' },
  invite: { icon: Gift, accent: 'commerce' },
  earn: { icon: Coins, accent: 'workflow' },
};

/** The tools the row ends on: the same catalogue as /create, without the canvas. */
const START_BLANK_TOOLS = CREATOR_TOOLS.filter((tool) => tool.id !== 'workflow');

/** One card's picture as a data URL, for the page to show before any file has arrived. */
export type HomeShelfInlinePoster = { creationId: string; dataUrl: string };

export default function HomeShelf({
  items,
  offerFreeToTry,
  inlinePoster = null,
}: {
  items: HomeShelfItem[];
  /** The picture the signed-out page carries within itself (`AnonymousHome`). */
  inlinePoster?: HomeShelfInlinePoster | null;
  /**
   * True on the signed-out home. "Free to try" promises the welcome credits,
   * which only someone without an account is still owed.
   */
  offerFreeToTry: boolean;
}) {
  // What the viewer has since blocked, hid or reported in the feed below
  // leaves the row too (`home-shelf-removals.ts`); too few left, no row.
  const removalsVersion = useSyncExternalStore(subscribeHomeShelfRemovals, getHomeShelfRemovalsVersion, () => 0);
  // Not where an account has signed in on this browser (owner, 2026-11-09; `welcome-promise.ts`).
  const welcomePromise = useWelcomePromise();
  const visibleItems = useMemo(() => {
    void removalsVersion;
    const kept = items.filter((item) => (
      item.kind !== 'creation' || !isRemovedFromHomeShelf({ postId: item.id, creatorId: item.creator.id })
    ));
    const creations = kept.filter((item) => item.kind === 'creation').length;
    return creations >= HOME_SHELF_MIN_CREATIONS ? kept : [];
  }, [items, removalsVersion]);

  if (visibleItems.length === 0) return null;

  // A new lineup (a card the viewer hid, a fresh answer) is a new row, at its
  // start, with a ring of its own: the turns counted for the old lineup mean
  // nothing for this one.
  return (
    <HomeShelfRow
      key={visibleItems.map((item) => `${item.kind}-${item.id}`).join(' ')}
      items={visibleItems}
      offerFreeToTry={offerFreeToTry && welcomePromise}
      inlinePoster={inlinePoster}
    />
  );
}

/** The index of the card holding the focus, or -1 where none in the row does. */
function focusedCardIndex(track: HTMLElement) {
  const active = document.activeElement;
  if (!active || !track.contains(active)) return -1;
  return [...track.children].findIndex((child) => child.contains(active));
}

/**
 * The row's place, held while a signed-in member's shelf streams in, so the
 * feed below does not jump when it lands. Same classes, so the same size.
 */
export function HomeShelfPlaceholder() {
  return (
    <div className="home-shelf mb-6" aria-hidden>
      {/* The real header's words, unseen, so its height follows the type ramp. */}
      <div className="invisible mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <Text as="p" variant="cardTitle">Make this</Text>
          <Text variant="bodySm" className="truncate">Real creations, one tap to make your own</Text>
        </div>
        <span className="min-h-12 shrink-0" />
      </div>
      <div className="home-shelf-track">
        {[0, 1, 2, 3].map((slot) => (
          <div key={slot} className="home-shelf-item">
            <div className="home-shelf-card home-shelf-card--media bg-[var(--ui-surface-raised)]" />
          </div>
        ))}
      </div>
    </div>
  );
}

function HomeShelfRow({
  items,
  offerFreeToTry,
  inlinePoster,
}: {
  items: HomeShelfItem[];
  offerFreeToTry: boolean;
  inlinePoster: HomeShelfInlinePoster | null;
}) {
  const trackRef = useRef<HTMLUListElement | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const { prefersReducedMotion, saveData } = useMediaLoadingPreferences();
  const [playingId, setPlayingId] = useState<string | null>(null);
  const clipsAllowed = !prefersReducedMotion && !saveData;
  // The auto-advance gates (`home-shelf-auto-advance.ts` holds the rule).
  // `onScreen` starts false and the observer below settles it on its first
  // callback, so a shelf below the fold never steps before it is reached —
  // except where there is no observer to settle it (jsdom, a very old
  // browser), which starts true rather than leaving the row still for ever.
  // Read here rather than in the effect: nothing draws from it, so the server
  // and the client reaching different answers changes no markup.
  const [onScreen, setOnScreen] = useState(() => typeof IntersectionObserver === 'undefined');
  const [pageVisible, setPageVisible] = useState(true);
  // Two holds, counted apart. One flag for both let a mouse take away what the
  // keyboard was holding: clicking an arrow sets the pointer's hold and the
  // focus's together, and moving the mouse off then cleared the lot while the
  // arrow still had the focus, so the row started stepping under a control the
  // reader was still on.
  const [pointerInside, setPointerInside] = useState(false);
  const [focusInside, setFocusInside] = useState(false);
  const pointerWithin = pointerInside || focusInside;

  /**
   * The row's geometry, measured from the laid-out cards rather than from the
   * CSS, so it follows the breakpoint that widened them and the gap between
   * them without this file repeating either number. Every card is the same
   * width, so one drawing of the lineup is exactly `cardCount` steps — which
   * means it can be measured before the ring draws it a second time, and the
   * second drawing added only once the row is known to cycle.
   */
  const cardCount = items.length + 1;
  const measureTrack = useCallback(() => {
    const track = trackRef.current;
    const first = track?.children[0] as HTMLElement | undefined;
    if (!track || !first) return null;
    const second = track.children[1] as HTMLElement | undefined;
    // Read from the drawn boxes, which keep the fractions a laptop's card width
    // has; `offsetLeft` and `offsetWidth` round to whole pixels, and a turn set
    // back by a rounded step drew the row a pixel off (Chromium, 2026-11-29).
    // The offsets stand in where nothing is drawn (jsdom).
    const firstBox = first.getBoundingClientRect();
    const boxStep = second ? second.getBoundingClientRect().left - firstBox.left : firstBox.width;
    const step = boxStep > 0 ? boxStep : second ? second.offsetLeft - first.offsetLeft : first.offsetWidth;
    const cardWidth = firstBox.width > 0 ? firstBox.width : first.offsetWidth;
    // The track's own leading padding is where the first card starts in its
    // scrolled content (it keeps room for the focus ring, and on a phone the
    // gutter).
    const leading = Number.parseFloat(window.getComputedStyle(track).paddingLeft) || 0;
    return { step, setWidth: step * cardCount, clientWidth: track.clientWidth, cardWidth, leading };
  }, [cardCount]);

  // Whether one drawing is at least as wide as the row shows, which is both
  // what lets the ring turn unseen and what says there is anything to step to.
  // With it, the geometry the readable copies are worked out from.
  const [setCoversRow, setSetCoversRow] = useState(false);
  // How many cards the ring has turned, and for how many drawings of the lineup.
  const [turned, setTurned] = useState({ rounds: 1, cards: 0 });
  const [geometry, setGeometry] = useState<{ step: number; cardWidth: number; leading: number; clientWidth: number } | null>(null);
  const syncMetrics = useCallback(() => {
    const measured = measureTrack();
    const covers = measured !== null && measured.setWidth > 0 && measured.setWidth >= measured.clientWidth;
    // The same value while nothing has changed, so a resize does not re-render
    // every card at the resize event's rate.
    setSetCoversRow((current) => (current === covers ? current : covers));
    // A row that no longer cycles draws the lineup once and from its start: a
    // ring turned before the window narrowed must not come back turned.
    if (!covers) setTurned((current) => (current.rounds === 1 && current.cards === 0 ? current : { rounds: 1, cards: 0 }));
    setGeometry((current) => {
      if (!measured) return current;
      const { step, cardWidth, leading, clientWidth } = measured;
      return current && current.step === step && current.cardWidth === cardWidth
        && current.leading === leading && current.clientWidth === clientWidth
        ? current
        : { step, cardWidth, leading, clientWidth };
    });
  }, [measureTrack]);

  // Measured from the track itself rather than from the window, so a sidebar
  // opening or the type ramp growing re-measures too. The observer calls back
  // once as soon as it starts watching, which is the first measurement.
  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => syncMetrics());
    observer.observe(track);
    return () => observer.disconnect();
  }, [syncMetrics]);

  // The ring (`home-shelf-ring.ts`): the lineup once until the row is known to
  // cycle, then three times, with however many cards have been turned.
  const rounds = setCoversRow ? HOME_SHELF_RING_ROUNDS : 1;
  const turns = turned.rounds === rounds ? turned.cards : 0;
  const drawn = useMemo(() => homeShelfRing({ slots: cardCount, rounds, turns }).map((place) => ({
    ...place,
    item: place.slot < items.length ? items[place.slot] : null,
    key: `${place.slot < items.length ? `${items[place.slot].kind}-${items[place.slot].id}` : 'start-blank'}:${place.round}:${place.laps}`,
  })), [cardCount, items, rounds, turns]);
  // Where the row last settled: which copy of each card is the one the
  // keyboard and assistive technology reach (`homeShelfRingReadable`).
  const [restLeft, setRestLeft] = useState(0);
  const readable = useMemo(() => (
    geometry
      ? homeShelfRingReadable({ cards: drawn, scrollLeft: restLeft, ...geometry })
      : drawn.map((card) => card.round === 0)
  ), [drawn, geometry, restLeft]);

  // The first clip card fully in view plays; scrolling hands the clip on. The
  // viewport is the root, so a shelf scrolled off the page plays nothing, and
  // the track's own overflow still clips what it measures. Watched afresh after
  // every turn, which adds cards at the end.
  useEffect(() => {
    const track = trackRef.current;
    if (!track || !clipsAllowed || typeof IntersectionObserver === 'undefined') return;

    const visible = new Set<string>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.clipId;
        if (!id) continue;
        if (entry.intersectionRatio >= 0.6) visible.add(id);
        else visible.delete(id);
      }
      const first = [...track.querySelectorAll<HTMLElement>('[data-clip-id]')]
        .find((card) => visible.has(card.dataset.clipId ?? ''));
      setPlayingId(first?.dataset.clipId ?? null);
    }, { threshold: [0, 0.6, 1] });

    track.querySelectorAll('[data-clip-id]').forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [clipsAllowed, drawn]);

  // Whether the shelf is on screen. Half of it is enough: the row is wide and
  // short, and a shelf half under the fold is still being looked at.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => setOnScreen(entries[entries.length - 1]?.isIntersecting ?? false),
      { threshold: 0.5 },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const sync = () => setPageVisible(document.visibilityState === 'visible');
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  // A smooth scroll of the row's own — a step, an arrow press, the settle onto
  // an edge after a turn from the end — and where it is going. A `scrollend`
  // from an earlier instant scroll can arrive while it runs (Chromium sends it
  // the frame after), and a turn then would set the offset and cut the scroll
  // short: the back arrow at the start of the row did nothing that way. Until
  // the row arrives, or a second and a half has gone, a settle is left alone.
  const glideRef = useRef<{ target: number; until: number } | null>(null);
  // Snapping suspended while a turn from the end of the track settles onto the
  // next card's edge (`turnRing`); it comes back once the row is there.
  const snapSuspendedRef = useRef(false);
  // A finger on the row. One resting mid-drag sends no scroll events, so where
  // `scrollend` is missing, a pause in them is no rest while it is down. Touch
  // events, not pointer events: a touch screen cancels the pointer as soon as
  // the pan starts, while the touch lasts until the finger lifts.
  const touchingRef = useRef(false);

  /** Snapping back on, if a turn had suspended it. */
  const restoreSnap = useCallback((track: HTMLElement) => {
    if (!snapSuspendedRef.current) return;
    snapSuspendedRef.current = false;
    track.style.scrollSnapType = '';
  }, []);

  const glideTo = useCallback((left: number) => {
    const track = trackRef.current;
    if (!track) return;
    // Already there: a scroll that goes nowhere sends no `scrollend`, and a glide
    // waiting for one would hold every settle, and the stepping, until it expired.
    if (Math.abs(left - track.scrollLeft) <= 1) {
      glideRef.current = null;
      restoreSnap(track);
      return;
    }
    glideRef.current = { target: left, until: performance.now() + 1500 };
    track.scrollTo({ left, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  }, [prefersReducedMotion, restoreSnap]);

  /**
   * Turn the ring if the row has settled past the middle of its track: the
   * cards gone off its left edge are drawn again at its end, committed at once
   * (`flushSync`), and the offset is set to show the same picture before the
   * browser paints. Set, not moved by: a browser that re-snaps after the cards
   * change (scroll snapping keeps the snapped card) may already be there, and a
   * relative move would then go twice as far. Never the card holding the focus:
   * taking it off the page moves the focus away without a blur.
   *
   * From the end of the track the same picture is not on a card's edge, and a
   * snapping row set there jumps to the nearest edge. So snapping is suspended
   * for that turn, the row is set to the same picture, and it then glides
   * forward onto the next edge, where snapping comes back.
   */
  const turnRing = useCallback(() => {
    const track = trackRef.current;
    const measured = measureTrack();
    if (!track || !measured || rounds < HOME_SHELF_RING_ROUNDS) return measured;
    const turn = homeShelfRingTurn({
      scrollLeft: track.scrollLeft,
      clientWidth: measured.clientWidth,
      cardCount: track.children.length,
      cardWidth: measured.cardWidth,
      step: measured.step,
      leading: measured.leading,
    });
    const focused = focusedCardIndex(track);
    const cards = focused >= 0 ? Math.min(turn.cards, focused) : turn.cards;
    if (cards <= 0) return measured;
    const scrollLeft = turn.scrollLeft + (turn.cards - cards) * measured.step;
    const stops = scrollLeft / measured.step;
    const offGrid = Math.abs(stops - Math.round(stops)) > 0.01;
    if (offGrid) {
      snapSuspendedRef.current = true;
      track.style.scrollSnapType = 'none';
    }
    flushSync(() => {
      setTurned((current) => ({
        rounds: HOME_SHELF_RING_ROUNDS,
        cards: (current.rounds === HOME_SHELF_RING_ROUNDS ? current.cards : 0) + cards,
      }));
      // The readable copies follow in the same commit, so the card on screen is
      // never hidden for a frame.
      setRestLeft(scrollLeft);
    });
    track.scrollLeft = scrollLeft;
    if (offGrid) glideTo(Math.ceil(stops - 0.01) * measured.step);
    return measured;
  }, [glideTo, measureTrack, rounds]);

  // As soon as the row settles — after a step of its own as much as after a
  // viewer's own scroll — the ring turns if it has gone past the middle, and the
  // readable copies follow the new rest. Where `scrollend` is not supported, a
  // pause in the scroll events with no pointer pressed stands in for it.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    // A settle skipped for a glide still on its way runs again once the glide
    // has had its time, so a glide cut short (the focus scrolled a card into
    // view mid-step) cannot leave the row unsettled. Never under a finger: the
    // row is the viewer's until it lifts, and the next rest or step settles it.
    let retry: number | undefined;
    const settle = () => {
      window.clearTimeout(retry);
      const glide = glideRef.current;
      if (glide) {
        const left = glide.until - performance.now();
        if (Math.abs(track.scrollLeft - glide.target) > 1 && left > 0) {
          retry = window.setTimeout(() => {
            if (!touchingRef.current) settle();
          }, left + 50);
          return;
        }
        glideRef.current = null;
      }
      restoreSnap(track);
      turnRing();
      setRestLeft(track.scrollLeft);
      // A card can leave the page with the focus in it (a new lineup), which
      // sends no blur; the hold the focus set must not outlive it. A window in
      // the background keeps its focused element without holding the focus.
      setFocusInside(document.hasFocus() && Boolean(sectionRef.current?.contains(document.activeElement)));
    };
    // The viewer has taken the row over: whatever glide was running is theirs
    // now, and their own scroll snaps as it always does.
    const onTake = () => {
      glideRef.current = null;
      restoreSnap(track);
    };
    const onTouchStart = () => {
      touchingRef.current = true;
      onTake();
    };
    const listen = (scrolled: () => void, touchEnded: () => void) => {
      // The row is let go once no finger that went down on it is still down. A
      // finger elsewhere on the page holds nothing here, and its own touchend,
      // sent where it went down, never reaches the row.
      const onTouchEnd = (event: TouchEvent) => {
        const onRow = Array.from(event.touches).some(
          (touch) => touch.target instanceof Node && track.contains(touch.target),
        );
        if (onRow) return;
        touchingRef.current = false;
        touchEnded();
      };
      track.addEventListener('pointerdown', onTake);
      track.addEventListener('wheel', onTake, { passive: true });
      track.addEventListener('touchstart', onTouchStart, { passive: true });
      track.addEventListener('touchend', onTouchEnd);
      track.addEventListener('touchcancel', onTouchEnd);
      const scrollEvent = 'onscrollend' in window ? 'scrollend' : 'scroll';
      track.addEventListener(scrollEvent, scrolled, { passive: true });
      return () => {
        track.removeEventListener('pointerdown', onTake);
        track.removeEventListener('wheel', onTake);
        track.removeEventListener('touchstart', onTouchStart);
        track.removeEventListener('touchend', onTouchEnd);
        track.removeEventListener('touchcancel', onTouchEnd);
        track.removeEventListener(scrollEvent, scrolled);
      };
    };
    if ('onscrollend' in window) {
      const stop = listen(settle, () => {});
      return () => {
        window.clearTimeout(retry);
        stop();
      };
    }
    let timer: number | undefined;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!touchingRef.current) settle();
      }, 150);
    };
    const stop = listen(later, later);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(retry);
      stop();
    };
  }, [restoreSnap, turnRing]);

  /** One card forward, after any turn the row was owed. */
  const autoAdvance = useCallback(() => {
    const track = trackRef.current;
    // Never under a finger: a touch screen lets the pointer go as the pan starts,
    // so the pointer's hold has already lifted from a finger resting mid-drag.
    if (!track || touchingRef.current) return;
    const glide = glideRef.current;
    if (glide) {
      // A turn from the end still settling onto its edge: that is this step.
      if (performance.now() < glide.until) return;
      // One that never arrived holds nothing any more.
      glideRef.current = null;
      restoreSnap(track);
    }
    const measured = turnRing();
    if (!measured || measured.step <= 0) return;
    if (glideRef.current) return;
    glideTo(nextShelfScrollLeft({ scrollLeft: track.scrollLeft, step: measured.step }));
  }, [glideTo, restoreSnap, turnRing]);

  const autoAdvanceRuns = shelfAutoAdvanceRuns({
    reducedMotion: prefersReducedMotion,
    onScreen,
    pageVisible,
    pointerWithin,
    setCoversRow,
  });

  // The clock is the effect's own, so every gate that lifts starts a fresh
  // four seconds: a pointer leaving the row gives the next card its full turn
  // rather than whatever was left of the last one.
  useEffect(() => {
    if (!autoAdvanceRuns) return;
    const timer = window.setInterval(autoAdvance, HOME_SHELF_AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [autoAdvance, autoAdvanceRuns]);

  const scrollByPage = (direction: 1 | -1) => {
    const track = trackRef.current;
    const measured = measureTrack();
    if (!track || !measured || !(measured.step > 0)) return;
    const page = track.clientWidth * 0.9;
    // Back from the start of the row would do nothing — and the start is where
    // a fresh row begins. So the ring turns the other way first: cards off the
    // far end are drawn again in front and the offset moves forward by as many
    // steps, the same picture, with room behind it for the press.
    if (direction === -1 && rounds === HOME_SHELF_RING_ROUNDS) {
      const back = homeShelfRingTurnBack({
        scrollLeft: track.scrollLeft,
        clientWidth: measured.clientWidth,
        cardCount: track.children.length,
        cardWidth: measured.cardWidth,
        step: measured.step,
        leading: measured.leading,
        room: page,
      });
      const focused = focusedCardIndex(track);
      const cards = focused >= 0 ? Math.min(back.cards, track.children.length - 1 - focused) : back.cards;
      if (cards > 0) {
        const scrollLeft = track.scrollLeft + cards * measured.step;
        // Pressed mid-step the row is between edges, and so is the same picture
        // after the turn: snapping waits until the press's glide lands on one.
        const stops = scrollLeft / measured.step;
        if (Math.abs(stops - Math.round(stops)) > 0.01) {
          snapSuspendedRef.current = true;
          track.style.scrollSnapType = 'none';
        }
        flushSync(() => {
          setTurned((current) => ({
            rounds: HOME_SHELF_RING_ROUNDS,
            cards: (current.rounds === HOME_SHELF_RING_ROUNDS ? current.cards : 0) - cards,
          }));
          setRestLeft(scrollLeft);
        });
        track.scrollLeft = scrollLeft;
      }
    }
    // To a card's edge, where a snapping row lands anyway: a target the settle
    // can recognise as reached.
    const end = track.scrollWidth - track.clientWidth;
    const target = Math.min(Math.max(Math.round((track.scrollLeft + direction * page) / measured.step) * measured.step, 0), end);
    glideTo(target);
  };

  // A pointer over the shelf, or the focus inside it, yields the loop for as
  // long as the viewer is in it: a card must hold still to be read, aimed at
  // and clicked, and a keyboard must be able to tab the row without it moving.
  // On a touch screen the pointer events bracket the touch, so a finger holds
  // the row for its drag and lets it go after. Leaving starts a fresh four
  // seconds — the loop itself never ends.
  //
  // Held on the whole section, not the row: the arrows sit in the header
  // beside it, so a row-only hold left the controls whose job is to move the
  // row outside the one thing that stops it. A press of Back was stepped over
  // within four seconds, and a press that landed mid-step had part of itself
  // swallowed.
  return (
    <section
      ref={sectionRef}
      aria-labelledby="home-shelf-title"
      className="home-shelf mb-6"
      onPointerEnter={() => setPointerInside(true)}
      onPointerLeave={() => setPointerInside(false)}
      onFocus={() => setFocusInside(true)}
      onBlur={() => setFocusInside(false)}
    >
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <Text as="h2" variant="cardTitle">
            <span id="home-shelf-title">Make this</span>
          </Text>
          <Text variant="bodySm" className="truncate">Real creations, one tap to make your own</Text>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="home-shelf-arrows items-center gap-2">
            {/*
              Neither arrow ever runs out: the row cycles, so there is no end to
              arrive at. They are offered only where the row has somewhere to
              go, which is the same condition the stepping runs under.
            */}
            <button
              type="button"
              aria-label="Scroll the shelf back"
              disabled={!setCoversRow}
              onClick={() => scrollByPage(-1)}
              className="ui-icon-button ui-focus-ring disabled:opacity-35"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Scroll the shelf forward"
              disabled={!setCoversRow}
              onClick={() => scrollByPage(1)}
              className="ui-icon-button ui-focus-ring disabled:opacity-35"
            >
              <ChevronRight className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <Link
            href="/showcase"
            prefetch={false}
            className="ui-focus-ring inline-flex min-h-12 items-center rounded-lg px-1 text-sm font-bold text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]"
          >
            See all
          </Link>
        </div>
      </div>

      <ul
        ref={trackRef}
        className="home-shelf-track"
      >
        {/*
          Every card keeps its key for as long as it stays drawn, so a turn only
          removes the cards that went off the left edge and adds them at the
          end: a card on screen, and a clip playing in it, is never touched. The
          copy of a card that is not the readable one is hidden from assistive
          technology and skipped by Tab, so each card is reached once.
        */}
        {drawn.map(({ item, key }, index) => {
          const hidden = !readable[index];
          return (
            <li key={key} className="home-shelf-item" aria-hidden={hidden || undefined}>
              {item === null ? (
                <StartBlankTile hidden={hidden} />
              ) : item.kind === 'creation' ? (
                <CreationCard
                  creation={item}
                  posterSrc={inlinePoster?.creationId === item.id ? inlinePoster.dataUrl : item.posterUrl}
                  clipId={key}
                  offerFreeToTry={offerFreeToTry}
                  // The row opens the page, so the posters a laptop shows first
                  // are the page's largest paint: fetched at once, not lazily.
                  eager={index < 3}
                  // Checked here as well as in the observer: a preference that
                  // changes mid-visit stops a clip already chosen.
                  playing={clipsAllowed && playingId === key}
                  hidden={hidden}
                />
              ) : (
                <ActionCard action={item} hidden={hidden} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CreationCard({
  creation,
  posterSrc,
  clipId,
  offerFreeToTry,
  eager,
  playing,
  hidden = false,
}: {
  creation: HomeShelfCreation;
  posterSrc: string;
  /**
   * The id this card plays under: the drawn card's own, since the ring draws
   * each creation twice and either may be the first clip card in view.
   */
  clipId: string;
  offerFreeToTry: boolean;
  eager: boolean;
  playing: boolean;
  /** The other copy of a card the keyboard and assistive technology reach: skipped by Tab. */
  hidden?: boolean;
}) {
  const badge = homeShelfBadge(creation, offerFreeToTry);
  const price = formatHomeShelfPrice(creation.price);
  const handle = homeShelfCreatorLabel(creation.creator);

  return (
    <Link
      href={creation.makeHref}
      prefetch={false}
      tabIndex={hidden ? -1 : undefined}
      data-clip-id={creation.clipUrl ? clipId : undefined}
      className="home-shelf-card home-shelf-card--media ui-focus-ring group border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-raised)]"
    >
      <OptimizedPreviewImage
        previewSrc={posterSrc}
        alt=""
        sizes="(min-width: 40rem) 210px, 160px"
        loading={eager ? 'eager' : 'lazy'}
        className="object-cover transition duration-300 group-hover:scale-[1.03]"
      />
      {playing && creation.clipUrl ? (
        // Mounted only while it is the card in view, so the clip is fetched
        // for the one card someone is looking at and never for the rest.
        // HoverVideo keeps the page's one-clip rule and starts the clip again
        // when the tab comes back. No poster: until its first frame a video is
        // transparent over the optimized poster below.
        <HoverVideo
          key={creation.clipUrl}
          src={creation.clipUrl}
          autoPlay
          ambient
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}
      <span className="absolute inset-0 bg-gradient-to-b from-black/[0.05] via-transparent to-black/75" aria-hidden />

      {badge ? (
        // Over the picture, so taking it away moves nothing. "Free to try" is the welcome promise,
        // hidden from the first paint where it was spent (`welcome-promise.ts`).
        <span className={`absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-xs font-bold text-white${creation.badge === 'new-model' ? '' : ' welcome-promise-only'}`}>
          {badge}
        </span>
      ) : null}
      {creation.clipUrl ? (
        <Play className="absolute right-2.5 top-2.5 h-4 w-4 text-white drop-shadow" aria-hidden />
      ) : null}

      <span className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-2.5">
        <span className="line-clamp-2 text-sm font-extrabold leading-snug text-white">{creation.title}</span>
        {creation.modelName || price ? (
          // A phone card has room for the price alone; the model name joins it
          // from 40rem (`.home-shelf-model`).
          <span className="truncate text-xs font-semibold text-white/80">
            {creation.modelName ? <span className="home-shelf-model">{creation.modelName}</span> : null}
            {creation.modelName && price ? <span className="home-shelf-model"> · </span> : null}
            {price}
          </span>
        ) : null}
        <span className="mt-1.5 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs font-semibold text-white/80">{handle}</span>
          <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs font-extrabold text-zinc-950">
            Make this
          </span>
        </span>
      </span>
    </Link>
  );
}

function ActionCard({ action, hidden = false }: { action: HomeShelfAction; hidden?: boolean }) {
  const copy = homeShelfActionCopy(action);
  const look = ACTION_LOOK[action.id];
  const theme = getAccentClasses(look.accent);
  const Icon = look.icon;

  return (
    <Link
      href={copy.href}
      prefetch={false}
      tabIndex={hidden ? -1 : undefined}
      className={`home-shelf-card home-shelf-card--stack ui-focus-ring border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] bg-gradient-to-br p-3 transition ${theme.surface} ${theme.border}`}
    >
      <span className={`flex h-9 w-9 items-center justify-center rounded-xl border ${theme.iconWrap}`}>
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <span className="flex flex-col gap-1">
        <span className="text-sm font-extrabold leading-5 text-[var(--ui-text-primary)]">{copy.title}</span>
        <span className="text-xs font-semibold leading-4 text-[var(--ui-text-muted)]">{copy.body}</span>
      </span>
      <span className={`w-fit rounded-full border px-2.5 py-1 text-xs font-extrabold ${theme.badge}`}>{copy.cta}</span>
    </Link>
  );
}

/** The row's last stop: the tools, for someone who would rather start from nothing. */
function StartBlankTile({ hidden = false }: { hidden?: boolean }) {
  return (
    <div className="home-shelf-card home-shelf-card--stack border border-dashed border-[var(--ui-border-default)] p-3">
      <span className="flex flex-col gap-1">
        <span className="text-sm font-extrabold leading-5 text-[var(--ui-text-primary)]">Start from scratch</span>
        <span className="text-xs font-semibold leading-4 text-[var(--ui-text-muted)]">Pick a tool and write your own prompt.</span>
      </span>
      <span className="flex flex-col gap-1.5">
        {START_BLANK_TOOLS.map(({ shortLabel, href, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            prefetch={false}
            tabIndex={hidden ? -1 : undefined}
            className="ui-focus-ring flex min-h-9 items-center gap-2 rounded-xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] px-2.5 text-xs font-bold text-[var(--ui-text-secondary)] transition hover:text-[var(--ui-text-primary)]"
          >
            <Icon className="h-4 w-4" aria-hidden />
            {shortLabel}
          </Link>
        ))}
      </span>
    </div>
  );
}
