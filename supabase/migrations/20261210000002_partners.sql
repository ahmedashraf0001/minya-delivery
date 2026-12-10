-- Module 2: partners, couriers, shifts, zones, addresses, settings.

CREATE TABLE app.partners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  name text NOT NULL CONSTRAINT partners_name_non_empty CHECK (length(trim(name)) > 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_partners_city_id ON app.partners (city_id);

CREATE TABLE app.partner_managers (
  partner_id uuid NOT NULL REFERENCES app.partners(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES app.profiles(id) ON DELETE CASCADE,
  city_id uuid NOT NULL REFERENCES app.cities(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (partner_id, profile_id)
);

CREATE INDEX ix_partner_managers_profile_id ON app.partner_managers (profile_id);
CREATE INDEX ix_partner_managers_city_id ON app.partner_managers (city_id);

CREATE TABLE app.couriers (
  id uuid PRIMARY KEY REFERENCES app.profiles(id) ON DELETE CASCADE,
  city_id uuid NOT NULL REFERENCES app.cities(id),
  partner_id uuid NOT NULL REFERENCES app.partners(id),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_couriers_city_id ON app.couriers (city_id);
CREATE INDEX ix_couriers_partner_id ON app.couriers (partner_id);
CREATE INDEX ix_couriers_active ON app.couriers (active);

CREATE TABLE app.shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  courier_id uuid NOT NULL REFERENCES app.couriers(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shifts_ended_after_started CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE INDEX ix_shifts_city_id ON app.shifts (city_id);
CREATE INDEX ix_shifts_courier_id ON app.shifts (courier_id);
CREATE UNIQUE INDEX ux_shifts_one_open_per_courier
  ON app.shifts (courier_id)
  WHERE ended_at IS NULL;

CREATE TABLE app.zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  name text NOT NULL CONSTRAINT zones_name_non_empty CHECK (length(trim(name)) > 0),
  geom extensions.geometry(Polygon, 4326) NOT NULL,
  delivery_fee_piastres bigint NOT NULL
    CONSTRAINT zones_delivery_fee_non_negative CHECK (delivery_fee_piastres >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_zones_city_id ON app.zones (city_id);
CREATE INDEX ix_zones_active ON app.zones (active);
CREATE INDEX ix_zones_geom ON app.zones USING gist (geom);

CREATE TABLE app.addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  customer_id uuid NOT NULL REFERENCES app.profiles(id),
  point extensions.geometry(Point, 4326) NOT NULL,
  street text NOT NULL
    CONSTRAINT addresses_street_non_empty CHECK (length(trim(street)) > 0)
    CONSTRAINT addresses_street_length CHECK (length(street) <= 300),
  landmark text
    CONSTRAINT addresses_landmark_length CHECK (landmark IS NULL OR length(landmark) <= 300),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_addresses_city_id ON app.addresses (city_id);
CREATE INDEX ix_addresses_customer_id ON app.addresses (customer_id);
CREATE INDEX ix_addresses_point ON app.addresses USING gist (point);

-- One typed settings row per city. No hardcoded business numbers in migrations.
CREATE TABLE app.settings (
  city_id uuid PRIMARY KEY REFERENCES app.cities(id),
  max_order_piastres bigint NOT NULL
    CONSTRAINT settings_max_order_positive CHECK (max_order_piastres > 0),
  first_order_max_piastres bigint NOT NULL
    CONSTRAINT settings_first_order_max_positive CHECK (first_order_max_piastres > 0),
  offer_timeout_seconds int NOT NULL
    CONSTRAINT settings_offer_timeout_positive CHECK (offer_timeout_seconds > 0),
  enabled_payment_methods text[] NOT NULL
    CONSTRAINT settings_payment_methods_valid CHECK (
      cardinality(enabled_payment_methods) > 0
      AND enabled_payment_methods <@ ARRAY['cash', 'vodafone_cash', 'instapay']::text[]
    ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settings_first_order_lte_max CHECK (first_order_max_piastres <= max_order_piastres)
);

-- Non-recursive partner-manager helpers
CREATE FUNCTION app.is_partner_manager_of(p_partner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.partner_managers pm
    WHERE pm.profile_id = auth.uid()
      AND pm.partner_id = p_partner_id
  );
$$;

REVOKE ALL ON FUNCTION app.is_partner_manager_of(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.is_partner_manager_of(uuid) TO authenticated, service_role;

CREATE FUNCTION app.is_courier_of_managed_partner(p_courier_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.couriers c
    JOIN app.partner_managers pm ON pm.partner_id = c.partner_id
    WHERE c.id = p_courier_id
      AND pm.profile_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION app.is_courier_of_managed_partner(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.is_courier_of_managed_partner(uuid) TO authenticated, service_role;

-- Partner manager can read profiles of couriers belonging to their partner(s)
CREATE POLICY profiles_select_partner_manager
  ON app.profiles
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'partner_manager'
    AND app.is_courier_of_managed_partner(id)
  );

-- RLS on partners
ALTER TABLE app.partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.partners FORCE ROW LEVEL SECURITY;

CREATE POLICY partners_select_admin
  ON app.partners
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id())
  );

CREATE POLICY partners_select_manager
  ON app.partners
  FOR SELECT
  TO authenticated
  USING (app.is_partner_manager_of(id));

CREATE POLICY partners_select_courier
  ON app.partners
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM app.couriers c
      WHERE c.id = (SELECT auth.uid())
        AND c.partner_id = partners.id
    )
  );

-- RLS on partner_managers
ALTER TABLE app.partner_managers ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.partner_managers FORCE ROW LEVEL SECURITY;

CREATE POLICY partner_managers_select_self
  ON app.partner_managers
  FOR SELECT
  TO authenticated
  USING (profile_id = (SELECT auth.uid()));

CREATE POLICY partner_managers_select_admin
  ON app.partner_managers
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id())
  );

-- RLS on couriers
ALTER TABLE app.couriers ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.couriers FORCE ROW LEVEL SECURITY;

CREATE POLICY couriers_select_self
  ON app.couriers
  FOR SELECT
  TO authenticated
  USING (id = (SELECT auth.uid()));

CREATE POLICY couriers_select_admin
  ON app.couriers
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id())
  );

CREATE POLICY couriers_select_partner_manager
  ON app.couriers
  FOR SELECT
  TO authenticated
  USING (app.is_partner_manager_of(partner_id));

-- RLS on shifts
ALTER TABLE app.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.shifts FORCE ROW LEVEL SECURITY;

CREATE POLICY shifts_select_self
  ON app.shifts
  FOR SELECT
  TO authenticated
  USING (courier_id = (SELECT auth.uid()));

CREATE POLICY shifts_select_admin
  ON app.shifts
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id())
  );

