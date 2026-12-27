import type { KieBalanceStatus } from '@/lib/kie-account-balance-alert';

/**
 * Whether the balance at Kie covers the credits people hold.
 *
 * A model's price here is Kie's own, so a creation takes about as many credits
 * from the Kie account as from the person. Much of what is held sits with people
 * who are gone, so holding Kie to all of it would always say to recharge: what
 * decides is the part with people who are still active. Our own accounts are among
 * them, since what they make is paid from the same balance.
 */

/** How far back someone counts as active. */
export const CREDIT_COVER_ACTIVE_DAYS = 30;

/** The balance is read once an hour; past this, two readings in a row are missing. */
const STALE_READING_MS = 2.5 * 60 * 60 * 1000;

export type AdminCreditCover = {
  /** Everyone's credits together. */
  held: number;
  /** The part with people active in the last `CREDIT_COVER_ACTIVE_DAYS` days. */
  heldActive: number;
  /** The last reading; null when there is none. It is taken once an hour. */
  kie: number | null;
  kieReadAt: string | null;
  /** Null when there is no reading, or none recent enough, to say there is enough. */
  recharge: boolean | null;
  verdict: string;
};

const credits = (value: number) => Math.ceil(value).toLocaleString('en-US');

export function judgeCreditCover(
  { held, heldActive }: Pick<AdminCreditCover, 'held' | 'heldActive'>,
  status: Pick<KieBalanceStatus, 'credits' | 'observedAt' | 'episodeLevel'>,
  now: Date,
): AdminCreditCover {
  const kie = status.credits === null ? null : Math.floor(status.credits);
  const verdict = (recharge: boolean | null, sentence: string): AdminCreditCover => (
    { held, heldActive, kie, kieReadAt: status.observedAt, recharge, verdict: sentence }
  );

  // Kie turning runs away for credits outranks any reading, as it does for the alert.
  if (status.episodeLevel === 'exhausted') {
    return verdict(true, 'Kie is refusing new generations until it is recharged.');
  }
  if (kie === null) {
    return verdict(null, 'The Kie balance could not be read. Look at it on Kie’s own site.');
  }

  // A carried-forward reading can say "short", since the balance only falls until
  // someone tops it up. It cannot say "enough".
  const isStale = !(now.getTime() - Date.parse(status.observedAt ?? '') <= STALE_READING_MS);
  if (kie < heldActive) {
    return verdict(true, `Kie ${isStale ? 'was' : 'is'} ${credits(heldActive - kie)} credits short of what active people hold${isStale ? ' at its last reading, which is out of date' : ''}.`);
  }
  if (status.episodeLevel === 'low') {
    return verdict(true, 'The Kie balance is low, though it covers what active people hold.');
  }
  if (isStale) {
    return verdict(null, 'The last reading of the Kie balance is out of date. Look at it on Kie’s own site.');
  }
  return verdict(false, kie < held
    ? `Kie covers everything active people hold. It is ${credits(held - kie)} short of everyone’s.`
    : 'Kie covers everything people hold.');
}
