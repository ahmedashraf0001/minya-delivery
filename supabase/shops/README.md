# Shops from open data

`minya-open-shops.json`: shops of منيا القمح from Overture Maps Places, release 2026-12-16.0 (data of Meta and Microsoft,
licence CDLA-Permissive-2.0, https://docs.overturemaps.org/attribution/). Kept: confidence 0.4 or more, within 3.5 km of
the centre, a real name, a place that sells things. Phone numbers were left out on purpose. Names are as published.
Positions can be off by tens of metres or more, and some shops may be gone: they enter as `confirmed = false` and rank
below shops a courier bought from.

Load them (running it again changes nothing that is already there):

    node supabase/scripts/shops-sql.mjs <city id> | docker exec -i supabase_db_minya-delivery psql -U postgres -v ON_ERROR_STOP=1

Google Maps is not a source: its terms forbid copying its places into another map.
