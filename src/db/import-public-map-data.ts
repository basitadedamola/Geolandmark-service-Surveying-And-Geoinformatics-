import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTransaction, pool } from './pool.js';

interface PublicFeature {
  type: 'Feature';
  id: string;
  geometry: { type: 'Polygon' | 'Point'; coordinates: unknown };
  properties: {
    osmType: 'way' | 'node';
    osmId: string;
    name: string | null;
    featureType: string;
    tags: Record<string, string>;
    source: 'OpenStreetMap';
    sourceUrl: string;
    sourceUpdatedAt: string | null;
  };
}

interface FeatureCollection {
  type: 'FeatureCollection';
  features: PublicFeature[];
}

const here = path.dirname(fileURLToPath(import.meta.url));
const datasetPath = path.resolve(here, '../../data/osm/ife-public-buildings.geojson');

async function importPublicMapData() {
  const collection = JSON.parse(await readFile(datasetPath, 'utf8')) as FeatureCollection;
  if (collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) {
    throw new Error('Public map dataset must be a GeoJSON FeatureCollection');
  }

  for (const feature of collection.features) {
    if (feature.properties.source !== 'OpenStreetMap' || !['way', 'node'].includes(feature.properties.osmType)) {
      throw new Error(`Unexpected public map feature source: ${feature.id}`);
    }
  }

  const inserted = await withTransaction((db) =>
    db.query(
      `INSERT INTO public_map_features
         (source_id, source, name, feature_type, tags, geometry, source_url, source_updated_at)
       SELECT feature->>'id',
              feature->'properties'->>'source',
              feature->'properties'->>'name',
              feature->'properties'->>'featureType',
              feature->'properties'->'tags',
              ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(feature->>'geometry'), 4326)),
              feature->'properties'->>'sourceUrl',
              NULLIF(feature->'properties'->>'sourceUpdatedAt', '')::timestamptz
       FROM jsonb_array_elements($1::jsonb) AS item(feature)
       ON CONFLICT (source_id) DO UPDATE SET
         name = EXCLUDED.name,
         feature_type = EXCLUDED.feature_type,
         tags = EXCLUDED.tags,
         geometry = EXCLUDED.geometry,
         source_url = EXCLUDED.source_url,
         source_updated_at = EXCLUDED.source_updated_at`,
      [JSON.stringify(collection.features)],
    ),
  );

  console.log(`Imported ${inserted.rowCount ?? collection.features.length} OpenStreetMap public map features.`);
}

importPublicMapData()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
