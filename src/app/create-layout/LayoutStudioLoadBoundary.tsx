'use client';

import { Component, type ReactNode } from 'react';

interface LayoutStudioLoadBoundaryProps {
  /** What stands where the studio was once its load has failed. */
  fallback: ReactNode;
  children: ReactNode;
}

/**
 * The studio's code is loaded after the page, and that load can fail: a deploy rotated the chunk
 * names while the tab was open, or the connection dropped. The lazy component throws the failure to
 * the nearest error boundary. Without this one that is the root `error.tsx`, which replaces the
 * whole page and whose Retry re-fetches the segment without a reload, so the failed chunk is kept.
 * This keeps the failure to the studio's own place, and its card's Retry reloads the page, which
 * fetches the chunk names of the deployment that is live now (Alerts' boundary, the same way).
 */
export class LayoutStudioLoadBoundary extends Component<LayoutStudioLoadBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('Layout Studio failed to load:', error);
    // Caught here, the error never reaches Next's own boundary, whose reportError is what Sentry
    // hears. So hand it on, as an uncaught one would be.
    window.reportError?.(error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
