-- UI v5 phase 2: opening hours, the minimum app versions, ratings after delivery, and deleting a customer's account.

-- 0. A deleted account keeps its profile row (orders point at it) with role 'deleted': every RPC checks the
--    role it needs, so an access token issued before the deletion can do nothing until it expires.
ALTER TABLE app.profiles DROP CONSTRAINT profiles_role_valid;
ALTER TABLE app.profiles
  ADD CONSTRAINT profiles_role_valid CHECK (role IN ('customer', 'admin', 'partner_manager', 'courier', 'deleted'));

-- 1. Opening hours and minimum app versions, per city.
--    Minutes from local midnight in Africa/Cairo; NULL hours mean always open (dev seed). The owner's hours,
--    9:00 to 24:00, go in the production settings row: open_minute 540, close_minute 1440.
ALTER TABLE app.settings
  ADD COLUMN open_minute int
    CONSTRAINT settings_open_minute_range CHECK (open_minute IS NULL OR open_minute BETWEEN 0 AND 1439),
  ADD COLUMN close_minute int
    CONSTRAINT settings_close_minute_range CHECK (close_minute IS NULL OR close_minute BETWEEN 1 AND 1440),
  ADD COLUMN min_customer_version int NOT NULL DEFAULT 1
    CONSTRAINT settings_min_customer_version_positive CHECK (min_customer_version >= 1),
  ADD COLUMN min_courier_version int NOT NULL DEFAULT 1
    CONSTRAINT settings_min_courier_version_positive CHECK (min_courier_version >= 1),
  ADD CONSTRAINT settings_hours_pair CHECK ((open_minute IS NULL) = (close_minute IS NULL)),
  ADD CONSTRAINT settings_hours_order CHECK (open_minute IS NULL OR open_minute < close_minute);

-- Open now? And when it opens next (NULL while open or always open).
CREATE FUNCTION app.city_hours(p_city_id uuid, p_now timestamptz DEFAULT now())
RETURNS TABLE (open_now boolean, opens_at timestamptz, open_minute int, close_minute int)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_open int;
  v_close int;
  v_local timestamp;
  v_minute int;
