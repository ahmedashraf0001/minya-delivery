-- Local development seed ONLY.
-- Clearly fake test city box, zone, settings, partners, users, couriers, and addresses.
-- Deterministic UUIDs make local tests and scripts reproducible.

DO $$
DECLARE
  v_city_id        uuid := '10000000-0000-4000-8000-000000000001';
  v_zone_active_id uuid := '10000000-0000-4000-8000-000000000011';
  v_zone_inact_id  uuid := '10000000-0000-4000-8000-000000000012';

  v_partner1_id    uuid := '20000000-0000-4000-8000-000000000001';
  v_partner2_id    uuid := '20000000-0000-4000-8000-000000000002';

  v_admin1_id      uuid := '30000000-0000-4000-8000-000000000001';
  v_admin2_id      uuid := '30000000-0000-4000-8000-000000000002';
  v_customer1_id   uuid := '30000000-0000-4000-8000-000000000011';
  v_customer2_id   uuid := '30000000-0000-4000-8000-000000000012';
  v_customer_unv   uuid := '30000000-0000-4000-8000-000000000013';
  v_courier1_id    uuid := '30000000-0000-4000-8000-000000000021';
  v_courier2_id    uuid := '30000000-0000-4000-8000-000000000022';
  v_courier_inact  uuid := '30000000-0000-4000-8000-000000000023';
  v_pm1_id         uuid := '30000000-0000-4000-8000-000000000031';
  v_pm2_id         uuid := '30000000-0000-4000-8000-000000000032';

  v_addr1_in_id    uuid := '40000000-0000-4000-8000-000000000001';
  v_addr1_out_id   uuid := '40000000-0000-4000-8000-000000000002';
  v_addr2_in_id    uuid := '40000000-0000-4000-8000-000000000003';
BEGIN
  -- 1. Clearly fake city bounding box around (31.30..31.40, 30.48..30.56)
  INSERT INTO app.cities (id, name, slug, bounds, active)
  VALUES (
    v_city_id,
    'Dev City Box',
    'dev-city',
    extensions.ST_SetSRID(
      extensions.ST_MakePolygon(
        extensions.ST_GeomFromText('LINESTRING(31.30 30.48, 31.40 30.48, 31.40 30.56, 31.30 30.56, 31.30 30.48)')
      ),
      4326
    ),
    true
  );

  -- 2. City settings (all business numbers live in seed/runtime config, never migrations)
  INSERT INTO app.settings (
    city_id,
    max_order_piastres,
    first_order_max_piastres,
    offer_timeout_seconds,
    enabled_payment_methods
  )
  VALUES (
    v_city_id,
    50000,                           -- 500.00 EGP dev cap
    20000,                           -- 200.00 EGP dev first-order cap
    45,                              -- 45s offer timeout
    ARRAY['cash']::text[]            -- cash only until phase 4 prepaid flows
  );

  -- 3. Zones: one active inner box, one inactive box
  INSERT INTO app.zones (id, city_id, name, geom, delivery_fee_piastres, active)
  VALUES
    (
      v_zone_active_id,
      v_city_id,
      'Dev Central Zone',
      extensions.ST_SetSRID(
        extensions.ST_MakePolygon(
          extensions.ST_GeomFromText('LINESTRING(31.32 30.50, 31.36 30.50, 31.36 30.54, 31.32 30.54, 31.32 30.50)')
        ),
        4326
      ),
      1500,
      true
    ),
    (
      v_zone_inact_id,
      v_city_id,
      'Dev Inactive Zone',
      extensions.ST_SetSRID(
        extensions.ST_MakePolygon(
          extensions.ST_GeomFromText('LINESTRING(31.36 30.50, 31.39 30.50, 31.39 30.54, 31.36 30.54, 31.36 30.50)')
        ),
        4326
      ),
      2000,
      false
    );

  -- 4. Fake auth users (trigger automatically creates app.profiles with role = 'customer' and canonical +20... phone).
  -- Token columns use '' instead of NULL so GoTrue scans seeded rows cleanly without runtime repair.
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, phone, phone_confirmed_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  VALUES
    (v_admin1_id,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin1@dev.local',     '201000000001', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"Dev Admin 1"}',      now(), now()),
    (v_admin2_id,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin2@dev.local',     '201000000002', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"Dev Admin 2"}',      now(), now()),
    (v_customer1_id,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'customer1@dev.local',  '201000000011', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"Dev Customer 1"}',   now(), now()),
    (v_customer2_id,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'customer2@dev.local',  '201000000012', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"Dev Customer 2"}',   now(), now()),
    (v_customer_unv,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'unverified@dev.local', '201000000013', NULL,  '', '', '', '', '', '', '', '', '{}', '{"name":"Dev Unverified"}',   now(), now()),
    (v_courier1_id,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'courier1@dev.local',   '201000000021', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"Dev Courier 1"}',    now(), now()),
    (v_courier2_id,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'courier2@dev.local',   '201000000022', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"Dev Courier 2"}',    now(), now()),
    (v_courier_inact, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'courier3@dev.local',   '201000000023', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"Dev Courier Inact"}',now(), now()),
    (v_pm1_id,        '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pm1@dev.local',        '201000000031', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"Dev Partner Mgr 1"}',now(), now()),
    (v_pm2_id,        '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pm2@dev.local',        '201000000032', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"Dev Partner Mgr 2"}',now(), now());

  -- Assign city and non-customer roles in local dev seed (never via api functions)
  UPDATE app.profiles SET city_id = v_city_id;
  UPDATE app.profiles SET role = 'admin'           WHERE id IN (v_admin1_id, v_admin2_id);
  UPDATE app.profiles SET role = 'courier'         WHERE id IN (v_courier1_id, v_courier2_id, v_courier_inact);
  UPDATE app.profiles SET role = 'partner_manager' WHERE id IN (v_pm1_id, v_pm2_id);

  -- 5. Partners, managers, couriers
  INSERT INTO app.partners (id, city_id, name, active)
  VALUES
    (v_partner1_id, v_city_id, 'Dev Partner Alpha', true),
    (v_partner2_id, v_city_id, 'Dev Partner Beta',  true);

  INSERT INTO app.partner_managers (partner_id, profile_id, city_id)
  VALUES
    (v_partner1_id, v_pm1_id, v_city_id),
    (v_partner2_id, v_pm2_id, v_city_id);

  INSERT INTO app.couriers (id, city_id, partner_id, active)
  VALUES
    (v_courier1_id,   v_city_id, v_partner1_id, true),
    (v_courier2_id,   v_city_id, v_partner2_id, true),
    (v_courier_inact, v_city_id, v_partner1_id, false);

  -- 6. Addresses (inside active zone and outside active zone)
  INSERT INTO app.addresses (id, city_id, customer_id, point, street, landmark)
  VALUES
    (
      v_addr1_in_id, v_city_id, v_customer1_id,
      extensions.ST_SetSRID(extensions.ST_MakePoint(31.34, 30.52), 4326),
      'Dev Main St 10', 'Near Dev Square'
    ),
    (
      v_addr1_out_id, v_city_id, v_customer1_id,
      extensions.ST_SetSRID(extensions.ST_MakePoint(31.38, 30.52), 4326),
      'Dev Outside Rd 99', 'Outside Active Zone'
    ),
    (
      v_addr2_in_id, v_city_id, v_customer2_id,
      extensions.ST_SetSRID(extensions.ST_MakePoint(31.33, 30.51), 4326),
      'Dev Side St 22', 'Beside Dev Park'
    );
END $$;
