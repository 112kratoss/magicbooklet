import type { PostTogetherSelection } from './post-together-selection';
import { useHardwareBack } from './use-hardware-back';

/**
 * Android's back key ends a choosing in progress, as Cancel does, in place of leaving the
 * library. On a Samsung S24 (2026-12-24) the key left Profile for Home, and the bar was still up
 * on return: a mode a person entered is what Back leaves first on Android.
 *
 * `onScreen` is the library being the screen in front with the choosing drawn on it. A listener
 * stays registered under screens pushed over its own (`use-hardware-back`), so without it the
 * composer's Back would end the choosing here and the composer would stay: its Back returns to
 * the library with the picks kept.
 */
export function usePostTogetherBackKey(selection: PostTogetherSelection, onScreen: boolean) {
  useHardwareBack(selection.active && onScreen, selection.cancel);
}
