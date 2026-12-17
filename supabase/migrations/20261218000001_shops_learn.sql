-- The shop list learns from purchases. After buying, the courier says where (a listed shop or a new name); the shop
-- then counts the purchase, moves towards where couriers really stood, and is remembered for the kind of thing bought.
--
-- 1. app.shops: where the shop came from, whether a person ever confirmed it, and what purchases taught.
-- 2. app.shop_purchases: one row per order.
-- 3. api.record_purchase_shop: the courier of the order says where they bought.
-- 4. api.courier_shops also returns what was learned.

-- 1 --------------------------------------------------------------------------------------------------------

ALTER TABLE app.shops
  ADD COLUMN source text NOT NULL DEFAULT 'person'
    CONSTRAINT shops_source_valid CHECK (source IN ('person', 'purchase', 'open_data')),
  -- The id in the open data set, so importing again changes nothing.
  ADD COLUMN source_ref text
    CONSTRAINT shops_source_ref_length CHECK (source_ref IS NULL OR length(source_ref) <= 100),
  -- Open data is often old or misplaced, and a name one courier typed may be wrong: false until two couriers buy there.
  ADD COLUMN confirmed boolean NOT NULL DEFAULT true,
  -- Where the shop was first put. Purchases only count for its place within 200 m of it, so nobody can walk a shop
  -- across town by reporting false positions.
  ADD COLUMN origin_point extensions.geometry(Point, 4326),
  ADD COLUMN purchases integer NOT NULL DEFAULT 0
    CONSTRAINT shops_purchases_not_negative CHECK (purchases >= 0),
  -- Other kinds of things bought here at least twice: a grocery that also sells bread.
  ADD COLUMN also_sells text[] NOT NULL DEFAULT '{}';

UPDATE app.shops SET origin_point = point;

CREATE FUNCTION app.shops_keep_origin()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.origin_point := coalesce(NEW.origin_point, NEW.point);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app.shops_keep_origin() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER shops_keep_origin BEFORE INSERT ON app.shops FOR EACH ROW EXECUTE FUNCTION app.shops_keep_origin();

CREATE UNIQUE INDEX ux_shops_source_ref ON app.shops (city_id, source_ref) WHERE source_ref IS NOT NULL;

