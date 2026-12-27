-- What the store charged for an app purchase, and where the buyer was.
--
-- `mobile_store_transactions.amount_subunits` is the catalog's INR list price,
-- whatever the buyer paid. The real price has been kept beside it since
-- 20260819010000, but only when the RevenueCat webhook is what settles the
-- purchase. When the app's own sync settles it first, `complete_mobile_purchase`
-- answers the webhook `already_processed` and the price it carried is dropped.
--
-- 1. `store_country_code`: the buyer's country as RevenueCat reports it.
-- 2. `is_test`: a purchase made in Apple's or Google's own test environment (App
--    Review, TestFlight, Play internal testing). It settles as `app_store` or
--    `play_store` and grants its credits, but nobody paid, and until now nothing
--    here told it from a sale.
-- 3. `record_mobile_store_charge`: called after a settlement, whoever settled. It
--    is a function of its own so that the one granting credits does not change
--    for what only the admin console reads.
-- 4. `admin_money_orders` leaves out test purchases and what the store charged
--    nothing for, as the Revenue page does.

ALTER TABLE public.mobile_store_transactions
  ADD COLUMN IF NOT EXISTS store_country_code text
    CHECK (store_country_code ~ '^[A-Z]{2}$'),
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.mobile_store_transactions.store_country_code IS
  'ISO 3166-1 alpha-2 country RevenueCat last saw the buyer in when the purchase was made. Evidence for revenue reporting only.';
COMMENT ON COLUMN public.mobile_store_transactions.is_test IS
  'Made in the store''s test environment, as RevenueCat reports it: credits were granted and nobody paid.';

-- Fills what is missing and never changes what is there: RevenueCat redelivers
-- events, and the first price recorded is the one the purchase was made at. A test
-- purchase stays one.
-- Returns whether anything was written.
CREATE OR REPLACE FUNCTION public.record_mobile_store_charge(
  p_external_order_id text,
  p_user_id uuid,
  p_product_id text,
  p_price numeric DEFAULT NULL,
  p_currency text DEFAULT NULL,
  p_country_code text DEFAULT NULL,
  p_is_test boolean DEFAULT false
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
      store_country_code = coalesce(store_country_code, v_country_code),
      is_test = is_test OR coalesce(p_is_test, false)
  WHERE external_order_id = p_external_order_id
    AND user_id = p_user_id
    AND product_id = p_product_id
    AND (
      (store_reported_price IS NULL AND v_price IS NOT NULL)
      OR (store_country_code IS NULL AND v_country_code IS NOT NULL)
      OR (p_is_test AND NOT is_test)
    );

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.record_mobile_store_charge(text, uuid, text, numeric, text, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_mobile_store_charge(text, uuid, text, numeric, text, text, boolean)
  TO service_role;

-- As 20261225044429 has it but for the two lines on app purchases. Its grants stay.
CREATE OR REPLACE FUNCTION public.admin_money_orders()
RETURNS TABLE (
  user_id uuid,
  created_at timestamp with time zone,
  outcome text,
  on_app boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT
    purchase.user_id,
    purchase.created_at,
    CASE WHEN purchase.status = 'success' THEN 'paid' WHEN purchase.status IN ('created', 'failed') THEN 'unpaid' ELSE 'returned' END,
    false
  FROM public.transactions AS purchase
  WHERE purchase.amount > 0
    AND NOT purchase.is_test
    AND purchase.mobile_product_id IS NULL
  UNION ALL
  SELECT
    purchase.user_id,
    purchase.created_at,
    CASE WHEN purchase.status = 'active' THEN 'paid' ELSE 'returned' END,
    true
  FROM public.mobile_store_transactions AS purchase
  WHERE purchase.amount_subunits > 0
    AND purchase.provider <> 'sandbox'
    AND NOT purchase.is_test
    -- A store's promo code: credits given, nothing charged.
    AND purchase.store_reported_price IS DISTINCT FROM 0
  UNION ALL
  SELECT
    purchase.buyer_user_id,
    purchase.created_at,
    CASE purchase.status WHEN 'paid' THEN 'paid' WHEN 'created' THEN 'unpaid' ELSE 'returned' END,
    false
  FROM public.post_resource_bundle_orders AS purchase
  WHERE purchase.amount_subunits > 0
    AND purchase.razorpay_order_id !~ '^(mobile_|credits_bundle_|credits_asset_)'
  UNION ALL
  SELECT
    purchase.buyer_user_id,
    purchase.created_at,
    CASE purchase.status WHEN 'paid' THEN 'paid' WHEN 'created' THEN 'unpaid' ELSE 'returned' END,
    false
  FROM public.marketplace_orders AS purchase
  WHERE purchase.amount_subunits > 0
    AND purchase.razorpay_order_id !~ '^(mobile_|credits_bundle_|credits_asset_)';
$function$;
