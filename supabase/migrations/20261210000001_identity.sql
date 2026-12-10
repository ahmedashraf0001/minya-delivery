-- Module 1: identity
-- Extensions, schemas, default privilege hardening, cities, profiles, auth trigger.

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS app;
CREATE SCHEMA IF NOT EXISTS api;

-- Revoke default privileges so new objects are private until explicitly granted.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA api REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA api REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA api REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;

REVOKE ALL ON SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SCHEMA app FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SCHEMA api FROM PUBLIC, anon, authenticated;

-- anon gets nothing on api, app, or public.
-- authenticated gets USAGE on api (PostgREST exposed) and app/extensions (for security_invoker views).
GRANT USAGE ON SCHEMA api TO authenticated, service_role;
GRANT USAGE ON SCHEMA app TO authenticated, service_role;
GRANT USAGE ON SCHEMA extensions TO authenticated, service_role;

-- Cities
CREATE TABLE app.cities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CONSTRAINT cities_name_non_empty CHECK (length(trim(name)) > 0),
  slug text NOT NULL CONSTRAINT cities_slug_unique UNIQUE,
  bounds extensions.geometry(Polygon, 4326),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_cities_active ON app.cities (active);

-- Profiles (1:1 with auth.users)
CREATE TABLE app.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  city_id uuid REFERENCES app.cities(id),
  role text NOT NULL DEFAULT 'customer'
    CONSTRAINT profiles_role_valid CHECK (role IN ('customer', 'admin', 'partner_manager', 'courier')),
  name text NOT NULL DEFAULT '',
  phone text
    CONSTRAINT profiles_phone_canonical CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{6,14}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_profiles_city_id ON app.profiles (city_id);
CREATE INDEX ix_profiles_role ON app.profiles (role);

-- Role and city helpers (SECURITY DEFINER to avoid RLS recursion on app.profiles)
CREATE FUNCTION app.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.role
  FROM app.profiles p
  WHERE p.id = auth.uid();
$$;

REVOKE ALL ON FUNCTION app.current_user_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.current_user_role() TO authenticated, service_role;

CREATE FUNCTION app.current_user_city_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.city_id
  FROM app.profiles p
  WHERE p.id = auth.uid();
$$;

REVOKE ALL ON FUNCTION app.current_user_city_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.current_user_city_id() TO authenticated, service_role;

-- Canonical phone helper: strips spaces, dashes and brackets; leading 00 -> +;
-- Egyptian local 01XXXXXXXXX -> +201XXXXXXXXX; digits-only E.164 -> +digits;
-- returns NULL for anything that does not match ^\+[1-9][0-9]{6,14}$.
CREATE FUNCTION app.canonical_phone(p_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_clean text;
BEGIN
  IF p_phone IS NULL THEN
    RETURN NULL;
  END IF;
  v_clean := pg_catalog.regexp_replace(p_phone, '[\s\-\(\)\[\]]+', '', 'g');
  IF v_clean = '' THEN
    RETURN NULL;
  END IF;
  IF left(v_clean, 2) = '00' THEN
    v_clean := '+' || substr(v_clean, 3);
  ELSIF v_clean ~ '^01[0-9]{9}$' THEN
    v_clean := '+20' || substr(v_clean, 2);
  ELSIF left(v_clean, 1) <> '+' AND v_clean ~ '^[1-9][0-9]{6,14}$' THEN
    v_clean := '+' || v_clean;
  END IF;
  IF v_clean ~ '^\+[1-9][0-9]{6,14}$' THEN
    RETURN v_clean;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION app.canonical_phone(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION app.normalize_profile_phone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.phone := app.canonical_phone(NEW.phone);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app.normalize_profile_phone() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_profiles_canonical_phone
  BEFORE INSERT OR UPDATE OF phone ON app.profiles
  FOR EACH ROW
  EXECUTE FUNCTION app.normalize_profile_phone();

-- Trigger: every new auth.users row gets a profile with role = 'customer'.
-- Role is never read from user metadata.
CREATE FUNCTION app.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO app.profiles (id, role, name, phone)
  VALUES (
    NEW.id,
    'customer',
    COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'name'), ''), ''),
    app.canonical_phone(NEW.phone)
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app.handle_new_user() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_auth_users_create_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION app.handle_new_user();

-- Trigger: sync auth.users.phone to app.profiles.phone.
-- Confirmed and non-empty: copy canonical +... form.
-- Removed, empty, or confirmation removed: profiles.phone becomes NULL.
-- Unconfirmed pending change (new non-empty phone without confirmation): leave old confirmed phone.
CREATE FUNCTION app.handle_user_phone_sync()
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
    UPDATE app.profiles
    SET phone = NULL,
        updated_at = now()
    WHERE id = NEW.id
      AND phone IS NOT NULL;
  ELSIF NEW.phone_confirmed_at IS NOT NULL THEN
    UPDATE app.profiles
    SET phone = v_clean_phone,
        updated_at = now()
    WHERE id = NEW.id
      AND phone IS DISTINCT FROM v_clean_phone;
  ELSIF NEW.phone IS NOT DISTINCT FROM OLD.phone
        AND OLD.phone_confirmed_at IS NOT NULL
  THEN
    UPDATE app.profiles
    SET phone = NULL,
        updated_at = now()
    WHERE id = NEW.id
      AND phone IS NOT NULL;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app.handle_user_phone_sync() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_auth_users_sync_phone
  AFTER UPDATE OF phone, phone_confirmed_at ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION app.handle_user_phone_sync();

-- RLS on identity tables
ALTER TABLE app.cities ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.cities FORCE ROW LEVEL SECURITY;

CREATE POLICY cities_select_authenticated
  ON app.cities
  FOR SELECT
  TO authenticated
  USING (active = true OR app.current_user_role() = 'admin');

ALTER TABLE app.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.profiles FORCE ROW LEVEL SECURITY;

CREATE POLICY profiles_select_self
  ON app.profiles
  FOR SELECT
  TO authenticated
  USING (id = (SELECT auth.uid()));

CREATE POLICY profiles_select_admin
  ON app.profiles
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id() OR city_id IS NULL)
  );

-- Read-only SELECT privileges for authenticated (needed by security_invoker views; RLS filters rows)
GRANT SELECT ON app.cities, app.profiles TO authenticated;
GRANT ALL ON app.cities, app.profiles TO service_role;
