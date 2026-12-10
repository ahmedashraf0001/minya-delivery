-- Module 3: orders, order_attachments, order_events, order_transitions, idempotency_keys.

-- Single-source immutable state classifiers used by indexes, RLS policies, views, and commands.
CREATE FUNCTION app.is_active_order_state(p_state text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT p_state IN (
    'offered', 'accepted', 'at_source', 'price_pending',
    'purchased', 'on_the_way', 'arrived'
  );
$$;

REVOKE ALL ON FUNCTION app.is_active_order_state(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.is_active_order_state(text) TO authenticated, service_role;

CREATE FUNCTION app.courier_can_see_customer(p_state text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT p_state IN (
    'accepted', 'at_source', 'price_pending',
    'purchased', 'on_the_way', 'arrived'
  );
$$;

REVOKE ALL ON FUNCTION app.courier_can_see_customer(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.courier_can_see_customer(text) TO authenticated, service_role;

CREATE FUNCTION app.is_valid_attachment_path(p_order_id uuid, p_path text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT p_order_id IS NOT NULL
    AND p_path IS NOT NULL
    AND length(p_path) <= 300
    AND p_path = trim(p_path)
    AND left(p_path, length('orders/' || p_order_id::text || '/')) = 'orders/' || p_order_id::text || '/'
    AND length(p_path) > length('orders/' || p_order_id::text || '/')
    AND position('..' IN p_path) = 0;
$$;

REVOKE ALL ON FUNCTION app.is_valid_attachment_path(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE TABLE app.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  state text NOT NULL
    CONSTRAINT orders_state_valid CHECK (
      state IN (
        'submitted', 'in_review', 'approved', 'offered', 'accepted',
        'at_source', 'price_pending', 'purchased', 'on_the_way', 'arrived',
        'delivered', 'cancelled', 'unavailable', 'refused', 'failed'
      )
    ),
  version int NOT NULL DEFAULT 1
    CONSTRAINT orders_version_positive CHECK (version >= 1),
  customer_id uuid NOT NULL REFERENCES app.profiles(id),
  courier_id uuid REFERENCES app.couriers(id),
  address_id uuid NOT NULL REFERENCES app.addresses(id),
  zone_id uuid NOT NULL REFERENCES app.zones(id),
  request_text text NOT NULL
    CONSTRAINT orders_request_text_non_empty CHECK (length(trim(request_text)) > 0)
    CONSTRAINT orders_request_text_length CHECK (length(request_text) <= 1000),
  purchase_place_text text
    CONSTRAINT orders_purchase_place_text_length CHECK (purchase_place_text IS NULL OR length(purchase_place_text) <= 300),
  purchase_point extensions.geometry(Point, 4326),
  budget_piastres bigint NOT NULL
    CONSTRAINT orders_budget_non_negative CHECK (budget_piastres >= 0),
  delivery_fee_piastres bigint NOT NULL
    CONSTRAINT orders_delivery_fee_non_negative CHECK (delivery_fee_piastres >= 0),
  quoted_price_piastres bigint
    CONSTRAINT orders_quoted_price_non_negative CHECK (quoted_price_piastres IS NULL OR quoted_price_piastres >= 0),
  approved_price_piastres bigint
    CONSTRAINT orders_approved_price_non_negative CHECK (approved_price_piastres IS NULL OR approved_price_piastres >= 0),
  payment_method text NOT NULL
    CONSTRAINT orders_payment_method_valid CHECK (payment_method IN ('cash', 'vodafone_cash', 'instapay')),
  payment_state text NOT NULL DEFAULT 'unpaid'
    CONSTRAINT orders_payment_state_valid CHECK (
      payment_state IN (
        'unpaid', 'awaiting_confirmation', 'confirmed',
        'rejected', 'expired', 'partially_refunded', 'refunded'
      )
    ),
  needs_clarification boolean NOT NULL DEFAULT false,
  question text
    CONSTRAINT orders_question_length CHECK (question IS NULL OR length(question) <= 500),
  answer text
    CONSTRAINT orders_answer_length CHECK (answer IS NULL OR length(answer) <= 500),
  amount_due_piastres bigint
    CONSTRAINT orders_amount_due_non_negative CHECK (amount_due_piastres IS NULL OR amount_due_piastres >= 0),
  collected_piastres bigint
    CONSTRAINT orders_collected_non_negative CHECK (collected_piastres IS NULL OR collected_piastres >= 0),
  settings_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_orders_city_id ON app.orders (city_id);
CREATE INDEX ix_orders_customer_id ON app.orders (customer_id);
CREATE INDEX ix_orders_courier_id ON app.orders (courier_id);
CREATE INDEX ix_orders_address_id ON app.orders (address_id);
CREATE INDEX ix_orders_zone_id ON app.orders (zone_id);
CREATE INDEX ix_orders_state ON app.orders (state);
CREATE INDEX ix_orders_city_state_created ON app.orders (city_id, state, created_at);

-- Enforce at most one active (or offered) order per courier at the database level.
CREATE UNIQUE INDEX ux_orders_one_active_per_courier
  ON app.orders (courier_id)
  WHERE courier_id IS NOT NULL
    AND app.is_active_order_state(state);

CREATE TABLE app.order_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  order_id uuid NOT NULL REFERENCES app.orders(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES app.profiles(id),
  storage_path text NOT NULL
    CONSTRAINT order_attachments_path_non_empty CHECK (length(trim(storage_path)) > 0)
    CONSTRAINT order_attachments_path_valid CHECK (app.is_valid_attachment_path(order_id, storage_path)),
  kind text NOT NULL
    CONSTRAINT order_attachments_kind_valid CHECK (kind IN ('request', 'price', 'receipt')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_order_attachments_city_id ON app.order_attachments (city_id);
CREATE INDEX ix_order_attachments_uploaded_by ON app.order_attachments (uploaded_by);
CREATE INDEX ix_order_attachments_order_kind ON app.order_attachments (order_id, kind);

CREATE TABLE app.order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  order_id uuid NOT NULL REFERENCES app.orders(id) ON DELETE CASCADE,
  version int NOT NULL
    CONSTRAINT order_events_version_positive CHECK (version >= 1),
  action text NOT NULL,
  from_state text NOT NULL,
  to_state text NOT NULL,
  actor_id uuid REFERENCES app.profiles(id),
  actor_role text NOT NULL
    CONSTRAINT order_events_actor_role_valid CHECK (
      actor_role IN ('customer', 'admin', 'partner_manager', 'courier', 'system')
    ),
  reason text
    CONSTRAINT order_events_reason_length CHECK (reason IS NULL OR length(reason) <= 500),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ux_order_events_order_version UNIQUE (order_id, version)
);

CREATE INDEX ix_order_events_city_id ON app.order_events (city_id);
CREATE INDEX ix_order_events_actor_id ON app.order_events (actor_id);

-- Single source of truth for order state transitions and state-keeping actions.
-- Populated directly from docs/ORDER_STATES.md (43 expanded rows).
CREATE TABLE app.order_transitions (
  from_state text NOT NULL,
  action text NOT NULL,
  to_state text NOT NULL,
  actor_role text NOT NULL
    CONSTRAINT order_transitions_actor_role_valid CHECK (
      actor_role IN ('customer', 'admin', 'courier', 'system')
    ),
  reason_required boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_state, action, actor_role)
);

CREATE INDEX ix_order_transitions_from_role ON app.order_transitions (from_state, actor_role);

INSERT INTO app.order_transitions (from_state, action, to_state, actor_role, reason_required) VALUES
  -- Transitions (39 rows after splitting combined From / Actor cells in docs/ORDER_STATES.md)
  ('new',           'create_order',       'submitted',     'customer', false),
  ('new',           'create_order',       'submitted',     'admin',    false),
  ('submitted',     'start_review',       'in_review',     'admin',    false),
  ('in_review',     'approve',            'approved',      'admin',    false),
  ('in_review',     'mark_unavailable',   'unavailable',   'admin',    true),
  ('approved',      'offer',              'offered',       'admin',    false),
  ('offered',       'accept_offer',       'accepted',      'courier',  false),
  ('offered',       'decline_offer',      'approved',      'courier',  false),
  ('offered',       'expire_offer',       'approved',      'system',   false),
  ('accepted',      'arrive_at_source',   'at_source',     'courier',  false),
  ('accepted',      'reassign',           'approved',      'admin',    true),
  ('at_source',     'reassign',           'approved',      'admin',    true),
  ('at_source',     'enter_price',        'price_pending', 'courier',  false),
  ('price_pending', 'mark_purchased',     'purchased',     'courier',  false),
  ('at_source',     'mark_unavailable',   'unavailable',   'admin',    true),
  ('price_pending', 'mark_unavailable',   'unavailable',   'admin',    true),
  ('purchased',     'start_delivery',     'on_the_way',    'courier',  false),
  ('on_the_way',    'arrive_at_customer', 'arrived',       'courier',  false),
  ('arrived',       'mark_delivered',     'delivered',     'courier',  false),
  ('arrived',       'mark_refused',       'refused',       'admin',    true),
  ('on_the_way',    'mark_failed',        'failed',        'admin',    true),
  ('arrived',       'mark_failed',        'failed',        'admin',    true),
  -- Cancel before purchased: customer & admin, no reason required (14 rows)
  ('submitted',     'cancel',             'cancelled',     'customer', false),
  ('in_review',     'cancel',             'cancelled',     'customer', false),
  ('approved',      'cancel',             'cancelled',     'customer', false),
  ('offered',       'cancel',             'cancelled',     'customer', false),
  ('accepted',      'cancel',             'cancelled',     'customer', false),
  ('at_source',     'cancel',             'cancelled',     'customer', false),
  ('price_pending', 'cancel',             'cancelled',     'customer', false),
  ('submitted',     'cancel',             'cancelled',     'admin',    false),
  ('in_review',     'cancel',             'cancelled',     'admin',    false),
  ('approved',      'cancel',             'cancelled',     'admin',    false),
  ('offered',       'cancel',             'cancelled',     'admin',    false),
  ('accepted',      'cancel',             'cancelled',     'admin',    false),
  ('at_source',     'cancel',             'cancelled',     'admin',    false),
  ('price_pending', 'cancel',             'cancelled',     'admin',    false),
  -- Cancel at/after purchased: admin only, reason required (3 rows)
  ('purchased',     'cancel',             'cancelled',     'admin',    true),
  ('on_the_way',    'cancel',             'cancelled',     'admin',    true),
  ('arrived',       'cancel',             'cancelled',     'admin',    true),
  -- Actions that keep the state (4 rows)
  ('in_review',     'ask_clarification',    'in_review',     'admin',    false),
  ('in_review',     'answer_clarification', 'in_review',     'customer', false),
  ('price_pending', 'enter_price',          'price_pending', 'courier',  false),
  ('price_pending', 'approve_price',        'price_pending', 'customer', false);

-- Idempotency keys scoped to (user_id, key)
CREATE TABLE app.idempotency_keys (
  user_id uuid NOT NULL REFERENCES app.profiles(id),
  key uuid NOT NULL,
  action text NOT NULL,
  order_id uuid REFERENCES app.orders(id) ON DELETE CASCADE,
  request_hash text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE INDEX ix_idempotency_keys_order_id ON app.idempotency_keys (order_id);

-- RLS on orders
ALTER TABLE app.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.orders FORCE ROW LEVEL SECURITY;

CREATE POLICY orders_select_customer
  ON app.orders
  FOR SELECT
  TO authenticated
  USING (customer_id = (SELECT auth.uid()));

CREATE POLICY orders_select_courier
  ON app.orders
  FOR SELECT
  TO authenticated
  USING (
    courier_id = (SELECT auth.uid())
    AND app.is_active_order_state(state)
  );

CREATE POLICY orders_select_admin
  ON app.orders
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id())
  );

-- Cross-table visibility policies on profiles and addresses tied to active orders.
-- No recursion: app.orders policies rely only on auth.uid() and SECURITY DEFINER role/city helpers.
CREATE POLICY profiles_select_customer_active_courier
  ON app.profiles
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM app.orders o
      WHERE o.customer_id = (SELECT auth.uid())
        AND o.courier_id = profiles.id
        AND app.courier_can_see_customer(o.state)
    )
  );

CREATE POLICY profiles_select_courier_active_customer
  ON app.profiles
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM app.orders o
      WHERE o.courier_id = (SELECT auth.uid())
        AND o.customer_id = profiles.id
        AND app.courier_can_see_customer(o.state)
    )
  );

CREATE POLICY addresses_select_courier_active
  ON app.addresses
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM app.orders o
      WHERE o.courier_id = (SELECT auth.uid())
        AND o.address_id = addresses.id
        AND app.courier_can_see_customer(o.state)
    )
  );

