-- Sign-in moves to Google (free); the phone number is confirmed for free by a WhatsApp message the person sends to
-- the app's number. The app shows a code; the message arrives at the edge webhook from the sender's own number, which
-- WhatsApp has verified. A match writes the number into auth.users as confirmed, so every existing rule that needs a
-- confirmed phone (create_order, the profile phone sync) works unchanged.

CREATE TABLE app.phone_checks (
  user_id uuid PRIMARY KEY REFERENCES app.profiles(id) ON DELETE CASCADE,
  phone text NOT NULL CONSTRAINT phone_checks_phone_canonical CHECK (phone ~ '^\+201[0125][0-9]{8}$'),
  code text NOT NULL CONSTRAINT phone_checks_code_format CHECK (code ~ '^[0-9]{6}$'),
  expires_at timestamptz NOT NULL,
  -- Codes asked for in the current hour, to stop endless new codes.
  window_started_at timestamptz NOT NULL DEFAULT now(),
  starts_in_window int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_phone_checks_phone_code ON app.phone_checks (phone, code);

ALTER TABLE app.phone_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.phone_checks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.phone_checks FROM PUBLIC, anon, authenticated;

-- The signed-in person's own phone, now visible in GET /v1/me so the app knows whether to ask for it.
CREATE OR REPLACE VIEW api.me
WITH (security_invoker = true)
AS
SELECT
  p.role,
  p.name,
  p.city_id,
  p.phone
FROM app.profiles p
WHERE p.id = (SELECT auth.uid());

GRANT SELECT ON api.me TO authenticated;

-- Step 1 (app): the number the person typed gets a 6-digit code, valid 15 minutes.
CREATE FUNCTION api.start_phone_check(p_phone text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_phone text;
  v_code text;
  v_row app.phone_checks%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.profiles WHERE id = v_uid AND role IN ('customer', 'courier', 'admin', 'partner_manager')) THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;
  v_phone := app.canonical_phone(p_phone);
  IF v_phone IS NULL OR v_phone !~ '^\+201[0125][0-9]{8}$' THEN
    RAISE EXCEPTION 'validation_failed:phone' USING ERRCODE = 'PT400';
  END IF;

  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');

  SELECT * INTO v_row FROM app.phone_checks WHERE user_id = v_uid FOR UPDATE;
  IF FOUND THEN
    IF v_row.window_started_at > now() - interval '1 hour' AND v_row.starts_in_window >= 5 THEN
      RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'PT429';
    END IF;
    UPDATE app.phone_checks
    SET phone = v_phone,
        code = v_code,
        expires_at = now() + interval '15 minutes',
        window_started_at = CASE WHEN window_started_at > now() - interval '1 hour' THEN window_started_at ELSE now() END,
        starts_in_window = CASE WHEN window_started_at > now() - interval '1 hour' THEN starts_in_window + 1 ELSE 1 END
    WHERE user_id = v_uid;
  ELSE
    INSERT INTO app.phone_checks (user_id, phone, code, expires_at)
    VALUES (v_uid, v_phone, v_code, now() + interval '15 minutes');
  END IF;

  RETURN jsonb_build_object('phone', v_phone, 'code', v_code, 'expires_at', now() + interval '15 minutes');
END;
$$;

REVOKE ALL ON FUNCTION api.start_phone_check(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.start_phone_check(text) TO authenticated;

-- Step 2 (edge webhook, service key only): a WhatsApp message arrived from p_from with text p_text.
-- A match confirms the number. A number already confirmed on another customer's account moves to this one (the old
-- account loses it); a number held by a courier, an admin or a partner manager is refused.
CREATE FUNCTION api.confirm_phone_check(p_from text, p_text text)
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

  RETURN jsonb_build_object('matched', true, 'user_id', v_check.user_id, 'phone', v_phone);
END;
$$;

REVOKE ALL ON FUNCTION api.confirm_phone_check(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.confirm_phone_check(text, text) TO service_role;
