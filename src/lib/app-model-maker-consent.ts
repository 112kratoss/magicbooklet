import { AI_MODEL_MAKER_BY_MODEL_ID, MAKERS_THE_APPS_ASK_ABOUT_ALONE, type AiModelMaker } from '@/lib/ai-data-recipients';
import { MOBILE_CLIENT_HEADERS, isIdentifiedMobileClient } from '@/lib/mobile-client-compatibility';

/**
 * The server's half of the app's question about a maker that joined late
 * (`LATER_MAKERS` in `ugc-mobile/lib/ai-data-consent.ts`). A phone whose bundle is older than
 * that maker's name would send it a person's prompt and files unasked: 0.2.1 takes no update
 * over the air, and any phone runs its old bundle until it restarts. So the app says which list
 * of makers it asks about, and a run on a maker that is not on it is refused before anything
 * leaves the server. The website asks no such question, and sends neither header.
 */

const makerOf: Partial<Record<string, AiModelMaker>> = AI_MODEL_MAKER_BY_MODEL_ID;

/** The consent version that first named this model's maker, when the apps ask about it alone. */
function namedSince(modelId: unknown): number | null {
  const maker = typeof modelId === 'string' ? makerOf[modelId] : undefined;
  return maker ? MAKERS_THE_APPS_ASK_ABOUT_ALONE.get(maker) ?? null : null;
}

/** Whether a run on this model needs the app to have asked about its maker by name. */
export function appAsksAboutModelAlone(modelId: unknown): boolean {
  return namedSince(modelId) !== null;
}

/** A bundle this old knows no such code, and shows the words. */
export class AppUpdateNeededForModelError extends Error {
  readonly code = 'APP_UPDATE_NEEDED_FOR_MODEL';
  readonly status = 422;

  constructor() {
    super('This model needs the newest version of the app. Close Magic Booklet and open it again, or update it from the store. No credits were used.');
    this.name = 'AppUpdateNeededForModelError';
  }
}

/** Refuses an app's new run on a model whose maker that app cannot have named. */
export function assertAppNamedModelMaker(request: Request, modelId: unknown): void {
  const since = namedSince(modelId);
  if (since === null || !isIdentifiedMobileClient(request.headers)) return;
  const asksAbout = Number(request.headers.get(MOBILE_CLIENT_HEADERS.aiConsentVersion) ?? '');
  if (!Number.isInteger(asksAbout) || asksAbout < since) throw new AppUpdateNeededForModelError();
}
