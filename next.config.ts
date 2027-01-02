import { withSentryConfig } from "@sentry/nextjs";
import type { NextConfig } from "next";
import { collectBackendEnvironmentHealth } from "./src/lib/backend-environment";
import { SHOWCASE_PUBLIC_MEDIA_MINIMUM_CACHE_TTL_SECONDS } from "./src/lib/showcase-media-cache";
import { EDIT_VOICE_SAMPLES_ORIGIN } from "./src/lib/video-edit-made-sounds";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL)
  : undefined;
const publicMediaPreconnectHeaders = supabaseUrl
  ? [{ key: "Link", value: `<${supabaseUrl.origin}>; rel=preconnect` }]
  : [];

const e2eAuthBypassRequested = process.env.E2E_AUTH_BYPASS === "1"
  || process.env.NEXT_PUBLIC_E2E_AUTH_BYPASS === "1";
if (
  e2eAuthBypassRequested
  && (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production")
) {
  throw new Error("E2E authentication bypass must never be enabled in a production build.");
}

// Fail production builds fast when the backend environment contract is not
// met, instead of shipping a deploy that degrades at runtime. Only the
// requirement ids are ever printed — never values.
if (process.env.VERCEL_ENV === "production") {
  const { missing } = collectBackendEnvironmentHealth(process.env);
  if (missing.length > 0) {
    throw new Error(
      "Production build is missing required backend environment configuration: "
      + `${missing.join(", ")}. See src/lib/backend-environment.ts for the `
      + "environment variables that satisfy each requirement id."
    );
  }
}

// Report-Only content security policy. This is deliberately NOT enforcing:
// it exists to surface real-world violations in browser consoles and reports
// first; promotion to an enforcing Content-Security-Policy header is a later,
// separate step once the report stream is clean.
const mediaImportHostCspSources = (process.env.MEDIA_IMPORT_HOST_ALLOWLIST ?? "")
  .split(",")
  .map((host) => host.trim().toLowerCase().replace(/\.$/, ""))
  .filter(Boolean)
  .map((host) => `https://${host}`);
const supabaseCspSources = supabaseUrl
  ? [supabaseUrl.origin, `wss://${supabaseUrl.host}`]
  : [];
// Derived from the DSN rather than hard-coded, so pointing Sentry at a
// different org or region cannot leave the CSP behind. The CSP is
// report-only today, so a missing entry would not block reporting — it would
// quietly fill /api/security/csp-report with violations instead, which is
// noise that looks like a real finding.
const sentryIngestOrigin = (() => {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();
  if (!dsn) return null;
  try {
    return new URL(dsn).origin;
  } catch {
    return null;
  }
})();
const sentryCspSources = sentryIngestOrigin ? [sentryIngestOrigin] : [];

function buildCspDirective(directive: string, sources: string[]): string {
  return [directive, ...sources].join(" ");
}

const contentSecurityPolicyReportOnly = [
  buildCspDirective("default-src", ["'self'"]),
  // 'unsafe-inline' covers the Next.js bootstrap scripts, the inline
  // Google Analytics snippet, the root layout's typed-text capture
  // (src/lib/typed-before-hydration.ts), its sidebar restore
  // (src/lib/app-shell-sidebar-restore.ts), its welcome-promise restore
  // (src/lib/welcome-promise-restore.ts), its welcome-offer restore
  // (src/lib/welcome-offer-restore.ts), its account restore
  // (src/lib/app-shell-account-restore.ts), its scrollbar room mark
  // (src/lib/scrollbar-room-restore.ts), its reel opening
  // (src/lib/reel-opening-restore.ts), its address restore
  // (src/lib/address-first-paint.ts) and its reload rule
  // (src/lib/reload-opens-at-top.ts), and the first sign-up intro's cover
  // on /onboarding (src/lib/first-sign-up-intro.ts) until a nonce pipeline exists. Next
  // gives a nonce only to its own scripts: the pipeline has to hand the
  // capture one, or text typed before a creator's script runs is lost again.
  buildCspDirective("script-src", [
    "'self'",
    "'unsafe-inline'",
    ...(process.env.NODE_ENV === "development" ? ["'unsafe-eval'"] : []),
    "https://checkout.razorpay.com",
    "https://www.googletagmanager.com",
    "https://va.vercel-scripts.com",
  ]),
  buildCspDirective("style-src", ["'self'", "'unsafe-inline'"]),
  buildCspDirective("img-src", [
    "'self'",
    "blob:",
    "data:",
    ...supabaseCspSources,
    ...mediaImportHostCspSources,
  ]),
  buildCspDirective("media-src", [
    "'self'",
    "blob:",
    "data:",
    ...supabaseCspSources,
    ...mediaImportHostCspSources,
    // A voice's sample, heard in the video editor before a line is made.
    EDIT_VOICE_SAMPLES_ORIGIN,
  ]),
  buildCspDirective("font-src", ["'self'", "data:"]),
  buildCspDirective("connect-src", [
    "'self'",
    ...supabaseCspSources,
    "https://api.razorpay.com",
    "https://lumberjack.razorpay.com",
    "https://checkout.razorpay.com",
    "https://www.googletagmanager.com",
    "https://www.google-analytics.com",
    "https://*.google-analytics.com",
    "https://va.vercel-scripts.com",
    ...sentryCspSources,
  ]),
  buildCspDirective("frame-src", [
    "https://api.razorpay.com",
    "https://checkout.razorpay.com",
  ]),
  buildCspDirective("worker-src", ["'self'", "blob:"]),
  buildCspDirective("object-src", ["'none'"]),
  buildCspDirective("base-uri", ["'self'"]),
  buildCspDirective("form-action", ["'self'"]),
  buildCspDirective("frame-ancestors", ["'none'"]),
  buildCspDirective("report-uri", ["/api/security/csp-report"]),
].join("; ");

// Only @img/sharp-libvips-* is shipped, not all of @img: sharp-wasm32 is another
// 8.7 MB that a linux-x64 lambda never loads. The glob resolves to whichever
// platform package the build installed, so it is correct on both macOS and CI.
const SHARP_TRACE = ["./node_modules/@img/sharp-libvips-*/**"];
const FFMPEG_TRACE = ["./node_modules/ffmpeg-static/**"];
// The canvas a video edit's film is drawn on, with the engine the build installed for its machine.
const CANVAS_TRACE = ["./node_modules/@napi-rs/canvas/**", "./node_modules/@napi-rs/canvas-*/**"];

// Every route whose trace pulls sharp's native .node, and therefore needs the
// libvips shared library beside it. Dynamic segments are "*" because a literal
// "[id]" would read as a character class and never match. Keep this in step with
// reality by running `npm run build:verify`, which fails the build if a route
// traces the .node without the library.
const SHARP_ROUTES = [
  // Not only API routes: the templates page renders server-side through the
  // same media helpers, which is exactly the kind of entry a hand-maintained
  // list misses -- `build:verify` found this one.
  "/templates",
  // Manga to anime cuts panels out of the person's pages wherever a run is driven
  // (manga-panel-cuts.ts): its start, a read that finds it due, and a resume.
  "/api/anime-studio/*",
  "/api/anime-studio/*/*",
  "/api/anime-studio/*/*/*",
  "/api/cron/*",
  "/api/generate-image",
  "/api/generations",
  "/api/posts/*/*",
  "/api/template-runs/*",
  "/api/template-runs/*/*",
  "/api/template-runs/*/*/*",
  "/api/template-runs/*/*/*/*",
  "/api/templates",
  "/api/templates/*",
  "/api/templates/*/*",
  "/api/webhooks/kie",
  "/api/workflow-canvases/*/*",
  "/api/workflow-canvases/*/*/*",
  "/api/workflow-canvases/*/*/*/*",
  "/api/workflow-canvases/*/*/*/*/*",
];

const nextConfig: NextConfig = {
  // No `X-Powered-By: Next.js` on responses: it tells a scanner which
  // framework's advisories to try (security audit, 2026-11-26).
  poweredByHeader: false,
  // How old a cached ISR page may be and still be served while it is drawn
  // again: past an hour it never is, and the next request waits for a fresh
  // render. Next's default is a year, which let a page whose invalidation was
  // missed (a take-down made outside Next whose request to expire the pages
  // did not get through; a count that moves with no event) be served stale
  // once, long after. A tag refreshed in the background (`'max'`) does not
  // lengthen this: a page past its hour is drawn again first, whatever its tags.
  // Each route keeps its own `revalidate`: the header becomes
  // `s-maxage=<revalidate>, stale-while-revalidate=<3600 - revalidate>` (the
  // 300 s public pages, the 900 s signed-out home), and a route revalidated
  // every hour (`/models`, the sitemap) is drawn again on the first request
  // after its hour instead of answering stale. Routes with no `revalidate`
  // (`force-static`, the blog) never expire, as before.
  expireTime: 3600,
  // Pin the workspace root instead of letting Next infer it from lockfiles.
  // Inference walks up from the project directory and selects the OUTERMOST
  // lockfile, so a build inside .claude/worktrees/<name>/ — which carries its
  // own package-lock.json beneath the primary checkout's — roots at the parent
  // checkout and inlines dependency paths as
  // "/ROOT/.claude/worktrees/<name>/node_modules/next/dist/...". `build:verify`
  // only allows "/ROOT/node_modules/next/dist/...", so it rejected worktree
  // builds that were in fact correct.
  //
  // `__dirname` is the project directory: next.config.ts is transpiled to
  // CommonJS and required as `<project>/next.config.compiled.js`, so it holds
  // wherever the build was invoked from. Next copies this into
  // `outputFileTracingRoot` too, which keeps the two roots in step.
  turbopack: {
    root: __dirname,
  },
  // `inlineCss` is deliberately on.
  //
  // With it off, a public page paints only after a second request for the
  // stylesheet, and on a throttled phone that request shares the pipe with a
  // dozen script chunks. The Lighthouse mobile monitor measured the home page's
  // first contentful paint at 2.2 s with the sheet external (run 34891084213)
  // and 0.8 s with it inlined (run 32591925400) against a 1.8 s budget; the
  // sheet itself took 1.5 s to arrive once it competed with the scripts.
  //
  // Inlining copies the root sheet twice per response: a <style> tag for SSR
  // and an escaped copy inside the RSC flight payload (the flag's documented
  // limitation). Next wrote a third, for the global-error boundary, which
  // Turbopack credits with the root layout's CSS (vercel/next.js#98110; a
  // `global-error.tsx` of our own gets it as well): the root postinstall runs
  // scripts/build/patch-next-global-error-css.mjs, which drops it (160 KB of
  // every page's decoded HTML on 2026-10-23), and `build:verify` fails a
  // prerendered page that carries a sheet more than twice. On the wire that
  // costs about one compressed copy, because brotli matches the later copies
  // against the first (the home document went from 53 KB to 76 KB compressed). So what
  // matters is the size of the sheet a public page inlines, and that is kept
  // small by the route-scoped split: `globals.css` scans only the routes a
  // signed-out visitor can land on, and signed-in surfaces add
  // `non-public-utilities.css` from their own layouts.
  // A public route must never import the supplement: with inlining on it would
  // carry both sheets twice, which is how a blog post once reached 800 KB of
  // HTML. `route-style-readiness.test.ts` pins that split.
  experimental: {
    inlineCss: true,
  },
  // ffmpeg-static resolves its binary from `__dirname`. Bundled, Turbopack
  // inlines that as its virtual root ("/ROOT/node_modules/ffmpeg-static") — a
  // path that does not exist in a lambda — so every spawn failed with ENOENT
  // and no rendition or video poster could be produced in production. Keeping
  // it external preserves a real runtime require, so `__dirname` points at the
  // node_modules directory outputFileTracingIncludes already ships.
  // sharp is externalized too, but externalizing is not the same as tracing:
  // its .node binary dlopens libvips at runtime, and a dlopen is invisible to
  // static analysis. The tracer therefore ships @img/sharp-libvips-*'s
  // index.js, package.json and versions.json -- and omits the .so those exist
  // to describe -- so every route touching the media stack dies on load with
  // ERR_DLOPEN_FAILED. That took production's whole scheduler down on
  // 2026-08-19 while every gate stayed green. SHARP_ROUTES below ships the
  // library itself, and `build:verify` now fails any route that traces the
  // .node without it, so this cannot silently regress again.
  //
  // The @sentry/* entries are load-bearing now that src/instrumentation.ts
  // exists: bundling them inlined "/ROOT/node_modules/@sentry/..." into the
  // server chunks and dragged Sentry's own bundler-plugin machinery in behind
  // the package index. `build:verify` caught that; keeping them external is
  // what clears it.
  serverExternalPackages: [
    "ffmpeg-static",
    "fs-ext",
    // Loads its drawing engine by the name of the machine it runs on, which no bundle can carry.
    "@napi-rs/canvas",
    "@sentry/nextjs",
    "@sentry/node-core",
    "@sentry/server-utils",
    "@apm-js-collab/code-transformer-bundler-plugins",
  ],
  // Keys are matched as globs, so a literal "[id]" reads as a character class
  // and never matches its route. Use "*" for dynamic segments.
  outputFileTracingIncludes: {
    "/api/**": ["./node_modules/fs-ext/fs-ext.js", "./node_modules/fs-ext/package.json", "./node_modules/fs-ext/build/Release/fs_ext.node"],
    ...Object.fromEntries(SHARP_ROUTES.map((route) => [route, SHARP_TRACE])),
    "/api/cron/backend-jobs": [...FFMPEG_TRACE, ...SHARP_TRACE],
    "/api/cron/generation-completions": [...FFMPEG_TRACE, ...SHARP_TRACE],
    // Draws a layout's clip and encodes it with ffmpeg, its two stills with sharp.
    "/api/cron/layout-export-draw": [...FFMPEG_TRACE, ...SHARP_TRACE],
    "/api/cron/media-preview-repair": [...FFMPEG_TRACE, ...SHARP_TRACE],
    // Reads stills out of a finished film to hold it against its pages (film-frames.ts).
    "/api/cron/studio-write": [...FFMPEG_TRACE, ...SHARP_TRACE],
    // Makes a video edit's film: drawn on a canvas, read and written with ffmpeg, its pictures read with sharp.
    "/api/cron/video-edit-film": [...FFMPEG_TRACE, ...SHARP_TRACE, ...CANVAS_TRACE],
    "/api/generate": [...FFMPEG_TRACE, ...SHARP_TRACE],
    "/api/generate-video": [...FFMPEG_TRACE, ...SHARP_TRACE],
    // The unified start measures reference media lengths with ffmpeg.
    "/api/generations": [...FFMPEG_TRACE, ...SHARP_TRACE],
    // The MCP server's create_media runs the same unified start.
    "/api/mcp": [...FFMPEG_TRACE, ...SHARP_TRACE],
    // Its posting-only form: publish_post from uploads runs the composer's create (/api/posts'),
    // which previews each staged file.
    "/api/mcp/posts": [...FFMPEG_TRACE, ...SHARP_TRACE],
    "/api/posts": [...FFMPEG_TRACE, ...SHARP_TRACE],
    "/api/posts/*": [...FFMPEG_TRACE, ...SHARP_TRACE],
    // Seedance's Prepare converts an audio track Seedance would not take to WAV with ffmpeg.
    "/api/seedance-assets": [...FFMPEG_TRACE, ...SHARP_TRACE],
    "/api/showcase/publish": [...FFMPEG_TRACE, ...SHARP_TRACE],
    // Template publish derives the catalog poster frame from the demo video.
    "/api/templates/*/publish": [...FFMPEG_TRACE, ...SHARP_TRACE],
    // The run worker cuts a canvas utility step's clip with ffmpeg (workflow-utility-steps.ts)
    // wherever it advances a run: the fast path of the run start and of a checkpoint's
    // approval, the Kie callback, and the run-steps cron (backend-jobs, above, has it already).
    // The run poll is a pure read (F12) and starts no worker.
    "/api/workflow-canvases/*/run": [...FFMPEG_TRACE, ...SHARP_TRACE],
    "/api/workflow-canvases/*/runs/*/approval-steps/*/approve": [...FFMPEG_TRACE, ...SHARP_TRACE],
    "/api/webhooks/kie": [...FFMPEG_TRACE, ...SHARP_TRACE],
    "/api/cron/workflow-run-steps": [...FFMPEG_TRACE, ...SHARP_TRACE],
  },
  outputFileTracingExcludes: {
    "**/*": [
      "./docs/model-api-references/**",
      "./next.config.ts",
      "./output/**",
      "./package-lock.json",
      "./scripts/**",
      "./ugc-mobile/**",
    ],
  },
  images: {
    // Not raised past a day for content-hashed sources (asked in the
    // 2026-11-04 usage audit). It is one value for every source, and an
    // optimized copy cannot be purged before it runs out (Next's docs: "There is
    // no mechanism to invalidate the cache"), so it is the bound on how long a
    // taken-down picture keeps being served from `/_next/image`, set with the
    // storage TTL in `showcase-media-cache.ts`. The content-hashed renditions
    // (the 720px preview and the 1440px display copy) skip the optimizer
    // altogether (`isGeneratedPreviewImage`), so this TTL no longer governs them.
    minimumCacheTTL: SHOWCASE_PUBLIC_MEDIA_MINIMUM_CACHE_TTL_SECONDS,
    // Next's defaults less 2048 and 3840. The widest frame on the web is the
    // creator page's banner (1560px) and the post page's media at 60vw; a 2x
    // laptop asked those for 3840px copies of the uploaded original, the most
    // expensive transformation the optimizer makes, for a frame that shows
    // 1920 at most. `imageSizes` keeps its defaults: avatars and thumbnails from
    // 24px to 210px wide use all of 32-384 at 1x-3x.
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
    // Static preview art is confined to the public image tree and never needs
    // a query string. Stored-media helpers deliberately return the separate
    // authenticated proxy path; omitting `search` only there permits its
    // validated bucket/path query without opening arbitrary local URLs.
    localPatterns: [
      { pathname: "/assets/images/**", search: "" },
      { pathname: "/api/media" },
    ],
    remotePatterns: supabaseUrl
      ? [
          {
            protocol: supabaseUrl.protocol.replace(":", "") as "http" | "https",
            hostname: supabaseUrl.hostname,
            port: supabaseUrl.port || undefined,
            pathname: "/storage/v1/object/**",
          },
        ]
      : [],
  },
  async redirects() {
    return [
      // The MCP setup page's first address (`MCP_FORMER_PAGE_PATH`, until 2026-12-31), which the
      // published plugin and the MCP registry entry print. The posting connector's page under it,
      // which Claude's directory listing links to, stays where it is.
      { source: "/developers/mcp", destination: "/mcp", permanent: true },
    ];
  },
  async headers() {
    return [
      // The pages whose first picture comes from Supabase Storage open the
      // connection to it with the document. A post's and a creator's page draw
      // theirs below the 204 KB inlined stylesheet, which used to hold the
      // connection back until it was parsed.
      ...(publicMediaPreconnectHeaders.length > 0
        ? ["/", "/home", "/showcase", "/marketplace", "/showcase/:id", "/creators/:username"].map((source) => ({
            source,
            headers: publicMediaPreconnectHeaders,
          }))
        : []),
      {
        source: "/(.*)",
        headers: [
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Content-Security-Policy-Report-Only",
            value: contentSecurityPolicyReportOnly,
          },
        ],
      },
    ];
  },
};

