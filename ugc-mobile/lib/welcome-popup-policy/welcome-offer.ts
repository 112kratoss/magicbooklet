/**
 * What a signed-out visitor is promised for signing up, in one copy the app, the web and the
 * server share by relative import (owner, 2026-12-27: the "25 credits" texts are to follow the
 * server's amount, so changing it needs no app update).
 *
 * The amount is the welcome program's (`credit_grant_programs`, `welcome_credits_v1`), which the
 * claim pays from. `GET /api/credits/welcome/offer` says it to anyone, and each client keeps the
 * last answer on the device, so a later visit names the right figure from its first frame. A first
 * visit has no answer yet and opens on `WELCOME_OFFER_OPENING_CREDITS`: when the program's amount
 * changes for good, change that figure too, and phones get it with the next app update.
 *
 * Metro, Next.js and Vitest all compile this file: keep it free of React Native, Expo and Node
 * imports (see this folder's tsconfig.json).
 */

/** The public route both clients ask. */
export const WELCOME_OFFER_PATH = '/api/credits/welcome/offer';

/** The figure named until the server has answered once on this device. */
export const WELCOME_OFFER_OPENING_CREDITS = 25;

/** How long an answer is used before the next look asks again. */
export const WELCOME_OFFER_STALE_MS = 5 * 60 * 1000;

export type WelcomeOffer = {
  /** The credits a new account is given, or null while the program gives none. */
  credits: number | null;
};

/**
 * The route's answer, or a copy a device kept of one. Null for anything else: the client then
 * keeps what it was saying, since an answer it cannot read is not an offer withdrawn.
 */
export function readWelcomeOffer(value: unknown): WelcomeOffer | null {
  if (!value || typeof value !== 'object' || !('credits' in value)) return null;
  const { credits } = value as { credits: unknown };
  if (credits === null) return { credits: null };
  return typeof credits === 'number' && Number.isSafeInteger(credits) && credits > 0 ? { credits } : null;
}

const creditsWord = (credits: number) => (credits === 1 ? 'credit' : 'credits');

/** "25 credits", the part the sign-in page draws in bold. */
export function welcomeCreditsLabel(credits: number): string {
  return `${credits} ${creditsWord(credits)}`;
}

/** "25 free credits". */
export function welcomeFreeCreditsLabel(credits: number): string {
  return `${credits} free ${creditsWord(credits)}`;
}

/** What a screen reader says for the top bar's "Sign in · 25 free credits"; null promises nothing. */
export function welcomeSignInLabel(credits: number | null): string {
  return credits === null ? 'Sign in' : `Sign in for ${welcomeFreeCreditsLabel(credits)}`;
}
