import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  FFMPEG_REQUIRED_ROUTE_MANIFESTS,
  findFfmpegTraceManifests,
  findIncompleteFfmpegTraceManifests,
  findInlinedRootPaths,
  findMissingRequiredFfmpegRoutes,
  traceContainsFfmpeg,
  verifyCanvasBuildArtifact,
} from '../../scripts/build/check-ffmpeg-build-artifact.mjs';

describe('FFmpeg build artifact verification', () => {
  it('recognizes npm, pnpm, and Windows FFmpeg trace paths', () => {
    expect(traceContainsFfmpeg(['../../node_modules/ffmpeg-static/ffmpeg'])).toBe(true);
    expect(traceContainsFfmpeg([
      '../../../../node_modules/.pnpm/ffmpeg-static@5.3.0/node_modules/ffmpeg-static/ffmpeg',
    ])).toBe(true);
    expect(traceContainsFfmpeg(['..\\node_modules\\ffmpeg-static\\ffmpeg.exe'])).toBe(true);
    expect(traceContainsFfmpeg(['../../node_modules/ffmpeg-static/index.js'])).toBe(false);
  });

  it('finds only manifests that trace the binary', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'magicbooklet-ffmpeg-traces-'));
    const routeDirectory = path.join(root, 'server', 'app', 'api', 'cron', 'media-preview-repair');
    try {
      await mkdir(routeDirectory, { recursive: true });
      await writeFile(
        path.join(routeDirectory, 'route.js.nft.json'),
        JSON.stringify({ files: ['../../../../../../../node_modules/ffmpeg-static/ffmpeg'] }),
      );
      await writeFile(
        path.join(root, 'server', 'unrelated.js.nft.json'),
        JSON.stringify({ files: ['../../node_modules/next/package.json'] }),
      );

      await expect(findFfmpegTraceManifests(root)).resolves.toEqual([
        path.join(routeDirectory, 'route.js.nft.json'),
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  describe('inlined build-root paths', () => {
    it('flags a native dependency whose __dirname was inlined', () => {
      // The exact shape that shipped: ffmpeg-static bundled, so its binary path
      // resolved to a build-time virtual root that no lambda has.
      expect(findInlinedRootPaths(
        'let r = o.join("/ROOT/node_modules/ffmpeg-static", n + ".exe");',
      )).toEqual(['/ROOT/node_modules/ffmpeg-static']);
    });

    it("ignores Next's own precompiled dependencies", () => {
      // These inline __dirname too but never use it to reach the filesystem.
      expect(findInlinedRootPaths(
        'x("/ROOT/node_modules/next/dist/compiled/cookie/index.js")',
      )).toEqual([]);
    });

    it('accepts a plain runtime require', () => {
      expect(findInlinedRootPaths('t.exports=e.x("ffmpeg-static",()=>require("ffmpeg-static"))'))
        .toEqual([]);
    });

    it("ignores Turbopack's own path constructor in the edge wrapper", () => {
      // `U.P = e => `/ROOT/${e}`` is emitted into Next's edge-wrapper template
      // as soon as a root instrumentation.ts exists — whatever it imports.
      // Flagging it made the check forbid instrumentation outright, which is
      // what blocked server-side error tracking (F15b).
      expect(findInlinedRootPaths('U.P=function(e){return`/ROOT/${e??""}`}')).toEqual([]);
    });

    it('still flags a dependency path even now that a bare prefix is allowed', () => {
      // The allowance above must not widen into "any /ROOT/ is fine". Anything
      // that reaches the filesystem names what it reaches; only the empty tail
      // is tolerated. This is the regression the whole check exists for.
      expect(findInlinedRootPaths('U.P=function(e){return`/ROOT/${e}`};o.join("/ROOT/node_modules/ffmpeg-static","ffmpeg")'))
        .toEqual(['/ROOT/node_modules/ffmpeg-static']);
      expect(findInlinedRootPaths('require("/ROOT/node_modules/sharp/build/Release/sharp.node")'))
        .toEqual(['/ROOT/node_modules/sharp/build/Release/sharp.node']);
    });
  });

  describe('trace completeness', () => {
    it('flags a bundle that loads ffmpeg-static without shipping its binary', async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'magicbooklet-ffmpeg-incomplete-'));
      const routeDirectory = path.join(root, 'server', 'app', 'api', 'posts');
      try {
        await mkdir(routeDirectory, { recursive: true });
        await writeFile(
          path.join(routeDirectory, 'route.js.nft.json'),
          JSON.stringify({ files: ['../../../../node_modules/ffmpeg-static/index.js'] }),
        );

        await expect(findIncompleteFfmpegTraceManifests(root)).resolves.toEqual([
          path.join(routeDirectory, 'route.js.nft.json'),
        ]);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });

    it('reports every required route whose manifest is missing the binary', async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'magicbooklet-ffmpeg-routes-'));
      try {
        await mkdir(path.join(root, 'server'), { recursive: true });
        await expect(findMissingRequiredFfmpegRoutes(root))
          .resolves.toEqual([...FFMPEG_REQUIRED_ROUTE_MANIFESTS]);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  });
});

describe('the canvas films are drawn on', () => {
  const MODULE = '../../../../node_modules/@napi-rs/canvas/js-binding.js';
  const ENGINE = '../../../../node_modules/@napi-rs/canvas-linux-x64-gnu/skia.linux-x64-gnu.node';
  const checked = async (routes: Record<string, string[]>) => {
    const root = await mkdtemp(path.join(tmpdir(), 'magicbooklet-canvas-traces-'));
    try {
      for (const [route, files] of Object.entries(routes)) {
        await mkdir(path.join(root, route), { recursive: true });
        await writeFile(path.join(root, route, 'route.js.nft.json'), JSON.stringify({ version: 1, files }));
      }
      return await verifyCanvasBuildArtifact(root).then(() => 'fine', (error: Error) => error.message);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };

  it('goes to their route with its engine, and to no other', async () => {
    const film = 'api/cron/video-edit-film';
    expect(await checked({ [film]: [MODULE, ENGINE], 'api/mcp': ['../../lib/x.js'] })).toBe('fine');
    expect(await checked({ [film]: [MODULE], 'api/mcp': [] })).toMatch(/video-edit-film.*without its engine/u);
    expect(await checked({ [film]: [] })).toMatch(/video-edit-film.*does not ship the canvas/u);
    expect(await checked({ [film]: [MODULE, ENGINE], 'api/mcp': [MODULE, ENGINE] })).toMatch(/api\/mcp.*should not/u);
  });
});