/**
 * Sentry's build-time wrapper (F15b). Its only job here is source maps: without
 * it every stack trace in Sentry points at minified code, which makes the error
 * tracker able to tell you that something broke but not where.
 *
 * THIS WRAPPER IS THE RISKY PART OF THE INTEGRATION, so each option below is a
 * decision rather than a default:
 *
 * - `widenClientFileUpload: false` — uploading extra client bundles costs quota
 *   and buys nothing until traces are actually unreadable without it.
 * - webpack tree-shaking strips Sentry debug and tracing code when a Webpack
 *   build is used; the bundler-neutral options below express the same policy.
 * - `webpack.automaticVercelMonitors: false` — enabling it would create Vercel Cron monitors in
 *   Sentry. The cron already has `backend_job_runs` plus the external watchdog,
 *   and a second, quota-consuming monitor for the same thing is noise.
 * - `sourcemaps.deleteSourcemapsAfterUpload: true` — the maps go to Sentry, not
 *   to the public. This repository is public and the deployed site is public;
 *   shipping `.map` files would hand out readable source to anyone.
 * - `tunnelRoute` is deliberately NOT set. It would proxy Sentry traffic through
 *   the app's own domain to dodge ad blockers, at the cost of a route and of
 *   every event crossing our own serverless functions.
 *
 * `silent` is tied to CI so local builds stay quiet while CI keeps the upload
 * log — if source-map upload ever silently stops, the CI log is where that
 * shows up.
 *
 * Verify after changing anything here with `npm run build:verify`. The wrapper
 * rewrites the bundler configuration that `outputFileTracingIncludes` uses to
 * force `ffmpeg-static` into the media routes, and that check is what caught
 * both the original ffmpeg breakage and this integration's earlier attempts.
 */
