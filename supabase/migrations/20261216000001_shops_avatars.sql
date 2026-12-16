-- Shops on the courier's map, the customer's profile photo, and what the courier sees of a request before
-- accepting it (a rough spot and the customer's face, never the door).
--
-- 1. app.shops: places a courier can buy from. Couriers and the office add them; the edge ranks them per request.
-- 2. app.profiles.avatar_path + private `avatars` bucket: the customer's own photo (a Google photo is the fallback).
-- 3. api.courier_current_offer / api.courier_current_order gain the customer's face and, for an offer, a rough spot.
-- 4. api.courier_order_brief: the request text and points the edge needs to suggest shops.

-- 1. Shops ------------------------------------------------------------------------------------------------

CREATE FUNCTION app.is_shop_category(p_category text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_category IN (
    'bakery', 'pharmacy', 'grocery', 'produce', 'butcher', 'poultry', 'fish', 'restaurant',
    'sweets', 'cafe', 'phones', 'hardware', 'auto_parts', 'stationery', 'clothes', 'home', 'other'
  );
$$;

CREATE TABLE app.shops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  name text NOT NULL
    CONSTRAINT shops_name_length CHECK (length(trim(name)) BETWEEN 2 AND 80),
  category text NOT NULL
    CONSTRAINT shops_category_valid CHECK (app.is_shop_category(category)),
  point extensions.geometry(Point, 4326) NOT NULL,
  note text
    CONSTRAINT shops_note_length CHECK (note IS NULL OR length(note) <= 200),
  added_by uuid REFERENCES app.profiles(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_shops_city_active ON app.shops (city_id) WHERE active;
CREATE INDEX ix_shops_point ON app.shops USING gist (point);
CREATE INDEX ix_shops_added_by_created ON app.shops (added_by, created_at);

ALTER TABLE app.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.shops FORCE ROW LEVEL SECURITY;

-- Reads go through api.courier_shops(); writes through api.add_shop(). The office reads its city directly.
CREATE POLICY shops_select_admin
  ON app.shops FOR SELECT TO authenticated
  USING (app.current_user_role() = 'admin' AND city_id = app.current_user_city_id());

GRANT ALL ON app.shops TO service_role;

-- Active shops of the caller's city, for couriers and the office.
CREATE FUNCTION api.courier_shops()
RETURNS TABLE (id uuid, name text, category text, lat double precision, lng double precision, note text)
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
         extensions.ST_Y(s.point), extensions.ST_X(s.point), s.note
  FROM app.shops s
  WHERE s.city_id = v_profile.city_id AND s.active
  ORDER BY s.created_at
  LIMIT 2000;
END;
$$;

REVOKE ALL ON FUNCTION api.courier_shops() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.courier_shops() TO authenticated;

-- A courier standing at a shop (or the office) adds it. The same name within 40 m is the same shop.
-- At most 40 new shops per person a day, so a mistake cannot flood the map.
CREATE FUNCTION api.add_shop(
  p_name text,
  p_category text,
  p_lat double precision,
  p_lng double precision,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile app.profiles%ROWTYPE;
  v_name text := trim(coalesce(p_name, ''));
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_point extensions.geometry;
  v_existing app.shops%ROWTYPE;
  v_today int;
  v_id uuid;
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

  IF length(v_name) < 2 OR length(v_name) > 80 THEN
    RAISE EXCEPTION 'invalid_payload:name' USING ERRCODE = 'PT400';
  END IF;
  IF p_category IS NULL OR NOT app.is_shop_category(p_category) THEN
    RAISE EXCEPTION 'invalid_payload:category' USING ERRCODE = 'PT400';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 200 THEN
    RAISE EXCEPTION 'invalid_payload:note' USING ERRCODE = 'PT400';
  END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'invalid_payload:point' USING ERRCODE = 'PT400';
  END IF;

  v_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326);
  IF NOT EXISTS (
    SELECT 1 FROM app.cities c
    WHERE c.id = v_profile.city_id AND extensions.ST_Contains(c.bounds, v_point)
  ) THEN
    RAISE EXCEPTION 'guard_failed:outside_city' USING ERRCODE = 'PT422';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('add-shop:' || v_uid::text, 0));

  SELECT * INTO v_existing
  FROM app.shops s
  WHERE s.city_id = v_profile.city_id
    AND s.active
    AND lower(s.name) = lower(v_name)
    AND extensions.ST_DWithin(s.point::extensions.geography, v_point::extensions.geography, 40)
  LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('id', v_existing.id, 'created', false);
  END IF;

  SELECT count(*)::int INTO v_today
  FROM app.shops s
  WHERE s.added_by = v_uid AND s.created_at > now() - interval '24 hours';
  IF v_today >= 40 THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'PT429';
  END IF;

  INSERT INTO app.shops (city_id, name, category, point, note, added_by)
  VALUES (v_profile.city_id, v_name, p_category, v_point, v_note, v_uid)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id, 'created', true);
END;
$$;

REVOKE ALL ON FUNCTION api.add_shop(text, text, double precision, double precision, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.add_shop(text, text, double precision, double precision, text) TO authenticated;

-- The office takes a wrong or closed shop off the map.
CREATE FUNCTION api.set_shop_active(p_shop_id uuid, p_active boolean)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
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
  IF NOT FOUND OR v_profile.role <> 'admin' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;
  UPDATE app.shops s SET active = coalesce(p_active, false)
  WHERE s.id = p_shop_id AND s.city_id = v_profile.city_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  RETURN jsonb_build_object('id', p_shop_id, 'active', coalesce(p_active, false));
END;
$$;

REVOKE ALL ON FUNCTION api.set_shop_active(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.set_shop_active(uuid, boolean) TO authenticated;

-- 2. Profile photos ---------------------------------------------------------------------------------------

ALTER TABLE app.profiles
  ADD COLUMN avatar_path text
    CONSTRAINT profiles_avatar_path_valid CHECK (
      avatar_path IS NULL
      OR avatar_path ~ ('^avatars/' || id::text || '/[0-9a-f-]{36}\.(jpg|webp)$')
    ),
  -- The person removed their photo: show none, not even their Google picture.
  ADD COLUMN photo_hidden boolean NOT NULL DEFAULT false;

-- Private: the edge hands out short signed links. Small files only; the app sends 512 px squares.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', false, 1048576, ARRAY['image/jpeg', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- The person's own photo: the uploaded one, else the picture of the Google account they signed in with.
CREATE FUNCTION app.face_of(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'avatar_path', p.avatar_path,
    'picture_url', CASE
      WHEN NOT p.photo_hidden
       AND coalesce(u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture', '')
           ~ '^https://[a-z0-9.-]+\.googleusercontent\.com/'
      THEN coalesce(u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture')
    END
  )
  FROM app.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  WHERE p.id = p_user_id;
$$;

REVOKE ALL ON FUNCTION app.face_of(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.face_of(uuid) TO service_role;

-- After the app put the file in place: the profile points at it. Returns the old path so the edge removes it.
CREATE FUNCTION api.set_my_avatar(p_path text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_old text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  SELECT p.avatar_path INTO v_old FROM app.profiles p WHERE p.id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF p_path IS NOT NULL THEN
    IF p_path !~ ('^avatars/' || v_uid::text || '/[0-9a-f-]{36}\.(jpg|webp)$') THEN
      RAISE EXCEPTION 'invalid_payload:path' USING ERRCODE = 'PT400';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects so WHERE so.bucket_id = 'avatars' AND so.name = p_path) THEN
      RAISE EXCEPTION 'guard_failed:photo_not_uploaded' USING ERRCODE = 'PT422';
    END IF;
  END IF;

  -- Removing the photo hides the Google picture too; a new upload shows again.
  UPDATE app.profiles p SET avatar_path = p_path, photo_hidden = (p_path IS NULL) WHERE p.id = v_uid;
  RETURN jsonb_build_object(
    'avatar_path', p_path,
    'old_path', CASE WHEN v_old IS DISTINCT FROM p_path THEN v_old END
  );
END;
$$;

REVOKE ALL ON FUNCTION api.set_my_avatar(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.set_my_avatar(text) TO authenticated;

-- The person's own face, exactly as couriers see it: the uploaded photo, else the Google picture, else none.
CREATE FUNCTION api.my_face()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.face_of(auth.uid());
$$;

REVOKE ALL ON FUNCTION api.my_face() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.my_face() TO authenticated;

-- The app shows the person their own photo.
CREATE OR REPLACE VIEW api.me
WITH (security_invoker = true)
AS
SELECT
  p.role,
  p.name,
  p.city_id,
  p.phone,
  p.avatar_path
FROM app.profiles p
WHERE p.id = (SELECT auth.uid());

GRANT SELECT ON api.me TO authenticated;

-- 3. What the courier sees of the customer -----------------------------------------------------------------

-- The customer's first name and face, for the order the caller is offered or carries. Nothing for anyone else.
CREATE FUNCTION app.courier_customer_face(p_order_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.face_of(o.customer_id) || jsonb_build_object(
    'first_name', nullif(split_part(trim(cust.name), ' ', 1), '')
  )
  FROM app.orders o
  JOIN app.profiles cust ON cust.id = o.customer_id
  WHERE o.id = p_order_id
    AND o.courier_id = auth.uid()
    AND (o.state = 'offered' OR app.courier_can_see_customer(o.state));
$$;

REVOKE ALL ON FUNCTION app.courier_customer_face(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.courier_customer_face(uuid) TO authenticated, service_role;

-- Before accepting, the courier sees roughly where the request is: the door snapped to a ~150 m grid.
CREATE FUNCTION app.courier_offer_rough_point(p_order_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'lat', round((extensions.ST_Y(a.point) / 0.0015)::numeric) * 0.0015,
    'lng', round((extensions.ST_X(a.point) / 0.0015)::numeric) * 0.0015
  )
  FROM app.orders o
  JOIN app.addresses a ON a.id = o.address_id
  WHERE o.id = p_order_id
    AND o.courier_id = auth.uid()
    AND o.state = 'offered'
    AND a.point IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION app.courier_offer_rough_point(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.courier_offer_rough_point(uuid) TO authenticated, service_role;

CREATE OR REPLACE VIEW api.courier_current_offer
WITH (security_invoker = true)
AS
SELECT
  o.id,
  o.city_id,
  o.state,
  o.version,
  dof.id AS offer_id,
  dof.expires_at AS offer_expires_at,
  o.zone_id,
  z.name AS zone_name,
  app.courier_offer_street(o.id) AS address_street,
  o.request_text,
  o.purchase_place_text,
  o.budget_piastres,
  o.delivery_fee_piastres,
  o.payment_method,
  app.order_allowed_actions(
    o.id, o.state, o.customer_id, o.courier_id, o.city_id,
    o.needs_clarification, o.quoted_price_piastres, o.budget_piastres,
    o.approved_price_piastres, o.payment_method, o.payment_state
  ) AS allowed_actions,
  o.created_at,
  o.updated_at,
  app.courier_offer_rough_point(o.id) AS rough_point,
  o.purchase_point,
  app.courier_customer_face(o.id) AS customer_face
FROM app.orders o
JOIN app.dispatch_offers dof
  ON dof.order_id = o.id
 AND dof.courier_id = o.courier_id
 AND dof.status = 'pending'
JOIN app.zones z ON z.id = o.zone_id
WHERE o.courier_id = auth.uid()
  AND o.state = 'offered';

CREATE OR REPLACE VIEW api.courier_current_order
WITH (security_invoker = true)
AS
SELECT
  o.id,
  o.city_id,
  o.state,
  o.version,
  o.customer_id,
  cust.name AS customer_name,
  cust.phone AS customer_phone,
  o.zone_id,
  z.name AS zone_name,
  a.street AS address_street,
  a.landmark AS address_landmark,
  a.point AS address_point,
  o.request_text,
  o.purchase_place_text,
  o.purchase_point,
  o.budget_piastres,
  o.delivery_fee_piastres,
  o.quoted_price_piastres,
  o.approved_price_piastres,
  o.payment_method,
  o.payment_state,
  o.amount_due_piastres,
  o.collected_piastres,
  app.order_allowed_actions(
    o.id, o.state, o.customer_id, o.courier_id, o.city_id,
    o.needs_clarification, o.quoted_price_piastres, o.budget_piastres,
    o.approved_price_piastres, o.payment_method, o.payment_state
  ) AS allowed_actions,
  o.created_at,
  o.updated_at,
  app.courier_customer_face(o.id) AS customer_face
FROM app.orders o
JOIN app.zones z ON z.id = o.zone_id
JOIN app.addresses a ON a.id = o.address_id
JOIN app.profiles cust ON cust.id = o.customer_id
WHERE o.courier_id = auth.uid()
  AND app.courier_can_see_customer(o.state);

-- 4. What the edge reads to suggest shops --------------------------------------------------------------------

-- For the courier offered the order or carrying it: the request, the named place and the spots that matter.
-- The customer's spot is the rough one until the courier may see the door.
CREATE FUNCTION api.courier_order_brief(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order app.orders%ROWTYPE;
  v_point extensions.geometry;
  v_near jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:order_id' USING ERRCODE = 'PT400';
  END IF;

  SELECT * INTO v_order FROM app.orders o WHERE o.id = p_order_id;
  IF NOT FOUND
     OR v_order.courier_id IS DISTINCT FROM v_uid
     OR NOT (v_order.state = 'offered' OR app.courier_can_see_customer(v_order.state)) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  IF v_order.state = 'offered' THEN
    v_near := app.courier_offer_rough_point(v_order.id);
  ELSE
    SELECT a.point INTO v_point FROM app.addresses a WHERE a.id = v_order.address_id;
    IF v_point IS NOT NULL THEN
      v_near := jsonb_build_object('lat', extensions.ST_Y(v_point), 'lng', extensions.ST_X(v_point));
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'state', v_order.state,
    'request_text', v_order.request_text,
    'purchase_place_text', v_order.purchase_place_text,
    'purchase_point', CASE WHEN v_order.purchase_point IS NOT NULL THEN jsonb_build_object(
      'lat', extensions.ST_Y(v_order.purchase_point), 'lng', extensions.ST_X(v_order.purchase_point)) END,
    'customer_point', v_near,
    'updated_at', v_order.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION api.courier_order_brief(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.courier_order_brief(uuid) TO authenticated;
