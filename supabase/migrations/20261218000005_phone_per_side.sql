-- One phone number may be confirmed on one customer account and one staff account (courier, admin or partner
-- manager) at the same time, so the owner and a courier can order as customers with the number they work with.
-- Two customer accounts still cannot share a number (it moves to the newest), and neither can two staff accounts.
-- auth.users.phone is unique, so the second account keeps its confirmed number in app.profiles only.

ALTER TABLE app.profiles ADD COLUMN phone_verified_at timestamptz;

UPDATE app.profiles p
SET phone_verified_at = u.phone_confirmed_at
FROM auth.users u
WHERE u.id = p.id AND p.phone IS NOT NULL AND u.phone_confirmed_at IS NOT NULL;

-- Is this role on the staff side of a number?
CREATE FUNCTION app.is_staff_role(p_role text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_role IN ('courier', 'admin', 'partner_manager');
$$;

REVOKE ALL ON FUNCTION app.is_staff_role(text) FROM PUBLIC, anon, authenticated;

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
  v_staff boolean;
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

  v_staff := app.is_staff_role((SELECT p.role::text FROM app.profiles p WHERE p.id = v_check.user_id));

  -- Another account on the same side holds the number.
  SELECT p.id INTO v_holder
  FROM app.profiles p
  WHERE p.phone = v_phone AND p.id <> v_check.user_id
    AND p.role::text <> 'deleted'
    AND app.is_staff_role(p.role::text) = v_staff
  LIMIT 1;
  IF v_holder IS NOT NULL THEN
    IF v_staff THEN
      RETURN jsonb_build_object('matched', false, 'reason', 'phone_taken');
    END IF;
    -- A customer number moves to the newest customer account.
    UPDATE auth.users SET phone = NULL, phone_confirmed_at = NULL, updated_at = now()
    WHERE id = v_holder AND phone = substr(v_phone, 2);
    UPDATE app.profiles SET phone = NULL, phone_verified_at = NULL, updated_at = now() WHERE id = v_holder;
  END IF;

  -- auth.users.phone is unique and kept without the plus sign: only the first account of the two sides gets it there.
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE phone = substr(v_phone, 2) AND id <> v_check.user_id) THEN
    UPDATE auth.users
    SET phone = substr(v_phone, 2), phone_confirmed_at = now(), updated_at = now()
    WHERE id = v_check.user_id;
  END IF;
  UPDATE app.profiles
  SET phone = v_phone, phone_verified_at = now(), updated_at = now()
  WHERE id = v_check.user_id;
  DELETE FROM app.phone_checks WHERE user_id = v_check.user_id;

  RETURN jsonb_build_object('matched', true, 'user_id', v_check.user_id, 'phone', v_phone,
    'role', (SELECT p.role::text FROM app.profiles p WHERE p.id = v_check.user_id));
END;
$$;

REVOKE ALL ON FUNCTION api.confirm_phone_check(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.confirm_phone_check(text, text) TO service_role;

-- The auth phone sync must not wipe a number kept in app.profiles only.
CREATE OR REPLACE FUNCTION app.handle_user_phone_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean_phone text;
BEGIN
  v_clean_phone := app.canonical_phone(NEW.phone);

  IF v_clean_phone IS NULL THEN
    -- Only a number that came from auth goes when auth drops it.
    IF OLD.phone IS NOT NULL THEN
      UPDATE app.profiles
      SET phone = NULL, phone_verified_at = NULL, updated_at = now()
      WHERE id = NEW.id AND phone = app.canonical_phone(OLD.phone);
    END IF;
  ELSIF NEW.phone_confirmed_at IS NOT NULL THEN
    UPDATE app.profiles
    SET phone = v_clean_phone, phone_verified_at = NEW.phone_confirmed_at, updated_at = now()
    WHERE id = NEW.id
      AND phone IS DISTINCT FROM v_clean_phone;
  ELSIF NEW.phone IS NOT DISTINCT FROM OLD.phone
        AND OLD.phone_confirmed_at IS NOT NULL
  THEN
    UPDATE app.profiles
    SET phone = NULL, phone_verified_at = NULL, updated_at = now()
    WHERE id = NEW.id
      AND phone IS NOT NULL;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app.handle_user_phone_sync() FROM PUBLIC, anon, authenticated;

-- create_order: a number confirmed in app.profiles counts like one confirmed in auth.
DO $do$
DECLARE
  v_def text;
  v_new text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'api' AND p.proname = 'create_order';
  v_new := replace(v_def,
    'SELECT u.phone_confirmed_at INTO v_phone_confirmed_at',
    'SELECT COALESCE(u.phone_confirmed_at, (SELECT pv.phone_verified_at FROM app.profiles pv WHERE pv.id = u.id)) INTO v_phone_confirmed_at');
  IF v_new = v_def THEN
    RAISE EXCEPTION 'create_order phone check not found';
  END IF;
  EXECUTE v_new;
END
$do$;