export default withSentryConfig(nextConfig, {
  org: "magicbooklet",
  project: "magicbooklet-web",
  // Absent locally and in CI forks; the upload is skipped rather than failing
  // the build, so a checkout never depends on having the token.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  widenClientFileUpload: false,
  // Error reporting is enabled, but performance tracing is deliberately
  // sampled at zero (see src/lib/sentry-config.ts). Tell Sentry's build
  // plugin the same thing so its browser tracing implementation is removed
  // instead of shipping dead code on every route.
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeTracing: true,
  },
  webpack: {
    automaticVercelMonitors: false,
    treeshake: {
      removeDebugLogging: true,
      removeTracing: true,
    },
  },
  sourcemaps: {
    deleteSourcemapsAfterUpload: true,
  },
  /**
   * Source-map upload must never be the reason a deploy fails.
   *
   * This is not hypothetical caution: CI builds *without* `SENTRY_AUTH_TOKEN`
   * (it is a Vercel environment variable, not a GitHub secret), so the
   * production build on Vercel is the FIRST build that ever exercises the
   * upload path. A wrong-scoped, expired or revoked token would surface there
   * and nowhere earlier — after Quality has already gone green.
   *
   * Same posture as the missing-DSN case: degrade to "no source maps", loudly,
   * rather than to "no deploy". The log line is what stops it being silent.
   */
  errorHandler: (error) => {
    console.warn(
      '[sentry] source map upload failed — the build continues and the deploy is '
      + 'unaffected, but stack traces for this release will be minified. '
      + 'Check SENTRY_AUTH_TOKEN scope/expiry.',
      error instanceof Error ? error.message : error,
    );
  },
});
