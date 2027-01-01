'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface AnchoredMenuPosition {
  top: number;
  left: number;
}

const MENU_GAP_PX = 8;

/**
 * The top of a menu of a known height: under its trigger where it fits there,
 * above it where it would run off the bottom of the window and fits above, and
 * otherwise as low as keeps its last item in the window, never above the top.
 * The menu is fixed and closes as its trigger scrolls, so an item below the fold
 * could not be reached at all.
 */
export function anchoredMenuTop({
  triggerTop,
  triggerBottom,
  menuHeight,
  viewportHeight,
}: {
  triggerTop: number;
  triggerBottom: number;
  menuHeight: number;
  viewportHeight: number;
}): number {
  const below = triggerBottom + MENU_GAP_PX;
  if (below + menuHeight <= viewportHeight - MENU_GAP_PX) return below;
  const above = triggerTop - MENU_GAP_PX - menuHeight;
  if (above >= MENU_GAP_PX) return above;
  return Math.max(MENU_GAP_PX, viewportHeight - MENU_GAP_PX - menuHeight);
}

/**
 * Open/close state and viewport placement for a menu portaled to the body.
 *
 * The cards these menus sit in clip overflow for their rounded corners and
 * would cut a nested popover off after the first item, so the menu renders
 * at the body and is positioned from the trigger's rect: under it, or above it
 * near the bottom of the window (`anchoredMenuTop`). The position doubles
 * as the open state. A fixed menu cannot follow its trigger through a scroll
 * or resize, so either closes it, but for a scroll of something the trigger is
 * not in, which leaves it where it was; a pointer down outside the trigger or
 * the menu closes it too.
 */
export function useAnchoredMenu({
  align = 'start',
  width,
}: {
  align?: 'start' | 'end';
  width: number;
}) {
  const [position, setPosition] = useState<AnchoredMenuPosition | null>(null);
  const isOpen = position !== null;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const close = useCallback((restoreFocus: boolean) => {
    setPosition(null);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const open = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }
    const preferredLeft = align === 'end' ? rect.right - width : rect.left;
    // Keep the menu inside the viewport on narrow screens.
    const left = Math.max(
      MENU_GAP_PX,
      Math.min(preferredLeft, window.innerWidth - width - MENU_GAP_PX),
    );
    setPosition({ top: rect.bottom + MENU_GAP_PX, left });
  }, [align, width]);

  // Opened under the trigger, then placed by its own height before the browser
  // paints it (`anchoredMenuTop`). The second pass finds the same top and stops.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!position || !menu || !rect) {
      return;
    }
    const top = anchoredMenuTop({
      triggerTop: rect.top,
      triggerBottom: rect.bottom,
      menuHeight: menu.offsetHeight,
      viewportHeight: window.innerHeight,
    });
    if (top !== position.top) {
      setPosition({ top, left: position.left });
    }
  }, [position]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleResize = () => close(false);
    const handleScroll = ({ target }: Event) => {
      if (target instanceof Node && !target.contains(triggerRef.current)) {
        return;
      }
      close(false);
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [close, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      close(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [close, isOpen]);

  return { isOpen, position, open, close, rootRef, triggerRef, menuRef };
}
