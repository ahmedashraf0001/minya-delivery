-- 1. Testers: accounts the office marks so they can order outside opening hours (testing at night).
--    Set by hand: UPDATE app.profiles SET tester = true WHERE id = '...';
-- 2. The notifications inbox: what was pushed to a person, kept so the app can list it.

ALTER TABLE app.profiles ADD COLUMN tester boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION app.orders_require_open()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT (SELECT h.open_now FROM app.city_hours(NEW.city_id) h)
     AND NOT EXISTS (SELECT 1 FROM app.profiles p WHERE p.id = NEW.customer_id AND p.tester) THEN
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

CREATE TABLE app.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app.profiles(id) ON DELETE CASCADE,
  order_id uuid REFERENCES app.orders(id) ON DELETE CASCADE,
  -- The outbox event it came from: one row per person per event, so a retried relay adds nothing.
  event_id uuid NOT NULL,
  action text NOT NULL CONSTRAINT notifications_action_len CHECK (char_length(action) BETWEEN 1 AND 40),
  title text NOT NULL CONSTRAINT notifications_title_len CHECK (char_length(title) BETWEEN 1 AND 120),
  body text NOT NULL CONSTRAINT notifications_body_len CHECK (char_length(body) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  CONSTRAINT notifications_once UNIQUE (user_id, event_id)
);

CREATE INDEX ix_notifications_user_created ON app.notifications (user_id, created_at DESC);
CREATE INDEX ix_notifications_order ON app.notifications (order_id);
ALTER TABLE app.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.notifications FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.notifications FROM PUBLIC, anon, authenticated;

-- The relay (service role) records what it pushes. p_rows: [{user_id, order_id, event_id, action, title, body}].
CREATE FUNCTION api.record_notifications(p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 50 THEN
    RAISE EXCEPTION 'validation_failed:rows' USING ERRCODE = 'PT400';
  END IF;
  INSERT INTO app.notifications (user_id, order_id, event_id, action, title, body)
  SELECT (r->>'user_id')::uuid, NULLIF(r->>'order_id', '')::uuid, (r->>'event_id')::uuid, r->>'action', r->>'title', r->>'body'
  FROM jsonb_array_elements(p_rows) r
  WHERE EXISTS (SELECT 1 FROM app.profiles p WHERE p.id = (r->>'user_id')::uuid)
  ON CONFLICT ON CONSTRAINT notifications_once DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION api.record_notifications(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.record_notifications(jsonb) TO service_role;

-- The signed-in person's latest notifications, newest first, with how many are unread.
CREATE FUNCTION api.my_notifications(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  RETURN jsonb_build_object(
    'unread', (SELECT count(*) FROM app.notifications n WHERE n.user_id = v_uid AND n.read_at IS NULL),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', n.id, 'order_id', n.order_id, 'action', n.action, 'title', n.title, 'body', n.body,
        'created_at', n.created_at, 'read', n.read_at IS NOT NULL
      ) ORDER BY n.created_at DESC)
      FROM (
        SELECT * FROM app.notifications n
        WHERE n.user_id = v_uid
        ORDER BY n.created_at DESC
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100)
      ) n
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION api.my_notifications(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.my_notifications(integer) TO authenticated;

-- Marks all of the signed-in person's notifications read.
CREATE FUNCTION api.read_my_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_count integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  UPDATE app.notifications SET read_at = now() WHERE user_id = v_uid AND read_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION api.read_my_notifications() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.read_my_notifications() TO authenticated;

-- Old notifications go after 60 days; the minute job calls this with the token pruning.
CREATE FUNCTION api.prune_old_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM app.notifications WHERE created_at < now() - interval '60 days';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION api.prune_old_notifications() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.prune_old_notifications() TO service_role;

-- 3. The WhatsApp reply links back to the right app, so the result says whose number it was.
-- Step 2 (edge webhook, service key only): a WhatsApp message arrived from p_from with text p_text.
-- A match confirms the number. A number already confirmed on another customer's account moves to this one (the old
-- account loses it); a number held by a courier, an admin or a partner manager is refused.
CREATE OR REPLACE FUNCTION api.confirm_phone_check(p_from text, p_text text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text := app.canonical_phone('+' || regexp_replace(coalesce(p_from, ''), '[^0-9]', '', 'g'));
  v_code text := substring(coalesce(p_text, '') FROM '([0-9]{6})');
  v_check app.phone_checks%ROWTYPE;
  v_holder uuid;
BEGIN
  IF v_phone IS NULL OR v_code IS NULL THEN
    RETURN jsonb_build_object('matched', false);
  END IF;
  SELECT * INTO v_check FROM app.phone_checks
  WHERE phone = v_phone AND code = v_code AND expires_at > now()
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('matched', false);
  END IF;

  SELECT p.id INTO v_holder FROM app.profiles p WHERE p.phone = v_phone AND p.id <> v_check.user_id LIMIT 1;
  IF v_holder IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM app.profiles WHERE id = v_holder AND role <> 'customer' AND role <> 'deleted') THEN
      RETURN jsonb_build_object('matched', false, 'reason', 'phone_taken');
    END IF;
    UPDATE auth.users SET phone = NULL, phone_confirmed_at = NULL, updated_at = now() WHERE id = v_holder;
    UPDATE app.profiles SET phone = NULL, updated_at = now() WHERE id = v_holder;
  END IF;
  -- auth.users.phone is unique and kept without the plus sign.
  UPDATE auth.users SET phone = NULL, phone_confirmed_at = NULL
  WHERE phone = substr(v_phone, 2) AND id <> v_check.user_id;

  UPDATE auth.users
  SET phone = substr(v_phone, 2), phone_confirmed_at = now(), updated_at = now()
  WHERE id = v_check.user_id;
  DELETE FROM app.phone_checks WHERE user_id = v_check.user_id;

  RETURN jsonb_build_object('matched', true, 'user_id', v_check.user_id, 'phone', v_phone,
    'role', (SELECT p.role::text FROM app.profiles p WHERE p.id = v_check.user_id));
END;
$$;

REVOKE ALL ON FUNCTION api.confirm_phone_check(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.confirm_phone_check(text, text) TO service_role;
