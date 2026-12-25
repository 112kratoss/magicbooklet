import type { JSHandle, Page } from '@playwright/test';

// The one way a spec reaches the layout studio's test handle (src/lib/layout-studio-test-handle.ts).
// The page fetches the handle's module by itself, after the 3D view is built, so the view can be
// drawn (`data-ready`) and the layout open ("Saved") while the handle is not there yet. A CI run
// read it in that gap (2026-12-22). So nothing here reads it without waiting for it, and no spec
// names the global itself.

export type LayoutLook = 'editor' | 'flat';

export type LayoutStudioHandle = {
  state(): {
    time: number;
    playing: boolean;
    lookThrough: boolean;
    doc: unknown;
    selection: unknown;
    sceneId: string | null;
    shotId: string | null;
    mode: string;
    saveState: string;
    layoutId: string | null;
    docVersion: number;
    title: string;
    agentExport: { phase: string; askedBy: string | null; done: number; total: number } | null;
    notice: { text: string; tone: string } | null;
    deliver: { phase: string; done: number; total: number; storing: string; exportId: string | null; clip: { url: string; frames: number; ms: number; bytes: number } | null };
  };
  setState(patch: Record<string, unknown>): void;
  counts(): { entities: number; labels: number; overlays: number; environments: number; frames: number };
  atRest(): boolean;
  contexts(): number;
  rendererSettings(): { view: Record<string, unknown>; cleanFrame: Record<string, unknown> | null };
  cleanFrame(request: { time: number; width: number; height: number; look: LayoutLook }): Promise<{
    sha256: string;
    colours: number;
    mean: number;
    png: string;
  }>;
  cleanFrameDifference(a: { time: number; look: LayoutLook }, b: { time: number; look: LayoutLook }, size: { width: number; height: number }): number;
  snapSelectionToGround(): void;
  subject(id: string): { x: number; z: number; page: { x: number; y: number }; body: { x: number; y: number }; gizmo: boolean } | null;
  gestures(): { kind: string }[];
  gesture(gesture: Record<string, unknown>): void;
  deliver: {
    useUploader(upload: (file: File) => Promise<string>): void;
    /** Makes the open shot's clip by a plan of layout-export-plan.ts, held to no model. */
    start(plan: Record<string, unknown>): Promise<void>;
    frames(): { canvas: HTMLCanvasElement; draw(time: number, width: number, height: number): void; showShot(place: { sceneId: string; shotId: string } | null): boolean } | null;
  };
};

/** The open studio's handle, once the page has attached it. Held, it can be asked again with no wait. */
export async function studioHandle(page: Page): Promise<JSHandle<LayoutStudioHandle>> {
  const handle = await page.waitForFunction(
    () => (window as Window & { __layoutStudioTest?: unknown }).__layoutStudioTest,
    null,
    { timeout: 30_000 },
  );
  return handle as JSHandle<LayoutStudioHandle>;
}

/** Runs `ask` in the page with the open studio's handle, waiting for the handle first. */
export async function askStudio<Answer>(page: Page, ask: (studio: LayoutStudioHandle) => Answer | Promise<Answer>): Promise<Answer>;
export async function askStudio<Answer, Given>(
  page: Page,
  ask: (studio: LayoutStudioHandle, given: Given) => Answer | Promise<Answer>,
  given: Given,
): Promise<Answer>;
export async function askStudio(page: Page, ask: (studio: LayoutStudioHandle, given: unknown) => unknown, given?: unknown): Promise<unknown> {
  return (await studioHandle(page)).evaluate(ask, given);
}
