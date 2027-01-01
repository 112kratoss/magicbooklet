'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { Check, Loader2 } from 'lucide-react';
import clsx from 'clsx';

import { getAccentClasses } from '@/components/DesignSystem';
import { ModalSheet } from '@/components/ModalSheet';
import { isRazorpayCheckout } from '@/components/razorpay-checkout-element';
import {
  CREDIT_CHECKOUT_STATUS_COPY,
  preloadCreditPackCheckout,
  useCreditPackCheckout,
} from '@/components/useCreditPackCheckout';
import { packCoveringNeed, type CreditTopUpNeed } from '@/lib/credit-top-up';
import { PRICING_PLANS } from '@/lib/pricing';

const priceWords = (priceInr: number) => `₹${priceInr.toLocaleString('en-IN')}`;

/**
 * The packs the pricing page sells (`contracts/credit-packs-v1.json`), sold through the same
 * checkout (`useCreditPackCheckout`): the run's cost and the balance over them, the smallest
 * pack that covers the run marked, and what the checkout says under them. The page beneath
 * keeps everything set up, and a settled payment brings the balance up there, so Generate is
 * back once the sheet goes.
 */
export function CreditTopUpPanel({ need, pricingHref, onClose }: { need: CreditTopUpNeed; pricingHref: string; onClose: () => void }) {
  const router = useRouter();
  const firstPackRef = useRef<HTMLButtonElement>(null);
  const { buy, loadingPlan, status } = useCreditPackCheckout({
    onSignedOut: () => router.push(`/login?returnUrl=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`),
  });
  // The sheet is opened to buy: checkout.js is fetched as it opens, so a press seldom waits.
  useEffect(() => {
    preloadCreditPackCheckout();
  }, []);
  // From the sheet's word that the money is taken, the checkout must be left to finish: nothing
  // closes the sheet or leads away from it until it says how the payment went.
  const confirming = status?.kind === 'confirming';
  // A payment made: the balance the sheet was opened with is no longer the account's.
  const paying = status !== null && status.kind !== 'failed';
  const covering = packCoveringNeed(PRICING_PLANS, need);

  const body = need && need.balance < need.cost && !paying
    ? `This run costs ${need.cost.toLocaleString('en-IN')} credits and you have ${need.balance.toLocaleString('en-IN')}. Everything you set up stays on this page.`
    : 'Everything you set up stays on this page.';

  return (
    <ModalSheet
      title="Top up credits"
      body={body}
      initialFocusRef={firstPackRef}
      locked={confirming}
      spare={isRazorpayCheckout}
      onClose={onClose}
    >
      <ul className="mt-5 space-y-2" aria-label="Credit packs">
        {PRICING_PLANS.map((plan, index) => {
          const covers = covering?.id === plan.id;
          return (
            <li key={plan.id}>
              <button
                ref={index === 0 ? firstPackRef : undefined}
                type="button"
                onClick={(event) => {
                  if (event.detail < 2) void buy(plan.id);
                }}
                disabled={loadingPlan !== null || confirming}
                aria-label={`Buy ${plan.credits.toLocaleString('en-IN')} credits for ${priceWords(plan.priceInr)}${covers ? ', covers this run' : ''}`}
                className={clsx(
                  'ui-focus-ring flex min-h-14 w-full items-center justify-between gap-3 rounded-ui-xl border px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                  covers
                    ? 'border-[var(--ui-primary)]/60 bg-[var(--ui-primary)]/10 hover:border-[var(--ui-primary)]'
                    : 'border-[var(--ui-border-default)] bg-[var(--ui-surface-2)] hover:border-[var(--ui-border-strong)] hover:bg-[var(--ui-surface-3)]'
                )}
              >
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-bold text-[var(--ui-text-primary)]">{plan.credits.toLocaleString('en-IN')} credits</span>
                    {covers ? (
                      <span className="rounded-full bg-[var(--ui-primary)] px-2 py-0.5 text-xs font-bold text-[var(--ui-primary-on)]">Covers this run</span>
                    ) : plan.badge ? (
                      <span className="rounded-full border border-[var(--ui-border-default)] px-2 py-0.5 text-xs font-bold text-[var(--ui-text-secondary)]">{plan.badge}</span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block text-xs text-[var(--ui-text-muted)]">{plan.name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-sm font-extrabold text-[var(--ui-text-primary)]">
                  {loadingPlan === plan.id ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
                  {priceWords(plan.priceInr)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {status ? (
        <p
          role={status.kind === 'failed' ? 'alert' : 'status'}
          className={clsx(
            'mt-4 flex items-start gap-2 text-sm leading-6',
            status.kind === 'failed' ? 'text-[var(--ui-accent-danger)]' : 'text-[var(--ui-text-secondary)]'
          )}
        >
          {status.kind === 'confirming' ? <Loader2 aria-hidden className="mt-1 h-4 w-4 shrink-0 animate-spin" /> : null}
          {status.kind === 'settled' ? <Check aria-hidden className={clsx('mt-1 h-4 w-4 shrink-0', getAccentClasses('workflow').mark)} /> : null}
          <span>
            {status.kind === 'failed' ? status.message : CREDIT_CHECKOUT_STATUS_COPY[status.kind]}
            {status.kind === 'failed' && status.reload ? (
              <>
                {' '}
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="ui-focus-ring rounded-full font-bold underline underline-offset-2"
                >
                  Try again
                </button>
              </>
            ) : null}
          </span>
        </p>
      ) : null}

      {status && status.kind !== 'failed' && status.kind !== 'confirming' ? (
        <button type="button" onClick={onClose} className="ui-button ui-button-primary ui-focus-ring mt-5 w-full">
          Back to your run
        </button>
      ) : (
        <p className="mt-5 text-xs leading-5 text-[var(--ui-text-muted)]">
          Paid in INR through Razorpay: cards, UPI, net banking and wallets.
          {confirming ? null : (
            <>
              {' '}
              <Link href={pricingHref} className="font-semibold text-[var(--ui-text-secondary)] underline-offset-2 hover:underline">
                See every pack
              </Link>
            </>
          )}
        </p>
      )}
    </ModalSheet>
  );
}