-- One spelling for the ways people type the same Arabic name. Same rules as normalizeArabic() in the edge.
CREATE FUNCTION app.shop_name_key(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT trim(regexp_replace(
    translate(regexp_replace(lower(coalesce(p_name, '')), '[ًٌٍَُِّْـ]', '', 'g'), 'أإآٱةىؤئ', 'ااااهيوي'),
    '[^[:alnum:]]+', ' ', 'g'
  ));
$$;

REVOKE ALL ON FUNCTION app.shop_name_key(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.shop_name_key(text) TO service_role;

-- 2 --------------------------------------------------------------------------------------------------------

CREATE TABLE app.shop_purchases (
  order_id uuid PRIMARY KEY REFERENCES app.orders(id) ON DELETE CASCADE,
  shop_id uuid NOT NULL REFERENCES app.shops(id) ON DELETE CASCADE,
  courier_id uuid REFERENCES app.profiles(id) ON DELETE SET NULL,
  kind text
    CONSTRAINT shop_purchases_kind_valid CHECK (kind IS NULL OR app.is_shop_category(kind)),
  -- Where the courier stood; null when that was too far from the shop to be the shop.
  point extensions.geometry(Point, 4326),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_shop_purchases_shop ON app.shop_purchases (shop_id, created_at DESC);
CREATE INDEX ix_shop_purchases_courier ON app.shop_purchases (courier_id);

ALTER TABLE app.shop_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.shop_purchases FORCE ROW LEVEL SECURITY;

CREATE POLICY shop_purchases_select_admin
  ON app.shop_purchases FOR SELECT TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND EXISTS (SELECT 1 FROM app.shops s WHERE s.id = shop_id AND s.city_id = app.current_user_city_id())
  );

GRANT ALL ON app.shop_purchases TO service_role;

-- What the purchases say about one shop. Only what two different couriers agree on counts: that the shop is real,
-- what else it sells, and where it is. A shop a person put on the map keeps its place.
CREATE FUNCTION app.learn_shop(p_shop_id uuid)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE app.shops s SET
    purchases = (SELECT count(*)::int FROM app.shop_purchases sp WHERE sp.shop_id = s.id),
    confirmed = s.confirmed
      OR (SELECT count(DISTINCT sp.courier_id) FROM app.shop_purchases sp WHERE sp.shop_id = s.id) >= 2,
    also_sells = coalesce((
      SELECT array_agg(k.kind ORDER BY k.kind)
      FROM (
        SELECT sp.kind FROM app.shop_purchases sp
        WHERE sp.shop_id = s.id AND sp.kind IS NOT NULL AND sp.kind NOT IN (s.category, 'other')
        GROUP BY sp.kind HAVING count(DISTINCT sp.courier_id) >= 2
      ) k
    ), '{}'),
    point = CASE WHEN s.source = 'person' THEN s.point ELSE coalesce((
      -- The middle of the last ten: one wrong position does not move it.
      SELECT CASE WHEN count(DISTINCT r.courier_id) >= 2 THEN extensions.ST_GeometricMedian(extensions.ST_Collect(r.point)) END
      FROM (
        SELECT sp.point, sp.courier_id FROM app.shop_purchases sp
        WHERE sp.shop_id = s.id AND sp.point IS NOT NULL
        ORDER BY sp.created_at DESC LIMIT 10
      ) r
    ), s.point) END
  WHERE s.id = p_shop_id;
$$;

REVOKE ALL ON FUNCTION app.learn_shop(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.learn_shop(uuid) TO service_role;

-- 3 --------------------------------------------------------------------------------------------------------

-- The order's courier says where they bought: p_shop_id for a listed shop, else p_name and p_category for a new one.
-- Saying it again replaces the answer. A new shop with the same name close by is the same shop.
CREATE FUNCTION api.record_purchase_shop(
  p_order_id uuid,
  p_shop_id uuid,
  p_name text,
  p_category text,
  p_kind text,
  p_lat double precision,
  p_lng double precision
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order app.orders%ROWTYPE;
  v_shop app.shops%ROWTYPE;
  -- No control characters or list separators: the name goes into the model's numbered list of shops.
  v_name text := trim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]|]+', ' ', 'g'));
  v_point extensions.geometry;
  v_before uuid;
  v_created boolean := false;
  v_today int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT * INTO v_order FROM app.orders o WHERE o.id = p_order_id FOR SHARE;
  IF NOT FOUND OR v_order.courier_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  IF v_order.state NOT IN ('at_source', 'price_pending', 'purchased') THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;
  IF p_kind IS NOT NULL AND NOT app.is_shop_category(p_kind) THEN
    RAISE EXCEPTION 'invalid_payload:kind' USING ERRCODE = 'PT400';
  END IF;

  IF p_lat IS NOT NULL OR p_lng IS NOT NULL THEN
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'invalid_payload:point' USING ERRCODE = 'PT400';
    END IF;
    v_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326);
  END IF;

  -- One answer at a time per city, so two couriers at one new shop make one shop.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('purchase-shop:' || v_order.city_id::text, 0));

  IF p_shop_id IS NOT NULL THEN
    SELECT * INTO v_shop FROM app.shops s WHERE s.id = p_shop_id AND s.city_id = v_order.city_id AND s.active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
    END IF;
  ELSE
    IF length(v_name) > 80 OR length(app.shop_name_key(v_name)) < 2 THEN
      RAISE EXCEPTION 'invalid_payload:name' USING ERRCODE = 'PT400';
    END IF;
    IF p_category IS NULL OR NOT app.is_shop_category(p_category) THEN
      RAISE EXCEPTION 'invalid_payload:category' USING ERRCODE = 'PT400';
    END IF;
    IF v_point IS NULL THEN
      RAISE EXCEPTION 'invalid_payload:point' USING ERRCODE = 'PT400';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM app.cities c WHERE c.id = v_order.city_id AND extensions.ST_Contains(c.bounds, v_point)
    ) THEN
      RAISE EXCEPTION 'guard_failed:outside_city' USING ERRCODE = 'PT422';
    END IF;

    SELECT * INTO v_shop
    FROM app.shops s
    WHERE s.city_id = v_order.city_id
      AND s.active
      AND app.shop_name_key(s.name) = app.shop_name_key(v_name)
      AND extensions.ST_DWithin(s.point::extensions.geography, v_point::extensions.geography, 150)
    ORDER BY extensions.ST_Distance(s.point::extensions.geography, v_point::extensions.geography)
    LIMIT 1;

    IF NOT FOUND THEN
      SELECT count(*)::int INTO v_today
      FROM app.shops s WHERE s.added_by = v_uid AND s.created_at > now() - interval '24 hours';
      IF v_today >= 40 OR (
        SELECT count(*) FROM app.shops s
        WHERE s.city_id = v_order.city_id AND s.source = 'purchase' AND s.created_at > now() - interval '24 hours'
      ) >= 300 THEN
        RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'PT429';
      END IF;
      INSERT INTO app.shops (city_id, name, category, point, added_by, source, confirmed)
      VALUES (v_order.city_id, v_name, p_category, v_point, v_uid, 'purchase', false)
      RETURNING * INTO v_shop;
      v_created := true;
    END IF;
  END IF;

  -- Answered later, from somewhere else, or far from where the shop was first put: the purchase counts, the place
  -- does not.
  IF v_point IS NOT NULL AND NOT extensions.ST_DWithin(
       coalesce(v_shop.origin_point, v_shop.point)::extensions.geography, v_point::extensions.geography, 200) THEN
    v_point := NULL;
  END IF;

  SELECT sp.shop_id INTO v_before FROM app.shop_purchases sp WHERE sp.order_id = p_order_id;
  INSERT INTO app.shop_purchases (order_id, shop_id, courier_id, kind, point)
  VALUES (p_order_id, v_shop.id, v_uid, p_kind, v_point)
  ON CONFLICT (order_id) DO UPDATE
    SET shop_id = EXCLUDED.shop_id, courier_id = EXCLUDED.courier_id, kind = EXCLUDED.kind, point = EXCLUDED.point;

  PERFORM app.learn_shop(v_shop.id);
  IF v_before IS NOT NULL AND v_before <> v_shop.id THEN
    PERFORM app.learn_shop(v_before);
    -- A shop that only this answer made goes away with it.
    UPDATE app.shops s SET active = false
    WHERE s.id = v_before AND s.source = 'purchase' AND s.purchases = 0 AND s.added_by = v_uid;
  END IF;

  RETURN jsonb_build_object('id', v_shop.id, 'name', v_shop.name, 'created', v_created);
