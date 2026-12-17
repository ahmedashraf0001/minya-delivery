-- The shop category check was left executable by everyone, and shops.city_id had only a partial index.

REVOKE ALL ON FUNCTION app.is_shop_category(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.is_shop_category(text) TO service_role;

CREATE INDEX ix_shops_city_id ON app.shops (city_id);