CREATE POLICY shifts_select_partner_manager
  ON app.shifts
  FOR SELECT
  TO authenticated
  USING (app.is_courier_of_managed_partner(courier_id));

-- RLS on zones
ALTER TABLE app.zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.zones FORCE ROW LEVEL SECURITY;

CREATE POLICY zones_select_authenticated
  ON app.zones
  FOR SELECT
  TO authenticated
  USING (active = true OR app.current_user_role() = 'admin');

-- RLS on addresses (courier policy added in orders migration once app.orders exists)
ALTER TABLE app.addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.addresses FORCE ROW LEVEL SECURITY;

CREATE POLICY addresses_select_customer
  ON app.addresses
  FOR SELECT
  TO authenticated
  USING (customer_id = (SELECT auth.uid()));

CREATE POLICY addresses_select_admin
  ON app.addresses
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id())
  );

-- RLS on settings
ALTER TABLE app.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.settings FORCE ROW LEVEL SECURITY;

CREATE POLICY settings_select_admin
  ON app.settings
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id())
  );

-- Read-only SELECT grants for authenticated (writes go only through api commands)
GRANT SELECT ON app.partners, app.partner_managers, app.couriers, app.shifts, app.zones, app.addresses, app.settings TO authenticated;
GRANT ALL ON app.partners, app.partner_managers, app.couriers, app.shifts, app.zones, app.addresses, app.settings TO service_role;

-- Command: api.create_address
CREATE FUNCTION api.create_address(
  p_city_id uuid,
  p_lng double precision,
  p_lat double precision,
  p_street text,
  p_landmark text DEFAULT NULL,
  p_customer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
  v_target_customer_id uuid;
  v_addr app.addresses%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT * INTO v_profile FROM app.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF v_profile.role = 'customer' THEN
    IF p_customer_id IS NOT NULL AND p_customer_id <> v_uid THEN
      RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
    END IF;
    v_target_customer_id := v_uid;
  ELSIF v_profile.role = 'admin' THEN
    IF p_customer_id IS NULL THEN
      RAISE EXCEPTION 'invalid_payload:customer_id' USING ERRCODE = 'PT400';
    END IF;
    IF v_profile.city_id IS NOT NULL AND v_profile.city_id <> p_city_id THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM app.profiles WHERE id = p_customer_id AND role = 'customer') THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
    END IF;
    v_target_customer_id := p_customer_id;
  ELSE
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  IF p_city_id IS NULL OR NOT EXISTS (SELECT 1 FROM app.cities WHERE id = p_city_id AND active = true) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  IF p_street IS NULL OR length(trim(p_street)) = 0 OR length(p_street) > 300 THEN
    RAISE EXCEPTION 'invalid_payload:street' USING ERRCODE = 'PT400';
  END IF;

  IF p_landmark IS NOT NULL AND length(p_landmark) > 300 THEN
    RAISE EXCEPTION 'invalid_payload:landmark' USING ERRCODE = 'PT400';
  END IF;

  IF p_lng IS NULL OR p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'invalid_payload:lng' USING ERRCODE = 'PT400';
  END IF;

  IF p_lat IS NULL OR p_lat < -90 OR p_lat > 90 THEN
    RAISE EXCEPTION 'invalid_payload:lat' USING ERRCODE = 'PT400';
  END IF;

  INSERT INTO app.addresses (city_id, customer_id, point, street, landmark)
  VALUES (
    p_city_id,
    v_target_customer_id,
    extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326),
    trim(p_street),
    NULLIF(trim(COALESCE(p_landmark, '')), '')
  )
  RETURNING * INTO v_addr;

  RETURN jsonb_build_object(
    'id', v_addr.id,
    'city_id', v_addr.city_id,
    'customer_id', v_addr.customer_id,
    'street', v_addr.street,
    'landmark', v_addr.landmark,
    'created_at', v_addr.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION api.create_address(uuid, double precision, double precision, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.create_address(uuid, double precision, double precision, text, text, uuid) TO authenticated;