BEGIN
  SELECT s.open_minute, s.close_minute INTO v_open, v_close FROM app.settings s WHERE s.city_id = p_city_id;
  IF v_open IS NULL THEN
    RETURN QUERY SELECT true, NULL::timestamptz, NULL::int, NULL::int;
    RETURN;
  END IF;
  v_local := p_now AT TIME ZONE 'Africa/Cairo';
  v_minute := extract(hour FROM v_local)::int * 60 + extract(minute FROM v_local)::int;
  IF v_minute >= v_open AND v_minute < v_close THEN
    RETURN QUERY SELECT true, NULL::timestamptz, v_open, v_close;
  ELSE
    RETURN QUERY SELECT
      false,
      ((date_trunc('day', v_local) + make_interval(mins => v_open)
        + CASE WHEN v_minute >= v_close THEN interval '1 day' ELSE interval '0' END)
        AT TIME ZONE 'Africa/Cairo'),
      v_open,
      v_close;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION app.city_hours(uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- New orders only while open. A trigger guards every way in, so create_order needs no copy.
CREATE FUNCTION app.orders_require_open()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT (SELECT h.open_now FROM app.city_hours(NEW.city_id) h) THEN
    RAISE EXCEPTION 'guard_failed:service_closed' USING ERRCODE = 'PT422';
  END IF;
  -- The customer must still exist; the shared lock waits for an account deletion in progress.
  PERFORM 1 FROM app.profiles WHERE id = NEW.customer_id AND role = 'customer' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app.orders_require_open() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER orders_require_open
  BEFORE INSERT ON app.orders
  FOR EACH ROW EXECUTE FUNCTION app.orders_require_open();

-- GET /v1/app: what an app needs before sign-in. No personal data; the edge reads it with the service key
-- (nothing in api is open to anon).
CREATE FUNCTION api.app_config()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid;
  v_settings app.settings%ROWTYPE;
  v_hours record;
BEGIN
  SELECT c.id INTO v_city FROM app.cities c WHERE c.active = true ORDER BY c.created_at ASC, c.id ASC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  SELECT * INTO v_settings FROM app.settings WHERE city_id = v_city;
  SELECT * INTO v_hours FROM app.city_hours(v_city);
  RETURN jsonb_build_object(
    'min_customer_version', v_settings.min_customer_version,
    'min_courier_version', v_settings.min_courier_version,
    'open_now', v_hours.open_now,
    'opens_at', v_hours.opens_at,
    'open_minute', v_hours.open_minute,
    'close_minute', v_hours.close_minute
  );
END;
$$;

REVOKE ALL ON FUNCTION api.app_config() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.app_config() TO service_role, authenticated;

-- 2. Ratings: once per delivered order, by its customer.
CREATE TABLE app.order_ratings (
  order_id uuid PRIMARY KEY REFERENCES app.orders(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES app.profiles(id),
  stars smallint NOT NULL CONSTRAINT order_ratings_stars_range CHECK (stars BETWEEN 1 AND 5),
  tags text[] NOT NULL DEFAULT '{}'
    CONSTRAINT order_ratings_tags_valid CHECK (tags <@ ARRAY['fast', 'polite', 'fair_price', 'problem']::text[]),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_order_ratings_customer_id ON app.order_ratings (customer_id);

ALTER TABLE app.order_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.order_ratings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.order_ratings FROM PUBLIC, anon, authenticated;

CREATE FUNCTION api.rate_order(p_order_id uuid, p_stars int, p_tags text[] DEFAULT '{}')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order app.orders%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  IF app.current_user_role() <> 'customer' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;
  SELECT * INTO v_order FROM app.orders WHERE id = p_order_id AND customer_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  IF v_order.state <> 'delivered' THEN
    RAISE EXCEPTION 'guard_failed:not_delivered' USING ERRCODE = 'PT422';
  END IF;
  IF p_stars IS NULL OR p_stars NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'validation_failed:stars' USING ERRCODE = 'PT400';
  END IF;
  IF NOT (coalesce(p_tags, '{}') <@ ARRAY['fast', 'polite', 'fair_price', 'problem']::text[]) THEN
    RAISE EXCEPTION 'validation_failed:tags' USING ERRCODE = 'PT400';
  END IF;
  INSERT INTO app.order_ratings (order_id, customer_id, stars, tags)
  VALUES (p_order_id, v_uid, p_stars, (SELECT coalesce(array_agg(DISTINCT t), '{}') FROM unnest(coalesce(p_tags, '{}')) t))
  ON CONFLICT (order_id) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guard_failed:already_rated' USING ERRCODE = 'PT422';
  END IF;
  RETURN jsonb_build_object('order_id', p_order_id, 'stars', p_stars);
END;
$$;

REVOKE ALL ON FUNCTION api.rate_order(uuid, int, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.rate_order(uuid, int, text[]) TO authenticated;

-- The customer's own rating of an order, or null.
CREATE FUNCTION api.my_order_rating(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rating app.order_ratings%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.orders WHERE id = p_order_id AND customer_id = v_uid) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  SELECT * INTO v_rating FROM app.order_ratings WHERE order_id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('rating', NULL);
  END IF;
  RETURN jsonb_build_object('rating', jsonb_build_object('stars', v_rating.stars, 'tags', to_jsonb(v_rating.tags)));
END;
$$;

REVOKE ALL ON FUNCTION api.my_order_rating(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.my_order_rating(uuid) TO authenticated;

-- 3. Deleting a customer's account (Google Play requires it in the app).
--    Refused while an order is still open. Name, phone, saved addresses not used by an order, device tokens
--    and the sign-in are removed; orders stay for the books, with their addresses blanked and their points
--    rounded. The profile's role becomes 'deleted'. The phone number
--    is free to sign up again as a new customer.
CREATE FUNCTION api.delete_my_account()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  -- Locked first, so no new order can start while the account is deleted.
  PERFORM 1 FROM app.profiles WHERE id = v_uid AND role = 'customer' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.orders
    WHERE customer_id = v_uid
      AND state NOT IN ('delivered', 'cancelled', 'unavailable', 'refused', 'failed')
  ) THEN
    RAISE EXCEPTION 'guard_failed:order_open' USING ERRCODE = 'PT422';
  END IF;

  DELETE FROM app.addresses a
  WHERE a.customer_id = v_uid
    AND NOT EXISTS (SELECT 1 FROM app.orders o WHERE o.address_id = a.id);
  -- Addresses kept for orders lose their text, and their point is rounded to about a kilometre.
  UPDATE app.addresses
  SET street = '-',
      landmark = NULL,
      point = extensions.ST_SetSRID(
        extensions.ST_MakePoint(round(extensions.ST_X(point)::numeric, 2)::float8, round(extensions.ST_Y(point)::numeric, 2)::float8),
        4326)
  WHERE customer_id = v_uid;
  DELETE FROM app.device_tokens WHERE user_id = v_uid;
  UPDATE app.profiles SET name = '', phone = NULL, role = 'deleted', updated_at = now() WHERE id = v_uid;

  -- The sign-in: no phone, banned for good, every session ended.
  DELETE FROM auth.sessions WHERE user_id = v_uid;
  DELETE FROM auth.identities WHERE user_id = v_uid;
  UPDATE auth.users
  SET phone = NULL, phone_confirmed_at = NULL, banned_until = 'infinity', updated_at = now()
  WHERE id = v_uid;

  RETURN jsonb_build_object('deleted', true);
END;
$$;

REVOKE ALL ON FUNCTION api.delete_my_account() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.delete_my_account() TO authenticated;