-- RLS on order_attachments
ALTER TABLE app.order_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.order_attachments FORCE ROW LEVEL SECURITY;

CREATE POLICY order_attachments_select_customer
  ON app.order_attachments
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM app.orders o
      WHERE o.id = order_attachments.order_id
        AND o.customer_id = (SELECT auth.uid())
    )
  );

CREATE POLICY order_attachments_select_courier
  ON app.order_attachments
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM app.orders o
      WHERE o.id = order_attachments.order_id
        AND o.courier_id = (SELECT auth.uid())
        AND app.courier_can_see_customer(o.state)
    )
  );

CREATE POLICY order_attachments_select_admin
  ON app.order_attachments
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id())
  );

-- RLS on order_events
ALTER TABLE app.order_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.order_events FORCE ROW LEVEL SECURITY;

CREATE POLICY order_events_select_customer
  ON app.order_events
  FOR SELECT
  TO authenticated
  USING (
    order_events.action NOT IN ('offer', 'decline_offer', 'expire_offer')
    AND EXISTS (
      SELECT 1
      FROM app.orders o
      WHERE o.id = order_events.order_id
        AND o.customer_id = (SELECT auth.uid())
    )
  );

CREATE POLICY order_events_select_courier
  ON app.order_events
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM app.orders o
      WHERE o.id = order_events.order_id
        AND o.courier_id = (SELECT auth.uid())
        AND app.courier_can_see_customer(o.state)
    )
  );

CREATE POLICY order_events_select_admin
  ON app.order_events
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id())
  );

-- RLS on order_transitions (read-only reference data for authenticated)
ALTER TABLE app.order_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.order_transitions FORCE ROW LEVEL SECURITY;

CREATE POLICY order_transitions_select_authenticated
  ON app.order_transitions
  FOR SELECT
  TO authenticated
  USING (true);

-- RLS on idempotency_keys (internal only, no authenticated/anon policies)
ALTER TABLE app.idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.idempotency_keys FORCE ROW LEVEL SECURITY;

GRANT SELECT ON app.orders, app.order_attachments, app.order_events, app.order_transitions TO authenticated;
GRANT ALL ON app.orders, app.order_attachments, app.order_events, app.order_transitions, app.idempotency_keys TO service_role;
