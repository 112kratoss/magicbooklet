/**
 * What an app purchase brought in, as the admin console shows it.
 *
 * `mobile_store_transactions.amount_subunits` is the catalog's INR list price,
 * which is what settles a purchase, whatever the App Store or Google Play
 * charged. The real price is in the `store_reported_*` columns, in the buyer's
 * own currency, and comes with RevenueCat's webhook. A purchase without one
 * (made before 2026-08-19, or settled by the app's own sync before 2026-12-27,
 * or whose event never came) falls back to the list price and says so.
 */

/** The columns `readAdminStoreCharge` reads. */
export const ADMIN_STORE_CHARGE_COLUMNS =
  'amount_subunits, currency, store_reported_price, store_reported_currency, store_country_code, is_test';

export type AdminStoreCharge = {
  /** Hundredths of `currency`, as `formatSubunits` takes them, also where the currency has no cents. */
  amountSubunits: number | null;
  currency: string;
  /** ISO 3166-1 alpha-2. */
  country: string | null;
  /** The amount is our list price, because the store's own is not on file. */
  atListPrice: boolean;
};

export function readAdminStoreCharge(row: Record<string, unknown>): AdminStoreCharge {
  const country = typeof row.store_country_code === 'string' ? row.store_country_code : null;
  // `numeric` arrives as a number or a string, depending on what reads it.
  const price = row.store_reported_price === null || row.store_reported_price === undefined
    ? Number.NaN
    : Number(row.store_reported_price);

  if (Number.isFinite(price) && typeof row.store_reported_currency === 'string') {
    return {
      amountSubunits: Math.round(price * 100),
      currency: row.store_reported_currency,
      country,
      atListPrice: false,
    };
  }

  return {
    amountSubunits: typeof row.amount_subunits === 'number' ? row.amount_subunits : null,
    currency: typeof row.currency === 'string' && row.currency ? row.currency : 'INR',
    country,
    atListPrice: true,
  };
}
