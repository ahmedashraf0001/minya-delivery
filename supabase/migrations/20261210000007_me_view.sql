-- Module 7: authenticated caller's own profile summary (role, name, city_id only).

CREATE VIEW api.me
WITH (security_invoker = true)
AS
SELECT
  p.role,
  p.name,
  p.city_id
FROM app.profiles p
WHERE p.id = (SELECT auth.uid());

GRANT SELECT ON api.me TO authenticated;
