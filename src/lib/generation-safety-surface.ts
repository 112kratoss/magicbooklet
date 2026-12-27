import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Which client a generation was started from, for the rules that apply to the
 * apps alone.
 *
 * The owner, 2026-11-30: "make these restrictions only coming from the apps .
 * let the web un restricted", then "make the website version fully un
 * restricted". The app stores' policies cover the apps: Google Play rejected the
 * Android app because its generator made sexual content, and App Review judges
 * the iPhone app the same way. Neither reviews the website. This is the same for
 * every account, not a rule for reviewers.
 *
 * - An app's start: every rule (the word gate's five categories, OpenAI).
 * - The website's start from text alone: only what concerns minors (the word
 *   gate's `minor_sexualization`, OpenAI's `sexual/minors`).
 * - The website's start with any picture, video or audio file in it (a start
 *   frame, a reference, a remix, a Seedance asset): every rule, as an app's.
 *   Nothing can tell whether the picture shows a real person, and a sexual or
 *   nude edit of one would be a non-consensual intimate image, which this app
 *   never makes.
 *
 * An app request carries `x-magicbooklet-client: mobile` (`ugc-mobile/lib/api-client.ts`
 * sets it on every call). The website's own calls carry none. A start this scope
 * does not cover — an agent's (MCP) start, a workflow step run later by a job —
 * reads as `app`, so anything unidentified gets the stricter rules. A voice and a
 * sound are the exception (`withSoundSafetySurface`): only the website makes them,
 * and only from words.
 */
export type GenerationSafetySurface = 'app' | 'web';

const scope = new AsyncLocalStorage<GenerationSafetySurface>();

/**
 * The surface of a request, never looser than one already set around it: an
 * agent's start (MCP) runs inside an `app` scope and passes the agent's own
 * request, which carries no app header, to the same start route.
 */
export function generationSafetySurfaceForRequest(request: Request): GenerationSafetySurface {
  if (scope.getStore() === 'app') return 'app';
  return request.headers.get('x-magicbooklet-client') === 'mobile' ? 'app' : 'web';
}

/** Runs a start with its surface known to the safety checks below it. */
export function withGenerationSafetySurface<T>(surface: GenerationSafetySurface, run: () => T): T {
  return scope.run(surface, run);
}

/**
 * Runs the start of a voice or a sound. The workflow canvas and the video editor have them made, which
 * are the website's alone, so one with no request around it (a canvas step, run by a job) is the
 * website's too. Never looser than a surface that is set: an agent's stays an app's.
 */
export function withSoundSafetySurface<T>(run: () => T): T {
  return scope.run(scope.getStore() ?? 'web', run);
}

/** The surface of the start in progress; `app` when none was set. */
export function currentGenerationSafetySurface(): GenerationSafetySurface {
  return scope.getStore() ?? 'app';
}
