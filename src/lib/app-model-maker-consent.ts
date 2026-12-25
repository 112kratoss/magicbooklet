import { AI_MODEL_MAKER_BY_MODEL_ID, MAKERS_THE_APPS_ASK_ABOUT_ALONE, type AiModelMaker } from '@/lib/ai-data-recipients';
import { MOBILE_CLIENT_HEADERS, isIdentifiedMobileClient } from '@/lib/mobile-client-compatibility';

/**
 * The server's half of the app's question about a maker that joined late
 * (`ugc-mobile/lib/ai-data-consent.ts`). The app is told each model's maker, asks a person about
 * one their answer does not cover, and names it in the header of the run they allowed. A run
 * without that name is refused before anything leaves the server: a bundle from before the
 * question (0.2.1 takes no update over the air, and any phone runs its old bundle until it
 * restarts) would otherwise send a person's prompt and files to a company never named to them.
 * The website asks no such question and is not held to it.
 */

const makerOf: Partial<Record<string, AiModelMaker>> = AI_MODEL_MAKER_BY_MODEL_ID;

/** The maker of a model, for the app to ask about; null for an id this build does not know. */
export function aiMakerForApps(modelId: unknown): AiModelMaker | null {
  return (typeof modelId === 'string' && makerOf[modelId]) || null;
}

/** Whether a run on this model needs the app to have asked about its maker by name. */
export function appAsksAboutModelAlone(modelId: unknown): boolean {
  const maker = aiMakerForApps(modelId);
  return maker !== null && MAKERS_THE_APPS_ASK_ABOUT_ALONE.has(maker);
}

/** A bundle from before the question knows no such code, and shows the words. */
export class AppUpdateNeededForModelError extends Error {
  readonly code = 'APP_UPDATE_NEEDED_FOR_MODEL';
  readonly status = 422;

  constructor() {
    super('This model needs the newest version of the app. Close Magic Booklet and open it again, or update it from the store. No credits were used.');
    this.name = 'AppUpdateNeededForModelError';
  }
}

/** Refuses an app's new run on such a model when the app does not name its maker. */
export function assertAppNamedModelMaker(request: Request, modelId: unknown): void {
  if (!isIdentifiedMobileClient(request.headers) || !appAsksAboutModelAlone(modelId)) return;
  const named = request.headers.get(MOBILE_CLIENT_HEADERS.aiMaker);
  if (named !== encodeURIComponent(aiMakerForApps(modelId) ?? '')) throw new AppUpdateNeededForModelError();
}
