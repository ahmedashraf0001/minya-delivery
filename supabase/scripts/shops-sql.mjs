// Prints the SQL that adds supabase/shops/minya-open-shops.json to one city. See supabase/shops/README.md.
import { readFileSync } from 'node:fs';

const cityId = process.argv[2];
if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cityId ?? '')) {
  console.error('usage: node supabase/scripts/shops-sql.mjs <city id>');
  process.exit(2);
}
const shops = JSON.parse(readFileSync(new URL('../shops/minya-open-shops.json', import.meta.url), 'utf8'));
const literal = `'${JSON.stringify(shops).replaceAll("'", "''")}'`;

process.stdout.write(`INSERT INTO app.shops (city_id, name, category, point, source, source_ref, confirmed)
SELECT c.id, s.name, s.category, p.point, 'open_data', s.ref, false
FROM jsonb_to_recordset(${literal}::jsonb) AS s(ref text, name text, category text, lat double precision, lng double precision)
CROSS JOIN LATERAL (SELECT extensions.ST_SetSRID(extensions.ST_MakePoint(s.lng, s.lat), 4326) AS point) p
JOIN app.cities c ON c.id = '${cityId}' AND extensions.ST_Contains(c.bounds, p.point)
ON CONFLICT (city_id, source_ref) WHERE source_ref IS NOT NULL DO NOTHING;
`);
