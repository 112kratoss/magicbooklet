import type { KieBalanceStatus } from '@/lib/kie-account-balance-alert';

/**
 * Whether the balance at Kie covers the credits people hold.
 *
 * A model's price here is Kie's own, so a creation takes about as many credits
 * from the Kie account as from the person. Much of what is held sits with people
 * who are gone, so holding Kie to all of it would always say to recharge: what
 * decides is the part with people who are still active.
 */

/** How far back someone counts as active. */
export const CREDIT_COVER_ACTIVE_DAYS = 30;

export type AdminCreditCover = {
  /** Everyone's credits together. */
  held: number;
  /** The part with people active in the last `CREDIT_COVER_ACTIVE_DAYS` days. */
  heldActive: number;
  /** The last reading; null when there is none. It is taken once an hour. */
  kie: number | null;
  kieReadAt: string | null;
  /** Null when there is no reading to judge by. */
  recharge: boolean | null;
  verdict: string;
};

const credits = (value: number) => Math.ceil(value).toLocaleString('en-US');

export function judgeCreditCover(
  { held, heldActive }: Pick<AdminCreditCover, 'held' | 'heldActive'>,
  status: Pick<KieBalanceStatus, 'credits' | 'observedAt' | 'episodeLevel'>,
): AdminCreditCover {
  const kie = status.credits === null ? null : Math.floor(status.credits);
  const cover = { held, heldActive, kie, kieReadAt: status.observedAt };

  if (kie === null) {
    return { ...cover, recharge: null, verdict: 'The Kie balance could not be read. Look at it on Kie’s own site.' };
  }
  if (kie < heldActive) {
    return {
      ...cover,
      recharge: true,
      verdict: `Kie is ${credits(heldActive - kie)} credits short of what active people hold.`,
    };
  }
  // Few active people and a nearly empty account: the low-balance alert has the last word.
  if (status.episodeLevel !== 'ok') {
    return { ...cover, recharge: true, verdict: 'The Kie balance is low, though it covers what active people hold.' };
  }
  return {
    ...cover,
    recharge: false,
    verdict: kie < held
      ? `Kie covers everything active people hold. It is ${credits(held - kie)} short of everyone’s.`
      : 'Kie covers everything people hold.',
  };
}
