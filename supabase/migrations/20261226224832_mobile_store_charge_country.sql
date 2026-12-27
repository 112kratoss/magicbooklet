-- What the store charged for an app purchase, and where the buyer was.
--
-- `mobile_store_transactions.amount_subunits` is the catalog's INR list price,
-- whatever the buyer paid. The real price has been kept beside it since
-- 20260819010000, but only when the RevenueCat webhook is what settles the
-- purchase. When the app's own sync settles it first, `complete_mobile_purchase`
-- answers the webhook `already_processed` and the price it carried is dropped.
--
-- 1. `store_country_code`: the buyer's country as RevenueCat reports it.
-- 2. `record_mobile_store_charge`: the webhook calls it after every settlement,
--    whoever settled. It is a function of its own so that the one granting
--    credits does not change for a figure only the admin console reads.

ALTER TABLE public.mobile_store_transactions
  ADD COLUMN IF NOT EXISTS store_country_code text
    CHECK (store_country_code ~ '^[A-Z]{2}$');

COMMENT ON COLUMN public.mobile_store_transactions.store_country_code IS
  'ISO 3166-1 alpha-2 country RevenueCat last saw the buyer in when the purchase was made. Evidence for revenue reporting only.';

-- Fills what is missing and never changes what is there: RevenueCat redelivers
-- events, and the first price recorded is the one the purchase was made at.
-- Returns whether anything was written.
CREATE OR REPLACE FUNCTION public.record_mobile_store_charge(
  p_external_order_id text,
  p_user_id uuid,
  p_product_id text,
  p_price numeric DEFAULT NULL,
  p_currency text DEFAULT NULL,
  p_country_code text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_price numeric;
  v_currency text;
  v_country_code text;
BEGIN
  -- A malformed price costs the price, not the country, and the reverse.
  IF p_price >= 0 AND p_currency ~ '^[A-Z]{3}$' THEN
    v_price := p_price;
    v_currency := p_currency;
  END IF;
  IF p_country_code ~ '^[A-Z]{2}$' THEN
    v_country_code := p_country_code;
  END IF;

  UPDATE public.mobile_store_transactions
  SET store_reported_price = CASE
        WHEN store_reported_price IS NULL THEN v_price ELSE store_reported_price END,
      -- Read from the price, so the two can only be written together.
      store_reported_currency = CASE
        WHEN store_reported_price IS NULL THEN v_currency ELSE store_reported_currency END,
      store_country_code = coalesce(store_country_code, v_country_code)
  WHERE external_order_id = p_external_order_id
    AND user_id = p_user_id
    AND product_id = p_product_id
    AND (
      (store_reported_price IS NULL AND v_price IS NOT NULL)
      OR (store_country_code IS NULL AND v_country_code IS NOT NULL)
    );

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.record_mobile_store_charge(text, uuid, text, numeric, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_mobile_store_charge(text, uuid, text, numeric, text, text)
  TO service_role;