END;
$$;

REVOKE ALL ON FUNCTION api.record_purchase_shop(uuid, uuid, text, text, text, double precision, double precision)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.record_purchase_shop(uuid, uuid, text, text, text, double precision, double precision)
  TO authenticated;

-- 4 --------------------------------------------------------------------------------------------------------

DROP FUNCTION api.courier_shops();

CREATE FUNCTION api.courier_shops()
RETURNS TABLE (
  id uuid, name text, category text, lat double precision, lng double precision, note text,
  confirmed boolean, purchases integer, also_sells text[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile app.profiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  SELECT * INTO v_profile FROM app.profiles p WHERE p.id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  IF v_profile.role NOT IN ('courier', 'admin') OR v_profile.city_id IS NULL THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  RETURN QUERY
  SELECT s.id, s.name, s.category,
         extensions.ST_Y(s.point), extensions.ST_X(s.point), s.note,
         s.confirmed, s.purchases, s.also_sells
  FROM app.shops s
  WHERE s.city_id = v_profile.city_id AND s.active
  -- The ones couriers trust first, should a town ever pass the cap.
  ORDER BY s.confirmed DESC, s.purchases DESC, s.created_at DESC
  LIMIT 2000;
END;
$$;

REVOKE ALL ON FUNCTION api.courier_shops() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.courier_shops() TO authenticated;
